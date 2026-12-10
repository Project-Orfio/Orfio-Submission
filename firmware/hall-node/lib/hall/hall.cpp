#include "hall.h"

#include <utility>

namespace orfio {
namespace hall {
namespace {
bool alnum(char c) {
    return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9');
}
int hex(char c) {
    if (c >= '0' && c <= '9') return c - '0';
    if (c >= 'a' && c <= 'f') return c - 'a' + 10;
    if (c >= 'A' && c <= 'F') return c - 'A' + 10;
    return -1;
}
// Only the F-01 command shape is accepted; no generic recursive JSON parsing.
// ASCII escapes are decoded before key/identifier comparisons.
class Parser {
public:
    Parser(const char* bytes, std::size_t length) : p_(bytes), end_(bytes + length) {}
    bool take(char c) {
        ws();
        if (p_ == end_ || *p_ != c) return false;
        ++p_;
        return true;
    }
    bool string(std::string& out) {
        out.clear();
        if (!take('"')) return false;
        while (p_ != end_) {
            char c = *p_++;
            if (c == '"') return true;
            if (c == '\\') {
                if (p_ == end_) return false;
                c = *p_++;
                if (c == 'u') {
                    int value = 0;
                    for (int i = 0; i < 4; ++i) {
                        if (p_ == end_) return false;
                        const int digit = hex(*p_++);
                        if (digit < 0) return false;
                        value = value * 16 + digit;
                    }
                    if (value < 32 || value > 126) return false;
                    c = static_cast<char>(value);
                } else if (c != '"' && c != '\\' && c != '/') return false;
            }
            if (c < 32 || c > 126 || out.size() >= maxId) return false;
            out.push_back(c);
        }
        return false;
    }
    bool payload(Command& out) {
        if (!take('{')) return false;
        unsigned seen = 0;
        do {
            std::string key, value;
            if (!string(key) || !take(':') || !string(value)) return false;
            unsigned bit = 0;
            if (key == "actuatorId" && validId(value)) { bit = 1; out.actuator = value; }
            else if (key == "state" && (value == "on" || value == "off")) {
                bit = 2; out.state = value == "on" ? State::on : State::off;
            } else return false;
            if (seen & bit) return false;
            seen |= bit;
        } while (take(','));
        return seen == 3 && take('}');
    }
    bool command(Command& out) {
        if (!take('{')) return false;
        unsigned seen = 0;
        do {
            std::string key, value;
            if (!string(key) || !take(':')) return false;
            unsigned bit = 0;
            if (key == "schemaVersion") {
                bit = 1;
                // The canonical wire representation is integer token 1.
                if (!take('1')) return false;
            } else if (key == "payload") {
                bit = 2;
                if (!payload(out)) return false;
            } else {
                if (!string(value)) return false;
                if (key == "commandId" && validId(value)) { bit = 4; out.id = value; }
                else if (key == "deviceId" && validId(value)) { bit = 8; out.device = value; }
                else if (key == "type" && value == "light.set") bit = 16;
                else return false;
            }
            if (seen & bit) return false;
            seen |= bit;
        } while (take(','));
        if (seen != 31 || !take('}')) return false;
        ws();
        return p_ == end_;
    }
private:
    void ws() {
        while (p_ != end_ && (*p_ == ' ' || *p_ == '\t' || *p_ == '\n' || *p_ == '\r')) ++p_;
    }
    const char* p_;
    const char* end_;
};
}

bool validId(const std::string& id) {
    if (id.empty() || id.size() > maxId || !alnum(id.front())) return false;
    for (char c : id) {
        if (!alnum(c) && c != '.' && c != '_' && c != ':' && c != '-') return false;
    }
    return true;
}

bool decode(const char* bytes, std::size_t length, Command& out) {
    if (!bytes || length == 0 || length > maxFrame) return false;
    Command candidate;
    if (!Parser(bytes, length).command(candidate)) return false;
    out = std::move(candidate);
    return true;
}

std::string Executor::envelope(const char* type, uint64_t now, const std::string& payload) {
    return "{\"schemaVersion\":1,\"id\":\"" + prefix_ + std::to_string(++sequence_) +
           "\",\"deviceId\":\"" + device_ + "\",\"type\":\"" + type +
           "\",\"uptimeMs\":" + std::to_string(now) + ",\"payload\":" + payload + "}";
}

bool Executor::begin(const std::string& device, const std::string& actuator,
                     const std::array<uint8_t, 16>& nonce, uint64_t now) {
    if (ready_ || !validId(device) || !validId(actuator) || now > 9007199254740991ULL) return false;
    device_ = device;
    actuatorId_ = actuator;
    prefix_ = device + ":";
    constexpr char digits[] = "0123456789ABCDEF";
    for (auto b : nonce) { prefix_ += digits[b >> 4]; prefix_ += digits[b & 15]; }
    prefix_ += ":";
    boot_ = envelope("device.boot", now, "{\"firmwareVersion\":\"hall-command-1.1.0\"}");
    lastNow_ = now;
    ready_ = true;
    return true;
}

void Executor::finish(std::size_t index, bool success, uint64_t now, std::string& ack) {
    Entry& entry = cache_[index];
    entry.at = now;
    entry.ack = envelope("command.ack", now, "{\"commandId\":\"" + entry.command.id +
                         "\",\"status\":\"" + (success ? "succeeded" : "failed") + "\"}");
    ack = entry.ack;
    if (active_ == index) {
        if (asynchronous_) {
            completedAt_ = now;
            completionBarrier_ = true;
        }
        asynchronous_ = false;
        active_ = cacheCapacity;
    }
}

Result Executor::handle(const Command& command, uint64_t now, std::string& ack, uint64_t capturedAt) {
    ack.clear();
    if (!ready_ || now < lastNow_ || now > 9007199254740991ULL ||
        capturedAt > now || now - capturedAt >= pendingMs ||
        !validId(command.id) || command.device != device_ || !validId(command.actuator) ||
        (command.state != State::on && command.state != State::off)) return Result::rejected;
    lastNow_ = now;
    for (std::size_t i = 0; i < used_; ++i) {
        const Entry& entry = cache_[i];
        if (entry.command.id != command.id) continue;
        if (entry.command.actuator != command.actuator || entry.command.state != command.state)
            return Result::conflict;
        if (i == active_) return Result::pending;
        if (now - entry.at >= replayMs) return Result::expired;
        ack = entry.ack;
        return Result::replayed;
    }
    if (used_ == cacheCapacity) return Result::full;
    // Reserve before invoking the adapter; no eviction during this boot.
    const std::size_t index = used_++;
    cache_[index].command = command;
    // A distinct command captured before or during an asynchronous operation
    // must not become new motion just because it was dequeued after completion.
    if (command.actuator != actuatorId_ || active_ != cacheCapacity ||
        (completionBarrier_ && capturedAt <= completedAt_)) {
        finish(index, false, now, ack);
        return Result::executed;
    }
    active_ = index;
    startedAt_ = now;
    const auto result = actuator_.start(command.state);
    if (result == Completion::pending) {
        asynchronous_ = true;
        return Result::pending;
    }
    finish(index, result == Completion::succeeded, now, ack);
    return Result::executed;
}

void Executor::tick(uint64_t now, std::string& ack) {
    ack.clear();
    if (!ready_) return;
    if (now < lastNow_ || now > 9007199254740991ULL) {
        actuator_.cancel();
        if (active_ != cacheCapacity) finish(active_, false, lastNow_, ack);
        return;
    }
    lastNow_ = now;
    if (active_ == cacheCapacity) return;
    if (now - startedAt_ >= operationMs) {
        actuator_.cancel();
        finish(active_, false, now, ack);
        return;
    }
    const auto result = actuator_.poll();
    if (result != Completion::pending)
        finish(active_, result == Completion::succeeded, now, ack);
}

void Executor::disconnected(uint64_t now) {
    actuator_.cancel();
    if (!ready_) return;
    if (now >= lastNow_ && now <= 9007199254740991ULL) lastNow_ = now;
    if (active_ != cacheCapacity) {
        std::string discarded;
        finish(active_, false, lastNow_, discarded);
    }
}

void Inbox::beginSubscription() { disconnected(); accepting_ = true; }
void Inbox::subscriptionAccepted() { if (accepting_) ready_ = true; }
void Inbox::connected() { beginSubscription(); subscriptionAccepted(); }
void Inbox::disconnected() { accepting_ = ready_ = false; head_ = count_ = 0; }
bool Inbox::receive(const char* bytes, std::size_t length, bool retained, bool qos1, uint64_t now) {
    if (!accepting_ || retained || !qos1 || count_ == entries_.size()) return false;
    Command command;
    if (!decode(bytes, length, command)) return false;
    return offer(command, now);
}
bool Inbox::offer(const Command& command, uint64_t capturedAt) {
    if (!accepting_ || count_ == entries_.size()) return false;
    auto& entry = entries_[(head_ + count_) % entries_.size()];
    entry.command = command;
    entry.at = capturedAt;
    ++count_;
    return true;
}
bool Inbox::next(uint64_t now, Command& out, uint64_t* capturedAt) {
    while (ready_ && count_) {
        const auto& entry = entries_[head_];
        // The owner may sample uptime immediately before the network task
        // enqueues a command using the same monotonic clock. Do not consume
        // that fresh head until the next tick; never extend its receipt TTL.
        if (now < entry.at) return false;
        head_ = (head_ + 1) % entries_.size();
        --count_;
        if (now - entry.at < pendingMs) {
            out = entry.command;
            if (capturedAt) *capturedAt = entry.at;
            return true;
        }
    }
    return false;
}
Link Mailbox::link() {
    const std::lock_guard<std::mutex> lock(mutex_);
    return {epoch_, ready_};
}
uint64_t Mailbox::connected() {
    const std::lock_guard<std::mutex> lock(mutex_);
    ++epoch_;
    ready_ = true;
    inbox_.connected();
    head_ = count_ = 0;
    return epoch_;
}
void Mailbox::disconnected() {
    const std::lock_guard<std::mutex> lock(mutex_);
    if (ready_) ++epoch_;
    ready_ = false;
    inbox_.disconnected();
    head_ = count_ = 0;
}
bool Mailbox::offer(uint64_t epoch, const Command& command, uint64_t capturedAt) {
    const std::lock_guard<std::mutex> lock(mutex_);
    return ready_ && epoch == epoch_ && inbox_.offer(command, capturedAt);
}
bool Mailbox::next(uint64_t epoch, uint64_t now, Command& command, uint64_t* capturedAt) {
    const std::lock_guard<std::mutex> lock(mutex_);
    return ready_ && epoch == epoch_ && inbox_.next(now, command, capturedAt);
}
bool Mailbox::putAck(uint64_t epoch, const std::string& ack) {
    const std::lock_guard<std::mutex> lock(mutex_);
    if (!ready_ || epoch != epoch_ || ack.empty() || ack.size() > maxFrame ||
        count_ == acks_.size()) return false;
    acks_[(head_ + count_) % acks_.size()] = ack;
    ++count_;
    return true;
}
bool Mailbox::takeAck(uint64_t epoch, std::string& ack) {
    const std::lock_guard<std::mutex> lock(mutex_);
    ack.clear();
    if (!ready_ || epoch != epoch_ || !count_) return false;
    ack.swap(acks_[head_]);
    head_ = (head_ + 1) % acks_.size();
    --count_;
    return true;
}
void Coordinator::tick(uint64_t now) {
    const auto link = mailbox_.link();
    if (link.epoch != epoch_) {
        executor_.disconnected(now);
        epoch_ = link.epoch;
    }
    if (!link.ready) return;
    std::string ack;
    executor_.tick(now, ack);
    if (!ack.empty()) mailbox_.putAck(epoch_, ack);
    Command command;
    uint64_t capturedAt = 0;
    if (mailbox_.next(epoch_, now, command, &capturedAt)) {
        executor_.handle(command, now, ack, capturedAt);
        if (!ack.empty()) mailbox_.putAck(epoch_, ack);
    }
    // A concurrent disconnect can occur after a snapshot. Never publish its
    // stale result; cancel as soon as the owner observes the new epoch.
    const auto after = mailbox_.link();
    if (after.epoch != epoch_) {
        executor_.disconnected(now);
        epoch_ = after.epoch;
    }
}
} // namespace hall
} // namespace orfio
