#include "hall.h"

#include <cassert>
#include <iostream>
#include <string>

using namespace orfio::hall;
namespace {
struct Fake final : Actuator {
    int calls = 0;
    bool success = true;
    State last = State::off;
    Completion start(State state) override {
        ++calls; last = state;
        return success ? Completion::succeeded : Completion::failed;
    }
    Completion poll() override { return Completion::failed; }
    void cancel() override {}
};

std::string wire(const std::string& id = "cmd-42", const std::string& device = "hall-01",
                 const std::string& actuator = "light-01", const std::string& state = "on") {
    return "{\"schemaVersion\":1,\"commandId\":\"" + id + "\",\"deviceId\":\"" + device +
           "\",\"type\":\"light.set\",\"payload\":{\"actuatorId\":\"" + actuator +
           "\",\"state\":\"" + state + "\"}}";
}
Command parse(const std::string& json) {
    Command command;
    assert(decode(json.data(), json.size(), command));
    return command;
}
void invalid(const std::string& json) {
    Command command;
    assert(!decode(json.data(), json.size(), command));
}
void frame(const char* topic, const std::string& json) {
    std::cout << topic << '\t' << json << '\n';
}
}
int main() {
    const auto json = wire();
    const auto command = parse(json);
    assert(command.id == "cmd-42" && command.state == State::on);
    assert(parse(" { \"payload\":{\"state\":\"off\",\"actuatorId\":\"light-01\"},"
                 "\"type\":\"light.set\",\"deviceId\":\"hall-01\",\"commandId\":\"cmd-\\u0034\\u0032\","
                 "\"schemaVersion\":1 } ").id == command.id);
    invalid("");
    invalid("{}");
    invalid(json + "x");
    invalid(json + std::string(1, '\0'));
    invalid(json + std::string(maxFrame, ' '));
    invalid(wire("-bad"));
    invalid(wire(std::string(maxId + 1, 'a')));
    invalid(wire("cmd", "hall-01", "light-01", "toggle"));
    invalid(wire("cmd", "hall-01", "light-01", "ON"));
    invalid("{\"schemaVersion\":1," + json.substr(1));
    invalid("{\"unknown\":1," + json.substr(1));
    invalid(json.substr(0, json.size() - 2) + ",\"state\":\"off\"}}");
    invalid(json.substr(0, json.size() - 1) + ",}");
    auto badVersion = json;
    badVersion[badVersion.find(":1") + 1] = '2';
    invalid(badVersion);
    auto badType = json;
    badType.replace(badType.find("light.set"), 9, "light.get");
    invalid(badType);
    assert(parse(wire(std::string(maxId, 'a'))).id.size() == maxId);
    frame(commandsTopic, json);

    Fake fake;
    Executor executor(fake);
    std::array<uint8_t, 16> nonce{};
    assert(executor.begin("hall-01", "light-01", nonce, 3));
    assert(!executor.begin("hall-01", "light-01", nonce, 3));
    assert(fake.calls == 0);
    frame(eventsTopic, executor.boot());
    std::string ack;
    assert(executor.handle(parse(wire("foreign", "hall-02")), 5, ack) == Result::rejected);
    assert(ack.empty() && fake.calls == 0);
    assert(executor.handle(command, 10, ack) == Result::executed);
    assert(fake.calls == 1 && fake.last == State::on);
    assert(ack.find("succeeded") != std::string::npos);
    const auto first = ack;
    frame(acksTopic, ack);
    assert(executor.handle(command, 11, ack) == Result::replayed && ack == first && fake.calls == 1);
    frame(acksTopic, ack);
    assert(executor.handle(parse(wire("cmd-42", "hall-01", "light-01", "off")), 12, ack) == Result::conflict);
    assert(ack.empty() && fake.calls == 1);
    assert(executor.handle(parse(wire("cmd-other", "hall-01", "light-02")), 13, ack) == Result::executed);
    assert(ack.find("failed") != std::string::npos && fake.calls == 1);
    frame(acksTopic, ack);
    fake.success = false;
    auto failed = parse(wire("cmd-failed", "hall-01", "light-01", "off"));
    assert(executor.handle(failed, 14, ack) == Result::executed && fake.calls == 2);
    assert(ack.find("failed") != std::string::npos && fake.last == State::off);
    frame(acksTopic, ack);
    const auto failure = ack;
    assert(executor.handle(failed, 15, ack) == Result::replayed && ack == failure && fake.calls == 2);
    assert(executor.handle(command, 10 + replayMs, ack) == Result::expired && ack.empty());
    assert(fake.calls == 2);
    for (std::size_t i = 3; i < cacheCapacity; ++i)
        assert(executor.handle(parse(wire("fill-" + std::to_string(i))), 10 + replayMs, ack) == Result::executed);
    const auto count = fake.calls;
    assert(executor.handle(parse(wire("new")), 10 + replayMs, ack) == Result::full && ack.empty());
    assert(fake.calls == count);

    Inbox inbox;
    Command next;
    assert(!inbox.receive(json.data(), json.size(), false, true, 0));
    inbox.connected();
    assert(!inbox.receive(json.data(), json.size(), true, true, 1));
    assert(!inbox.receive(json.data(), json.size(), false, false, 1));
    assert(!inbox.receive("{}", 2, false, true, 1));
    for (int i = 0; i < 4; ++i) {
        const auto value = wire("queued-" + std::to_string(i));
        assert(inbox.receive(value.data(), value.size(), false, true, 2));
    }
    assert(!inbox.receive(json.data(), json.size(), false, true, 2));
    assert(inbox.next(3, next) && next.id == "queued-0");
    assert(inbox.next(3, next) && next.id == "queued-1");
    inbox.disconnected();
    assert(!inbox.next(4, next));
    inbox.connected();
    assert(!inbox.next(5, next));
    assert(inbox.receive(json.data(), json.size(), false, true, 6));
    assert(!inbox.next(6 + pendingMs, next));
    assert(inbox.receive(json.data(), json.size(), false, true, 7 + pendingMs));
    assert(inbox.next(8 + pendingMs, next) && next.id == command.id);

    // Reconnect preserves executor cache; reboot does not.
    Fake reconnectFake;
    Executor reconnect(reconnectFake);
    assert(reconnect.begin("hall-01", "light-01", nonce, 0));
    assert(reconnect.handle(command, 20, ack) == Result::executed);
    const auto beforeReconnect = ack;
    inbox.disconnected();
    inbox.connected();
    assert(inbox.receive(json.data(), json.size(), false, true, 21));
    assert(inbox.next(21, next));
    assert(reconnect.handle(next, 21, ack) == Result::replayed && ack == beforeReconnect && reconnectFake.calls == 1);
    nonce[0] = 1;
    UnavailableActuator unavailable;
    Executor reboot(unavailable);
    assert(reboot.begin("hall-01", "light-01", nonce, 0));
    assert(reboot.boot() != executor.boot());
    frame(eventsTopic, reboot.boot());
    assert(reboot.handle(command, 1, ack) == Result::executed);
    assert(ack != first && ack.find("failed") != std::string::npos);
    frame(acksTopic, ack);
}
