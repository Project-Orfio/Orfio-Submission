#include "gate.h"

#include <cassert>
#include <cstring>
#include <iostream>
#include <string>

namespace {

using namespace orfio;
const std::array<uint8_t, 16> nonce{0xAA, 0x12, 0x03};

Uid uid(const char* value) {
    Uid result;
    std::strcpy(result.text.data(), value);
    return result;
}

Reading card(const char* value) {
    Reading sample;
    sample.kind = ReadingKind::card;
    sample.uid = uid(value);
    return sample;
}

Reading absent() {
    Reading sample;
    sample.kind = ReadingKind::absent;
    return sample;
}

struct FakeReader {
    CardPresence presence;
    uint64_t time = 0;
    Scan scan;

    bool read(const Reading& reading, uint64_t session = 1) {
        time += 25;
        return presence.observe(reading, time, session, scan);
    }
};

struct FakeTransport {
    Delivery delivery;
    uint64_t time = 50;
    Publication publication;

    FakeTransport(const char* deviceId = "gate-test",
                  const std::array<uint8_t, 16>& bootNonce = nonce) {
        assert(delivery.begin(deviceId, bootNonce, "gate-test-1", 3));
    }

    bool offered(const Uid& value, uint64_t when, uint64_t session) {
        Scan scan;
        scan.uid = value;
        scan.capturedAt = when;
        scan.session = session;
        return delivery.offer(scan, time);
    }

    void connectAndAcknowledgeBoot() {
        delivery.connected();
        assert(delivery.next(time, publication));
        delivery.finish(PublishResult::acknowledged, time);
        assert(delivery.session() != 0);
    }

    std::string bytes() const {
        return {publication.frame.bytes.data(), publication.frame.length};
    }
};

void assertContains(const std::string& bytes, const char* text) {
    assert(bytes.find(text) != std::string::npos);
}

std::string eventId(const std::string& bytes) {
    const std::string key = "\"id\":\"";
    const auto field = bytes.find(key);
    assert(field != std::string::npos);
    const auto start = field + key.size();
    const auto end = bytes.find('"', start);
    assert(end != std::string::npos);
    return bytes.substr(start, end - start);
}

void uidFormatting() {
    Uid result;
    const uint8_t bytes[]{0x00, 0x01, 0x9A, 0xBC, 0x0D, 0xEF, 0x00, 0xFF, 0xAB, 0xCD};
    assert(formatUid(bytes, 4, result) && std::strcmp(result.text.data(), "00019ABC") == 0);
    assert(formatUid(bytes, 7, result) && std::strcmp(result.text.data(), "00019ABC0DEF00") == 0);
    assert(formatUid(bytes, 10, result) && std::strcmp(result.text.data(), "00019ABC0DEF00FFABCD") == 0);
    for (auto length : {0U, 1U, 3U, 5U, 6U, 8U, 9U, 11U}) {
        assert(!formatUid(bytes, length, result) && result.text[0] == '\0');
    }
    assert(!formatUid(nullptr, 4, result));
}

void presentation() {
    FakeReader reader;
    const auto first = card("00000001");
    const auto second = card("00000002");
    assert(reader.read(first));
    assert(!reader.read(first));
    assert(!reader.read(absent()));
    assert(!reader.read({})); // A fault, including collision, breaks the absence streak.
    assert(!reader.read(absent()));
    assert(!reader.read(first));
    assert(!reader.read(card("0000000a")));
    assert(!reader.read(first));

    assert(!reader.read(absent()));
    assert(!reader.read(absent()));
    assert(reader.read(first)); // The fastest confirmed remove/re-present sequence.
    assert(!reader.read(second));
    assert(!reader.read({}));
    assert(!reader.read(second));
    const auto firstReplacementRead = reader.time;
    assert(reader.read(second));
    assert(reader.scan.capturedAt == firstReplacementRead);
    assert(!reader.read(second));

    assert(!reader.read(first, 0));
    assert(reader.read(first, 2));
    assert(reader.scan.session == 0); // Replacement confirmation crossed a connection boundary.
    assert(!reader.read(first, 2));
}

void bootAndRetry() {
    FakeTransport network;
    const auto value = uid("00000001");
    assert(!network.delivery.next(0, network.publication));
    network.delivery.connected();
    assert(network.delivery.session() == 0);
    assert(!network.offered(value, network.time, 0));
    assert(network.delivery.next(network.time, network.publication));
    const std::string boot = network.bytes();
    assertContains(boot, "\"type\":\"device.boot\"");
    assertContains(boot, "gate-test:boot-AA120300000000000000000000000000:1");
    assert(!network.delivery.next(network.time, network.publication));
    network.delivery.finish(PublishResult::disconnected, network.time);
    network.delivery.connected();
    assert(network.delivery.next(network.time, network.publication) && network.bytes() == boot);
    network.delivery.finish(PublishResult::acknowledged, network.time);

    const auto session = network.delivery.session();
    assert(network.offered(value, network.time, session));
    assert(network.delivery.next(network.time, network.publication));
    const std::string scan = network.bytes();
    assertContains(scan, "gate-test:boot-AA120300000000000000000000000000:2");
    assertContains(scan, "\"uptimeMs\":50");
    network.delivery.finish(PublishResult::retryable, network.time);
    assert(!network.delivery.next(149, network.publication));
    assert(network.delivery.next(150, network.publication) && network.bytes() == scan);
    network.delivery.finish(PublishResult::retryable, 150);
    assert(!network.delivery.next(300, network.publication));
    assert(network.delivery.drops().failed == 1);

    network.delivery.disconnected();
    network.delivery.connected();
    assert(network.delivery.session() != session);
    assert(!network.delivery.next(301, network.publication)); // ACKed boot stays ACKed.
}

void freshnessAndQueue() {
    FakeTransport network;
    network.connectAndAcknowledgeBoot();
    const auto first = uid("00000001");
    const auto second = uid("00000002");
    const auto session = network.delivery.session();

    for (std::size_t i = 0; i < queueCapacity; ++i) assert(network.offered(first, 50, session));
    assert(!network.offered(first, 50, session));
    assert(network.delivery.drops().full == 1);
    assert(network.delivery.next(51, network.publication)); // An in-flight scan still occupies one slot.
    assert(!network.offered(second, 50, session));
    network.delivery.finish(PublishResult::disconnected, 52);
    assert(network.delivery.drops().offline == queueCapacity);
    network.delivery.connected();
    const auto nextSession = network.delivery.session();
    network.time = 53;
    assert(!network.offered(second, 52, session));
    assert(!network.offered(second, 53, 0));
    assert(!network.delivery.next(53, network.publication));

    network.time = 59;
    assert(network.offered(first, 59, nextSession));
    assert(network.offered(second, 54, nextSession)); // Also expire out-of-order capture times.
    assert(network.delivery.next(1054, network.publication));
    assertContains(network.bytes(), "\"uid\":\"00000001\"");
    assert(network.publication.timeoutMs == 5 && network.publication.deadlineMs == 1059);
    network.delivery.finish(PublishResult::expired, 1059);
    assert(!network.delivery.next(1059, network.publication));
    assert(network.delivery.drops().expired == 2);

    network.time = 2000;
    assert(network.offered(first, 2000, nextSession));
    assert(network.delivery.next(2950, network.publication));
    network.delivery.finish(PublishResult::retryable, 2951);
    assert(!network.delivery.next(3051, network.publication));
}

void offlinePresentation() {
    FakeTransport network;
    FakeReader reader;
    const auto first = card("00000001");
    assert(reader.read(first, 0));
    assert(!network.offered(reader.scan.uid, reader.time, reader.scan.session));
    network.connectAndAcknowledgeBoot();
    const auto session = network.delivery.session();
    assert(!reader.read(first, session)); // Reconnect while still holding the offline card.
    assert(!reader.read(absent(), session));
    assert(!reader.read(absent(), session));
    assert(reader.read(first, session));
    network.time = reader.time;
    assert(network.offered(reader.scan.uid, reader.time, reader.scan.session));
    assert(network.delivery.next(network.time, network.publication));
}

void rebootAndBackoff() {
    FakeTransport first;
    auto rebootNonce = nonce;
    ++rebootNonce.back();
    FakeTransport rebooted("gate-test", rebootNonce);
    FakeTransport anotherDevice("gate-other");
    first.connectAndAcknowledgeBoot();
    rebooted.connectAndAcknowledgeBoot();
    anotherDevice.connectAndAcknowledgeBoot();
    assert(eventId(first.bytes()) != eventId(rebooted.bytes()));
    assert(eventId(first.bytes()) != eventId(anotherDevice.bytes()));
    assert(!validDeviceId("") && !validDeviceId("-gate") && !validDeviceId("gate\"bad"));
    assert(!validDeviceId("012345678901234567890123456789012"));
    assert(validDeviceId("Gate-2:_p3.z"));
    Delivery invalid;
    assert(!invalid.begin("gate-test", nonce, "with spaces", 0));
    assert(!invalid.begin("gate-test", nonce, "valid", maxWireInteger + 1));
    assert(invalid.begin("01234567890123456789012345678901", nonce,
                         "01234567890123456789012345678901", maxWireInteger));

    Backoff backoff;
    assert(backoff.nextDelay(250) == 1250);
    assert(backoff.nextDelay(0) == 2000);
    for (int i = 0; i < 20; ++i) assert(backoff.nextDelay(UINT32_MAX) <= 30000);
    assert(backoff.nextDelay(0) == 30000);
    backoff.reset();
    assert(backoff.nextDelay(0) == 1000);
}

struct FakeDoor {
    DirectionMachine machine;
    Passage passage;
    uint64_t now = 0;
    unsigned emitted = 0;
    explicit FakeDoor(unsigned debounce = 2) : machine(debounce) {}

    bool sample(unsigned mask, uint64_t session = 1, uint64_t gap = 130) {
        now += gap;
        const bool output = machine.observe(
            mask == 4 ? Zone::unknown : (mask & 1 ? Zone::occupied : Zone::clear),
            mask == 4 ? Zone::unknown : (mask & 2 ? Zone::occupied : Zone::clear),
            now, session, passage);
        if (output) ++emitted;
        return output;
    }

    bool pair(unsigned mask, uint64_t session = 1) {
        assert(!sample(mask, session));
        return sample(mask, session);
    }
};

void directionSequences() {
    FakeDoor door;
    assert(!door.pair(0));
    assert(!door.pair(1));
    assert(!door.pair(3));
    assert(!door.pair(2));
    assert(door.pair(0));
    assert(door.passage.direction == Direction::entry && door.passage.session == 1);
    assert(!door.pair(0));
    assert(!door.pair(2));
    assert(!door.pair(3));
    assert(!door.pair(1));
    assert(door.pair(0));
    assert(door.passage.direction == Direction::exit && door.emitted == 2);

    FakeDoor noisy;
    assert(!noisy.pair(0));
    assert(!noisy.sample(1));
    assert(!noisy.pair(0)); // one noisy detection
    assert(!noisy.pair(3)); // both first, ambiguous
    assert(!noisy.pair(2));
    assert(!noisy.pair(0));
    assert(!noisy.pair(1));
    assert(!noisy.pair(3));
    assert(!noisy.pair(1)); // turn around
    assert(!noisy.pair(0));
    assert(!noisy.pair(1));
    assert(!noisy.pair(0)); // incomplete
    assert(noisy.emitted == 0);

    FakeDoor recovery;
    assert(!recovery.pair(0));
    assert(!recovery.pair(1));
    assert(!recovery.pair(4)); // no valid echo, not clear
    assert(!recovery.pair(3));
    assert(!recovery.pair(2));
    assert(!recovery.pair(0));
    assert(!recovery.pair(1));
    assert(!recovery.pair(3));
    assert(!recovery.pair(2));
    assert(recovery.pair(0));
    assert(recovery.emitted == 1);

    FakeDoor timeout;
    assert(!timeout.pair(0));
    assert(!timeout.pair(1));
    for (int i = 0; i < 36; ++i) assert(!timeout.sample(1));
    assert(!timeout.pair(3));
    assert(!timeout.pair(2));
    assert(!timeout.pair(0));
    assert(!timeout.pair(1));
    assert(!timeout.sample(3, 1, 500)); // stale paired sample gap
    assert(!timeout.pair(3));
    assert(!timeout.pair(2));
    assert(!timeout.pair(0));
    assert(timeout.emitted == 0);

    FakeDoor offline;
    assert(!offline.pair(0));
    assert(!offline.pair(1, 0));
    assert(!offline.pair(3, 2));
    assert(!offline.pair(2, 2));
    assert(offline.pair(0, 2));
    assert(offline.passage.session == 0);

    FakeDoor startupOccupied;
    assert(!startupOccupied.pair(1));
    assert(!startupOccupied.pair(3));
    assert(!startupOccupied.pair(2));
    assert(!startupOccupied.pair(0));
    assert(startupOccupied.emitted == 0);
    assert(!startupOccupied.pair(1));
    assert(!startupOccupied.pair(2)); // no observed overlapping stage
    assert(!startupOccupied.pair(0));
    assert(startupOccupied.emitted == 0);

    FakeDoor singlePair(1); // optional faster bench setting
    assert(!singlePair.sample(0));
    assert(!singlePair.sample(1));
    assert(!singlePair.sample(3));
    assert(!singlePair.sample(2));
    assert(singlePair.sample(0));
    assert(singlePair.passage.direction == Direction::entry);

    FakeDoor finalReconnect;
    assert(!finalReconnect.pair(0));
    assert(!finalReconnect.pair(1));
    assert(!finalReconnect.pair(3));
    assert(!finalReconnect.pair(2));
    assert(!finalReconnect.sample(0, 1));
    assert(finalReconnect.sample(0, 2));
    assert(finalReconnect.passage.session == 0);

    // Even one contradictory pair must not become a plausible crossing after debounce.
    FakeDoor ambiguousStart;
    assert(!ambiguousStart.pair(0));
    assert(!ambiguousStart.sample(3));
    assert(!ambiguousStart.pair(1));
    assert(!ambiguousStart.pair(3));
    assert(!ambiguousStart.pair(2));
    assert(!ambiguousStart.pair(0));
    assert(ambiguousStart.emitted == 0);

    FakeDoor reversal;
    assert(!reversal.pair(0));
    assert(!reversal.pair(1));
    assert(!reversal.pair(3));
    assert(!reversal.pair(2));
    assert(!reversal.sample(3)); // brief reverse after apparent progress
    assert(!reversal.pair(0));
    assert(reversal.emitted == 0);
    assert(!reversal.pair(2));
    assert(!reversal.pair(3));
    assert(!reversal.pair(1));
    assert(reversal.pair(0));

    FakeDoor sessionBoundary;
    assert(!sessionBoundary.pair(0));
    assert(!sessionBoundary.sample(1, 1));
    assert(!sessionBoundary.sample(1, 2)); // connection changes during debounce
    assert(!sessionBoundary.pair(3, 2));
    assert(!sessionBoundary.pair(2, 2));
    assert(sessionBoundary.pair(0, 2));
    assert(sessionBoundary.passage.session == 0);

    assert(classifyDistance(0, Zone::clear, 600, 800) == Zone::unknown);
    assert(classifyDistance(500, Zone::clear, 600, 800) == Zone::occupied);
    assert(classifyDistance(700, Zone::occupied, 600, 800) == Zone::occupied);
    assert(classifyDistance(700, Zone::unknown, 600, 800) == Zone::unknown);
    assert(classifyDistance(900, Zone::occupied, 600, 800) == Zone::clear);
}

void passageDelivery() {
    FakeTransport net;
    net.connectAndAcknowledgeBoot();
    Passage passage;
    passage.direction = Direction::entry;
    passage.capturedAt = net.time;
    passage.session = net.delivery.session();
    assert(net.offered(uid("00000001"), net.time, passage.session));
    assert(net.delivery.offer(passage, net.time));
    assert(net.delivery.next(net.time, net.publication));
    assertContains(net.bytes(), "\"type\":\"rfid.scanned\"");
    net.delivery.finish(PublishResult::acknowledged, net.time);
    assert(net.delivery.next(net.time, net.publication));
    const auto frame = net.bytes();
    assertContains(frame, "\"type\":\"passage.detected\"");
    assertContains(frame, "\"direction\":\"entry\"");
    net.delivery.finish(PublishResult::retryable, net.time);
    assert(net.delivery.next(net.time + 100, net.publication));
    assert(net.bytes() == frame);
    net.delivery.finish(PublishResult::acknowledged, net.time + 100);
    assert(!net.delivery.offer(passage, net.time + scanLifetimeMs));
    net.delivery.disconnected();
    net.delivery.connected();
    assert(!net.delivery.offer(passage, net.time + 101));
    assert(!net.delivery.next(net.time + 102, net.publication));
    assert(net.delivery.drops().passageLost == 2);

    passage.session = net.delivery.session();
    passage.capturedAt = net.time + 200;
    for (std::size_t i = 0; i < queueCapacity; ++i) assert(net.delivery.offer(passage, passage.capturedAt));
    assert(!net.delivery.offer(passage, passage.capturedAt));
    assert(net.delivery.next(passage.capturedAt, net.publication));
    net.delivery.finish(PublishResult::disconnected, passage.capturedAt);
    assert(net.delivery.drops().passageLost == 2 + 1 + queueCapacity);
}

void boundSession() {
    auto bootNonce = nonce;
    ++bootNonce.back();
    FakeTransport network("gate-test", bootNonce);
    const std::array<uint8_t, 8> a{{0,1,2,3,4,5,6,0xff}}, b{{8,9,10,11,12,13,14,15}};
    assert(network.delivery.connected(a, network.time));
    assert(network.delivery.next(network.time, network.publication));
    assertContains(network.bytes(), "\"type\":\"device.boot\"");
    network.delivery.finish(PublishResult::acknowledged, network.time);
    assert(network.delivery.session() == 0);
    assert(network.delivery.next(network.time, network.publication));
    const auto marker = network.bytes();
    assertContains(marker, "\"type\":\"gate.session.started\"");
    assertContains(marker, "gate-test:session-00010203040506ff");
    network.delivery.finish(PublishResult::retryable, network.time);
    network.time += 100;
    assert(network.delivery.next(network.time, network.publication) && network.bytes() == marker);
    network.delivery.finish(PublishResult::acknowledged, network.time);
    const auto session = network.delivery.session();
    assert(session != 0);
    assert(network.offered(uid("00000001"), network.time, session));
    assert(network.delivery.next(network.time, network.publication));
    assertContains(network.bytes(), "\"connectionId\":\"00010203040506ff\"");
    Passage oldPassage;
    oldPassage.direction = Direction::entry;
    oldPassage.capturedAt = network.time;
    oldPassage.session = session;
    assert(network.delivery.offer(oldPassage, network.time));
    const auto losses = network.delivery.drops().passageLost;
    network.delivery.disconnected();
    assert(network.delivery.drops().passageLost == losses + 1);
    assert(network.delivery.connected(b, network.time));
    assert(!network.delivery.offer(oldPassage, network.time));
    assert(network.delivery.session() == 0);
    assert(!network.offered(uid("00000001"), network.time, session));
    assert(network.delivery.next(network.time, network.publication));
    assertContains(network.bytes(), "gate-test:session-08090a0b0c0d0e0f");
    std::cout << gateTopic << '\t' << network.bytes() << '\n';
    network.delivery.finish(PublishResult::acknowledged, network.time);
    assert(network.offered(uid("00000001"), network.time, network.delivery.session()));
    assert(network.delivery.next(network.time, network.publication));
    std::cout << gateTopic << '\t' << network.bytes() << '\n';
    network.delivery.finish(PublishResult::acknowledged, network.time);
    FakeDoor door;
    const auto current = network.delivery.session();
    assert(!door.pair(0, current));
    assert(!door.pair(1, session)); // stale crossing cannot acquire the new connection
    assert(!door.pair(3, current));
    assert(!door.pair(2, current));
    assert(door.pair(0, current));
    assert(door.passage.session == 0);
    assert(!network.delivery.offer(door.passage, door.passage.capturedAt));
    assert(!door.pair(1, current));
    assert(!door.pair(3, current));
    assert(!door.pair(2, current));
    assert(door.pair(0, current));
    for (Direction direction : {Direction::entry, Direction::exit}) {
        Passage passage = door.passage;
        passage.direction = direction;
        passage.capturedAt = network.time;
        assert(network.delivery.offer(passage, network.time));
        assert(network.delivery.next(network.time, network.publication));
        const auto frame = network.bytes();
        assertContains(frame, "\"connectionId\":\"08090a0b0c0d0e0f\"");
        network.delivery.finish(PublishResult::retryable, network.time);
        network.time += 100;
        assert(network.delivery.next(network.time, network.publication));
        assert(network.bytes() == frame);
        std::cout << gateTopic << '\t' << network.bytes() << '\n';
        network.delivery.finish(PublishResult::acknowledged, network.time);
    }
}

void emitContractSamples() {
    FakeTransport network;
    network.connectAndAcknowledgeBoot();
    std::cout << gateTopic << '\t' << network.bytes() << '\n';
    for (const char* value : {"00019ABC", "00019ABC0DEF00", "00019ABC0DEF00FFABCD"}) {
        network.time += 5000000000ULL; // The wire uptime also works beyond the 32-bit wrap.
        assert(network.offered(uid(value), network.time, network.delivery.session()));
        assert(network.delivery.next(network.time, network.publication));
        std::cout << gateTopic << '\t' << network.bytes() << '\n';
        network.delivery.finish(PublishResult::acknowledged, network.time);
    }
    for (Direction direction : {Direction::entry, Direction::exit}) {
        ++network.time;
        Passage passage;
        passage.direction = direction;
        passage.capturedAt = network.time;
        passage.session = network.delivery.session();
        assert(network.delivery.offer(passage, network.time));
        assert(network.delivery.next(network.time, network.publication));
        std::cout << gateTopic << '\t' << network.bytes() << '\n';
        network.delivery.finish(PublishResult::acknowledged, network.time);
    }
}

} // namespace

int main() {
    uidFormatting();
    presentation();
    bootAndRetry();
    freshnessAndQueue();
    offlinePresentation();
    rebootAndBackoff();
    directionSequences();
    passageDelivery();
    std::cerr << "9 portable Gate test groups passed\n";
    emitContractSamples();
    boundSession();
}
