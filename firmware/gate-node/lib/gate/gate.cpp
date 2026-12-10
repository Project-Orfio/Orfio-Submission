#include "gate.h"

#include <algorithm>
#include <cinttypes>
#include <cstdio>
#include <cstring>

namespace orfio {
namespace {

constexpr char hex[] = "0123456789ABCDEF";
constexpr unsigned ackTimeoutMs = 350;
constexpr uint64_t retryDelayMs = 100;

void writeHex(const uint8_t* bytes, std::size_t size, char* output) {
    for (std::size_t i = 0; i < size; ++i) {
        output[2 * i] = hex[bytes[i] >> 4];
        output[2 * i + 1] = hex[bytes[i] & 0x0F];
    }
    output[2 * size] = '\0';
}

bool alphanumeric(char c) {
    return (c >= '0' && c <= '9') || (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z');
}

bool safeToken(const char* value) {
    if (value == nullptr || !alphanumeric(*value)) return false;
    for (std::size_t i = 0; value[i] != '\0'; ++i) {
        const char c = value[i];
        if (i == 32 || (!alphanumeric(c) && c != '-' && c != '_' && c != '.' && c != ':')) {
            return false;
        }
    }
    return true;
}

bool validUid(const Uid& uid) {
    const auto end = std::find(uid.text.begin(), uid.text.end(), '\0');
    const auto length = end - uid.text.begin();
    return (length == 8 || length == 14 || length == 20) &&
           std::all_of(uid.text.begin(), end, [](char c) {
               return (c >= '0' && c <= '9') || (c >= 'A' && c <= 'F');
           });
}

bool fresh(uint64_t capture, uint64_t now) {
    return capture <= now && now - capture < scanLifetimeMs;
}

} // namespace

bool formatUid(const uint8_t* bytes, std::size_t length, Uid& uid) {
    uid = {};
    if (bytes == nullptr || (length != 4 && length != 7 && length != 10)) return false;
    writeHex(bytes, length, uid.text.data());
    return true;
}

bool validDeviceId(const char* value) {
    return safeToken(value);
}

bool CardPresence::observe(const Reading& reading, uint64_t now, uint64_t session, Scan& scan) {
    if (reading.kind == ReadingKind::absent) {
        candidate_ = {};
        if (++misses_ >= 2) {
            held_ = {};
            misses_ = 2;
        }
        return false;
    }

    misses_ = 0;
    if (reading.kind != ReadingKind::card || !validUid(reading.uid)) {
        candidate_ = {};
        return false;
    }
    if (std::strcmp(reading.uid.text.data(), held_.text.data()) == 0) {
        candidate_ = {};
        return false;
    }

    if (held_.text[0] != '\0') {
        if (std::strcmp(reading.uid.text.data(), candidate_.uid.text.data()) != 0) {
            candidate_.uid = reading.uid;
            candidate_.capturedAt = now;
            candidate_.session = session;
            return false;
        }
        scan = candidate_;
        // A replacement first seen offline or before a reconnect remains a local observation.
        if (scan.session != session) scan.session = 0;
    } else {
        scan.uid = reading.uid;
        scan.capturedAt = now;
        scan.session = session;
    }
    held_ = reading.uid;
    candidate_ = {};
    return true;
}

bool Delivery::begin(const char* deviceId, const std::array<uint8_t, 16>& nonce,
                     const char* firmwareVersion, uint64_t bootUptime) {
    if (boot_.length != 0 || !validDeviceId(deviceId) || !safeToken(firmwareVersion) ||
        bootUptime > maxWireInteger) return false;
    std::strcpy(deviceId_.data(), deviceId);
    writeHex(nonce.data(), nonce.size(), nonce_.data());
    return encode("device.boot", "firmwareVersion", firmwareVersion, bootUptime, boot_);
}

bool Delivery::encode(const char* type, const char* property, const char* value,
                      uint64_t uptime, Frame& frame) {
    if (uptime > maxWireInteger || sequence_ == UINT64_MAX) return false;
    // The variable strings are bounded and validated as ASCII tokens before reaching this template.
    char binding[40]{};
    if ((std::strcmp(type, "rfid.scanned") == 0 || std::strcmp(type, "passage.detected") == 0) && connectionId_[0] != '\0') {
        std::snprintf(binding, sizeof(binding), "\"connectionId\":\"%s\",", connectionId_.data());
    }
    const int written = std::snprintf(
        frame.bytes.data(), frame.bytes.size(),
        "{\"schemaVersion\":1,\"id\":\"%s:boot-%s:%" PRIu64 "\",\"deviceId\":\"%s\","
        "\"type\":\"%s\",\"uptimeMs\":%" PRIu64 ",%s\"payload\":{\"%s\":\"%s\"}}",
        deviceId_.data(), nonce_.data(), sequence_ + 1, deviceId_.data(), type, uptime, binding, property, value);
    if (written < 0 || static_cast<std::size_t>(written) >= frame.bytes.size()) return false;
    frame.length = static_cast<std::size_t>(written);
    ++sequence_;
    return true;
}

void Delivery::connected() {
    if (connected_ || boot_.length == 0) return;
    connected_ = true;
    ++generation_;
    retryAt_ = 0;
}

bool Delivery::connected(const std::array<uint8_t, 8>& connectionNonce, uint64_t now) {
    if (connected_ || boot_.length == 0 || now > maxWireInteger) return false;
    constexpr char lowerHex[] = "0123456789abcdef";
    for (std::size_t i = 0; i < connectionNonce.size(); ++i) {
        connectionId_[2*i] = lowerHex[connectionNonce[i] >> 4];
        connectionId_[2*i+1] = lowerHex[connectionNonce[i] & 15];
    }
    connectionId_[16] = '\0';
    const int written = std::snprintf(sessionStart_.bytes.data(), sessionStart_.bytes.size(),
        "{\"schemaVersion\":1,\"id\":\"%s:session-%s\",\"deviceId\":\"%s\","
        "\"type\":\"gate.session.started\",\"uptimeMs\":%" PRIu64 ",\"payload\":{\"connectionId\":\"%s\"}}",
        deviceId_.data(), connectionId_.data(), deviceId_.data(), now, connectionId_.data());
    if (written <= 0 || static_cast<std::size_t>(written) >= sessionStart_.bytes.size()) {
        connectionId_ = {}; return false;
    }
    sessionStart_.length = static_cast<std::size_t>(written);
    sessionAcknowledged_ = false;
    connected();
    return true;
}

void Delivery::disconnected() {
    connected_ = false;
    connectionId_ = {};
    sessionStart_ = {};
    sessionAcknowledged_ = true;
    drops_.offline += static_cast<unsigned>(size_) + (active_.length != 0 ? 1U : 0U);
    for (std::size_t i = 0; i < size_; ++i) {
        if (queue_[(head_ + i) % queueCapacity].direction != Direction::none) ++drops_.passageLost;
    }
    if (active_.length != 0 && activeDirection_ != Direction::none) ++drops_.passageLost;
    head_ = 0;
    size_ = 0;
    active_.length = 0;
    activeDirection_ = Direction::none;
    attempts_ = 0;
    inFlight_ = false;
}

uint64_t Delivery::session() const {
    return connected_ && bootAcknowledged_ && sessionAcknowledged_ ? generation_ : 0;
}

void Delivery::expireWaiting(uint64_t now) {
    // A replacement may use its first read time, so scan ages are not always FIFO.
    const auto waiting = size_;
    for (std::size_t i = 0; i < waiting; ++i) {
        const Observation observation = queue_[head_];
        head_ = (head_ + 1) % queueCapacity;
        --size_;
        if (fresh(observation.scan.capturedAt, now)) {
            queue_[(head_ + size_) % queueCapacity] = observation;
            ++size_;
        } else {
            ++drops_.expired;
            if (observation.direction != Direction::none) ++drops_.passageLost;
        }
    }
}

bool Delivery::offer(const Scan& scan, uint64_t now) {
    Observation observation;
    observation.scan = scan;
    return enqueue(observation, now);
}

bool Delivery::offer(const Passage& passage, uint64_t now) {
    if (passage.direction != Direction::entry && passage.direction != Direction::exit) {
        ++drops_.failed;
        return false;
    }
    Observation observation;
    observation.direction = passage.direction;
    observation.scan.capturedAt = passage.capturedAt;
    observation.scan.session = passage.session;
    return enqueue(observation, now);
}

bool Delivery::enqueue(const Observation& observation, uint64_t now) {
    const auto& scan = observation.scan;
    const bool passage = observation.direction != Direction::none;
    if (scan.session == 0 || scan.session != session()) {
        ++drops_.offline;
        if (passage) ++drops_.passageLost;
        return false;
    }
    if ((observation.direction == Direction::none && !validUid(scan.uid)) || scan.capturedAt > maxWireInteger) {
        ++drops_.failed;
        if (passage) ++drops_.passageLost;
        return false;
    }
    if (!fresh(scan.capturedAt, now)) {
        ++drops_.expired;
        if (passage) ++drops_.passageLost;
        return false;
    }
    expireWaiting(now);
    if (size_ + (active_.length != 0 ? 1U : 0U) == queueCapacity) {
        ++drops_.full;
        if (passage) ++drops_.passageLost;
        return false;
    }
    queue_[(head_ + size_) % queueCapacity] = observation;
    ++size_;
    return true;
}

bool Delivery::next(uint64_t now, Publication& publication) {
    if (!connected_ || inFlight_ || now < retryAt_) return false;
    if (!bootAcknowledged_) {
        publication.frame = boot_;
        publication.timeoutMs = ackTimeoutMs;
        publication.deadlineMs = 0;
        inFlight_ = true;
        return true;
    }

    if (!sessionAcknowledged_) {
        publication.frame = sessionStart_;
        publication.timeoutMs = ackTimeoutMs;
        publication.deadlineMs = 0;
        inFlight_ = true;
        return true;
    }

    if (active_.length != 0 && !fresh(activeCapture_, now)) {
        ++drops_.expired;
        if (activeDirection_ != Direction::none) ++drops_.passageLost;
        active_.length = 0;
        activeDirection_ = Direction::none;
        attempts_ = 0;
    }
    if (active_.length == 0) {
        expireWaiting(now);
        if (size_ == 0) return false;
        const auto observation = queue_[head_];
        const auto& scan = observation.scan;
        head_ = (head_ + 1) % queueCapacity;
        --size_;
        const bool encoded = observation.direction == Direction::none
            ? encode("rfid.scanned", "uid", scan.uid.text.data(), scan.capturedAt, active_)
            : encode("passage.detected", "direction", observation.direction == Direction::entry ? "entry" : "exit",
                     scan.capturedAt, active_);
        if (!encoded) {
            ++drops_.failed;
            if (observation.direction != Direction::none) ++drops_.passageLost;
            return false;
        }
        activeCapture_ = scan.capturedAt;
        activeDirection_ = observation.direction;
    }

    ++attempts_;
    publication.frame = active_;
    publication.deadlineMs = activeCapture_ + scanLifetimeMs;
    publication.timeoutMs = static_cast<unsigned>(
        std::min<uint64_t>(ackTimeoutMs, scanLifetimeMs - (now - activeCapture_)));
    inFlight_ = true;
    return true;
}

void Delivery::finish(PublishResult result, uint64_t now) {
    if (!inFlight_) return;
    inFlight_ = false;
    if (result == PublishResult::disconnected) {
        disconnected();
        return;
    }
    if (result == PublishResult::retryable &&
        (!bootAcknowledged_ || !sessionAcknowledged_ || (attempts_ < maxScanAttempts && fresh(activeCapture_, now)))) {
        retryAt_ = now + retryDelayMs;
        return;
    }
    if (!bootAcknowledged_) {
        if (result == PublishResult::acknowledged) bootAcknowledged_ = true;
        return;
    }
    if (!sessionAcknowledged_) {
        if (result == PublishResult::acknowledged) sessionAcknowledged_ = true;
        return;
    }
    if (result == PublishResult::expired) {
        ++drops_.expired;
    } else if (result != PublishResult::acknowledged) {
        ++drops_.failed;
    }
    if (result != PublishResult::acknowledged && activeDirection_ != Direction::none) ++drops_.passageLost;
    active_.length = 0;
    activeDirection_ = Direction::none;
    attempts_ = 0;
}

unsigned Backoff::nextDelay(uint32_t entropy) {
    constexpr unsigned maximum = 30000;
    const unsigned jitter = entropy % (baseMs_ / 4 + 1);
    const unsigned delay = std::min(baseMs_ + jitter, maximum);
    baseMs_ = std::min(baseMs_ * 2, maximum);
    return delay;
}

} // namespace orfio
