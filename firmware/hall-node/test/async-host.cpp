#include "controller-actuator.h"

#include <cassert>
#include <iostream>
#include <vector>

using namespace orfio::hall;
namespace ls = orfio::light_switch;
namespace {
struct FakeClock final : ls::Clock {
    uint64_t now = 10;
    uint64_t nowMs() const override { return now; }
};
struct FakeDriver final : ls::Driver {
    std::vector<uint16_t> moves;
    bool enabled = false, disableOk = true;
    bool move(uint16_t value) override { moves.push_back(value); enabled = true; return true; }
    bool disable() override { if (disableOk) enabled = false; return disableOk; }
};
ls::Calibration calibration() {
    ls::Calibration c;
    c.onPosition = 11; c.offPosition = 22; c.neutralPosition = 33;
    c.pressMs = 40; c.neutralMs = 30; c.verifyMs = 60;
    c.observationMaxAgeMs = 100; c.maxServiceGapMs = 10;
    return c;
}
Command command(const std::string& id, State state = State::on) {
    Command c;
    c.id = id; c.device = "hall-01"; c.actuator = "light-01"; c.state = state;
    return c;
}
bool success(const std::string& ack) { return ack.find("\"status\":\"succeeded\"") != std::string::npos; }
bool failed(const std::string& ack) { return ack.find("\"status\":\"failed\"") != std::string::npos; }
void frame(const char* topic, const std::string& body) { std::cout << topic << '\t' << body << '\n'; }

struct Rig {
    FakeClock clock;
    FakeDriver driver;
    ls::Controller controller{clock, driver};
    ControllerActuator adapter{controller};
    Executor executor{adapter};
    Mailbox box;
    Coordinator coordinator{executor, box};
    uint64_t epoch;
    Rig() : epoch(box.connected()) {
        assert(executor.begin("hall-01", "light-01", {}, clock.now));
        coordinator.tick(clock.now);
    }
    void arm(ls::Light state = ls::Light::off) {
        assert(controller.arm(calibration()));
        ++clock.now;
        assert(controller.observe(state, clock.now));
    }
    void submit(const Command& c) {
        assert(box.offer(epoch, c, clock.now));
        coordinator.tick(clock.now);
    }
    void step(uint64_t ms) { clock.now += ms; coordinator.tick(clock.now); }
    void steps(unsigned n) { while (n--) step(10); }
    void noAck() { std::string ack; assert(!box.takeAck(epoch, ack)); }
    std::string ack() { std::string s; assert(box.takeAck(epoch, s)); return s; }
    void release() { steps(4); steps(3); assert(controller.phase() == ls::Phase::verifying); }
    void reconnect() { box.disconnected(); epoch = box.connected(); coordinator.tick(clock.now); }
};
void verifiedSequence() {
    Rig r;
    r.arm();
    frame(eventsTopic, r.executor.boot());
    r.submit(command("already", State::off));
    assert(success(r.ack()) && r.driver.moves.empty());
    r.submit(command("turn-on"));
    r.noAck();
    assert((r.driver.moves == std::vector<uint16_t>{11}));
    r.submit(command("turn-on"));
    r.noAck();
    r.submit(command("turn-on", State::off));
    r.noAck();
    r.submit(command("busy"));
    auto busyAck = r.ack();
    assert(failed(busyAck));
    frame(acksTopic, busyAck);
    r.submit(command("busy"));
    assert(r.ack() == busyAck);
    r.release();
    r.noAck();
    assert(!r.driver.enabled);
    assert(!r.controller.observe(ls::Light::on, r.clock.now));
    r.noAck();
    ++r.clock.now;
    assert(r.controller.observe(ls::Light::on, r.clock.now));
    // Staged before completion but serviced in the same tick as the terminal ACK.
    assert(r.box.offer(r.epoch, command("queued-during-motion", State::off), r.clock.now - 1));
    r.coordinator.tick(r.clock.now);
    const auto terminal = r.ack();
    assert(success(terminal));
    assert(terminal.find("\"commandId\":\"turn-on\"") != std::string::npos);
    assert(terminal.find("\"uptimeMs\":" + std::to_string(r.clock.now)) != std::string::npos);
    frame(acksTopic, terminal);
    assert(failed(r.ack()));
    assert((r.driver.moves == std::vector<uint16_t>{11, 33}));
    r.submit(command("queued-during-motion", State::off));
    assert(failed(r.ack()));
    r.submit(command("turn-on"));
    const auto replay = r.ack();
    assert(replay == terminal);
    frame(acksTopic, replay);
    assert((r.driver.moves == std::vector<uint16_t>{11, 33}));
    // Replay expiry is measured from terminal completion, not command start.
    r.step(replayMs - 1);
    r.submit(command("turn-on"));
    assert(r.ack() == terminal);
    r.step(1);
    r.submit(command("turn-on"));
    r.noAck();
    assert(r.driver.moves.size() == 2);
    // A genuinely new request after completion can operate after fresh observation.
    ++r.clock.now;
    assert(r.controller.observe(ls::Light::on, r.clock.now));
    r.submit(command("fresh-off", State::off));
    assert(r.driver.moves.back() == 22);
    r.noAck();
}
void cancellationAndEpochs() {
    for (unsigned stage = 0; stage < 3; ++stage) {
        Rig r;
        r.arm();
        r.submit(command("active"));
        if (stage >= 1) r.steps(4);
        if (stage >= 2) r.steps(3);
        const auto old = r.epoch;
        assert(r.box.offer(old, command("queued"), r.clock.now));
        r.reconnect(); // both disconnect and reconnect occurred between owner ticks
        assert(!r.driver.enabled && r.controller.phase() == ls::Phase::unarmed);
        r.noAck();
        assert(!r.box.offer(old, command("stale"), r.clock.now));
        assert(!r.box.putAck(old, "stale"));
        const auto moves = r.driver.moves.size();
        r.submit(command("active"));
        assert(failed(r.ack())); // historical cancellation, not another movement
        r.submit(command("new"));
        assert(failed(r.ack()));
        assert(r.driver.moves.size() == moves);
        r.arm();
        r.submit(command("new-local-arm"));
        assert(r.driver.moves.size() == moves + 1);
    }
    Rig manual;
    manual.arm();
    manual.submit(command("manual"));
    manual.controller.manualOverride();
    manual.step(1);
    const auto canceled = manual.ack();
    assert(failed(canceled) && !manual.driver.enabled);
    frame(acksTopic, canceled);
    Rig lost;
    lost.arm();
    lost.submit(command("lost"));
    lost.release();
    ++lost.clock.now;
    assert(lost.controller.observe(ls::Light::on, lost.clock.now));
    lost.coordinator.tick(lost.clock.now);
    // Disconnect before the network task takes the terminal ACK.
    lost.reconnect();
    lost.noAck();
    assert(lost.controller.phase() == ls::Phase::unarmed);
    lost.submit(command("lost"));
    assert(success(lost.ack())); // historical result for an explicit duplicate only
    assert(lost.driver.moves.size() == 2);
}
void feedbackAndDriverFailure() {
    Rig unknown;
    unknown.submit(command("unarmed"));
    assert(failed(unknown.ack()) && unknown.driver.moves.empty());
    Rig wrong;
    wrong.arm();
    wrong.submit(command("wrong"));
    wrong.release();
    ++wrong.clock.now;
    assert(!wrong.controller.observe(ls::Light::off, wrong.clock.now));
    wrong.coordinator.tick(wrong.clock.now);
    assert(failed(wrong.ack()));
    Rig noFeedback;
    noFeedback.arm();
    noFeedback.submit(command("missing"));
    noFeedback.release();
    noFeedback.step(60);
    assert(failed(noFeedback.ack()));
    Rig driverFault;
    driverFault.arm();
    driverFault.submit(command("driver"));
    driverFault.steps(4);
    driverFault.driver.disableOk = false;
    driverFault.steps(3);
    assert(failed(driverFault.ack()));
    assert(driverFault.controller.outputFaultLatched());
    driverFault.reconnect();
    assert(driverFault.controller.outputFaultLatched());
    driverFault.driver.disableOk = true;
    assert(!driverFault.controller.arm(calibration()));
    assert(driverFault.controller.recoverOutput());
    assert(driverFault.controller.phase() == ls::Phase::unarmed);
    driverFault.submit(command("not-armed"));
    assert(failed(driverFault.ack()));
    Rig stall;
    stall.arm();
    stall.submit(command("stall"));
    stall.step(11);
    assert(failed(stall.ack()) && !stall.driver.enabled);
    Rig regressed;
    regressed.arm();
    regressed.submit(command("clock"));
    --regressed.clock.now;
    regressed.coordinator.tick(regressed.clock.now);
    assert(failed(regressed.ack()) && !regressed.driver.enabled);
}
struct NeverDone final : Actuator {
    unsigned starts = 0, cancels = 0;
    Completion start(State) override { ++starts; return Completion::pending; }
    Completion poll() override { return Completion::pending; }
    void cancel() override { ++cancels; }
};
void boundsAndTimeout() {
    NeverDone adapter;
    Executor e(adapter);
    assert(e.begin("hall-01", "light-01", {}, 0));
    std::string ack;
    assert(e.handle(command("stuck"), 1, ack) == Result::pending && ack.empty());
    for (std::size_t i = 1; i < cacheCapacity; ++i)
        assert(e.handle(command("busy-" + std::to_string(i)), 2, ack) == Result::executed && failed(ack));
    assert(e.handle(command("overflow"), 2, ack) == Result::full && ack.empty());
    assert(e.handle(command("stuck"), 3, ack) == Result::pending && ack.empty());
    e.tick(operationMs, ack);
    assert(ack.empty());
    e.tick(operationMs + 1, ack);
    assert(failed(ack) && adapter.cancels == 1 && adapter.starts == 1);
    const auto terminal = ack;
    assert(e.handle(command("stuck"), operationMs + 2, ack) == Result::replayed && ack == terminal);
    assert(e.handle(command("overflow"), operationMs + 2, ack) == Result::full);

    Mailbox box;
    const auto epoch = box.connected();
    for (unsigned i = 0; i < 4; ++i) {
        assert(box.offer(epoch, command("queued-" + std::to_string(i)), 10));
        assert(box.putAck(epoch, "ack-" + std::to_string(i)));
    }
    assert(!box.offer(epoch, command("overflow"), 10));
    assert(!box.putAck(epoch, "overflow"));
    assert(!box.putAck(epoch, std::string(maxFrame + 1, 'x')));
    Command next;
    assert(!box.next(epoch, 10 + pendingMs, next));
    assert(box.takeAck(epoch, ack) && ack == "ack-0");
    box.disconnected();
    const auto nextEpoch = box.connected();
    assert(!box.takeAck(nextEpoch, ack));
    assert(!box.next(nextEpoch, 10 + pendingMs, next));
    assert(!box.offer(epoch, command("stale"), 20));
    // Stage transfer retains original capture timestamp.
    Inbox staging;
    staging.connected();
    assert(staging.offer(command("staged"), 100));
    uint64_t capturedAt = 0;
    assert(staging.next(100 + pendingMs - 1, next, &capturedAt) && capturedAt == 100);
    assert(box.offer(nextEpoch, next, capturedAt));
    assert(!box.next(nextEpoch, 100 + pendingMs, next));

    // The consumer's sampled time can precede a concurrent enqueue. Keep
    // FIFO order and the original capture time instead of silently dropping it.
    assert(box.offer(nextEpoch, command("newer-than-snapshot"), 2000));
    assert(box.offer(nextEpoch, command("following"), 2001));
    assert(!box.next(nextEpoch, 1999, next));
    assert(box.next(nextEpoch, 2000, next, &capturedAt));
    assert(next.id == "newer-than-snapshot" && capturedAt == 2000);
    assert(!box.next(nextEpoch, 2000, next));
    assert(!box.next(nextEpoch, 2001 + pendingMs, next));
    assert(box.offer(nextEpoch, command("deferred-on-old-link"), 4000));
    assert(!box.next(nextEpoch, 3999, next));
    box.disconnected();
    const auto freshEpoch = box.connected();
    assert(!box.next(freshEpoch, 4000, next));

    // Simulate PUBLISH callbacks inside a blocking SUBSCRIBE before SUBACK.
    staging.disconnected();
    const std::string early = R"({"schemaVersion":1,"commandId":"early","deviceId":"hall-01","type":"light.set","payload":{"actuatorId":"light-01","state":"on"}})";
    assert(!staging.receive(early.data(), early.size(), false, true, 5000));
    staging.beginSubscription();
    assert(staging.receive(early.data(), early.size(), false, true, 5000));
    assert(!staging.receive(early.data(), early.size(), true, true, 5001));
    assert(!staging.receive(early.data(), early.size(), false, false, 5001));
    assert(!staging.next(5001, next));
    staging.subscriptionAccepted();
    assert(staging.next(5002, next, &capturedAt));
    assert(next.id == "early" && capturedAt == 5000);
    staging.beginSubscription();
    assert(staging.receive(early.data(), early.size(), false, true, 6000));
    staging.disconnected(); // SUBSCRIBE failed, timed out, or changed link.
    staging.subscriptionAccepted();
    assert(!staging.next(6001, next));
    staging.beginSubscription();
    assert(staging.receive(early.data(), early.size(), false, true, 7000));
    staging.subscriptionAccepted();
    assert(!staging.next(7000 + pendingMs, next));
}
}
int main() {
    verifiedSequence();
    cancellationAndEpochs();
    feedbackAndDriverFailure();
    boundsAndTimeout();
}
