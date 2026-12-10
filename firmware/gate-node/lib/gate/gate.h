#pragma once

#include <array>
#include <cstddef>
#include <cstdint>

#include "direction.h"

namespace orfio {

constexpr char gateTopic[] = "orfio/v1/gate/events";
constexpr std::size_t queueCapacity = 8;
constexpr uint64_t scanLifetimeMs = 1000;
constexpr unsigned maxScanAttempts = 2;
constexpr uint64_t maxWireInteger = 9007199254740991ULL;

struct Uid {
    std::array<char, 21> text{};
};

bool formatUid(const uint8_t* bytes, std::size_t length, Uid& uid);
bool validDeviceId(const char* value);

enum class ReadingKind { absent, failed, card };

struct Reading {
    ReadingKind kind = ReadingKind::failed;
    Uid uid{};
};

struct Scan {
    Uid uid{};
    uint64_t capturedAt = 0;
    uint64_t session = 0;
};

class CardPresence {
public:
    bool observe(const Reading& reading, uint64_t now, uint64_t session, Scan& scan);
    bool isHeldCard(const Reading& reading) const {
        return reading.kind == ReadingKind::card && held_.text[0] != '\0' && reading.uid.text == held_.text;
    }

private:
    Uid held_{};
    Scan candidate_{};
    unsigned misses_ = 0;
};

struct Frame {
    std::array<char, 320> bytes{};
    std::size_t length = 0;
};

struct Publication {
    Frame frame{};
    unsigned timeoutMs = 0;
    uint64_t deadlineMs = 0;
};

enum class PublishResult { acknowledged, retryable, disconnected, expired };

struct DropCounts {
    unsigned offline = 0;
    unsigned expired = 0;
    unsigned full = 0;
    unsigned failed = 0;
    unsigned passageLost = 0; // Subset of the above, not an extra loss total.
};

class Delivery {
public:
    bool begin(const char* deviceId, const std::array<uint8_t, 16>& nonce,
               const char* firmwareVersion, uint64_t bootUptime);
    void connected();
    bool connected(const std::array<uint8_t, 8>& connectionNonce, uint64_t now);
    void disconnected();
    uint64_t session() const;
    bool offer(const Scan& scan, uint64_t now);
    bool offer(const Passage& passage, uint64_t now);
    bool next(uint64_t now, Publication& publication);
    void finish(PublishResult result, uint64_t now);
    const DropCounts& drops() const { return drops_; }

private:
    bool encode(const char* type, const char* property, const char* value,
                uint64_t uptime, Frame& frame);
    struct Observation {
        Scan scan{};
        Direction direction = Direction::none;
    };
    bool enqueue(const Observation& observation, uint64_t now);
    void expireWaiting(uint64_t now);

    std::array<char, 33> deviceId_{};
    std::array<char, 33> nonce_{};
    uint64_t sequence_ = 0;
    Frame boot_{};
    Frame sessionStart_{};
    std::array<char, 17> connectionId_{};
    bool sessionAcknowledged_ = true;
    bool bootAcknowledged_ = false;
    bool connected_ = false;
    uint64_t generation_ = 0;
    std::array<Observation, queueCapacity> queue_{};
    std::size_t head_ = 0;
    std::size_t size_ = 0;
    Frame active_{};
    uint64_t activeCapture_ = 0;
    Direction activeDirection_ = Direction::none;
    unsigned attempts_ = 0;
    bool inFlight_ = false;
    uint64_t retryAt_ = 0;
    DropCounts drops_{};
};

class Backoff {
public:
    unsigned nextDelay(uint32_t entropy);
    void reset() { baseMs_ = 1000; }

private:
    unsigned baseMs_ = 1000;
};

} // namespace orfio
