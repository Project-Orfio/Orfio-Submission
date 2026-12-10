#pragma once

#include <array>
#include <cstddef>
#include <cstdint>
#include <string>
#include <mutex>

namespace orfio {
namespace hall {

constexpr char commandsTopic[] = "orfio/v1/hall/commands";
constexpr char acksTopic[] = "orfio/v1/hall/acks";
constexpr char eventsTopic[] = "orfio/v1/hall/events";
constexpr std::size_t maxFrame = 512;
constexpr std::size_t maxId = 64;
constexpr std::size_t cacheCapacity = 32;
constexpr uint64_t replayMs = 300000;
constexpr uint64_t pendingMs = 1000;
constexpr uint64_t operationMs = 8000; // software ceiling, not servo calibration

enum class State { off, on };
struct Command {
    std::string id, device, actuator;
    State state = State::off;
};
bool validId(const std::string& id);
bool decode(const char* bytes, std::size_t length, Command& out);

enum class Completion { pending, succeeded, failed };
class Actuator {
public:
    virtual ~Actuator() = default;
    // Nonblocking, single owner. Success requires a verified target.
    virtual Completion start(State state) = 0;
    virtual Completion poll() = 0;
    // Disarm, invalidate observations and discard any unconsumed outcome.
    virtual void cancel() = 0;
};
class UnavailableActuator final : public Actuator {
public:
    Completion start(State) override { return Completion::failed; }
    Completion poll() override { return Completion::failed; }
    void cancel() override {}
};

enum class Result { rejected, conflict, expired, full, pending, executed, replayed };
class Executor {
public:
    explicit Executor(Actuator& actuator) : actuator_(actuator) {}
    bool begin(const std::string& device, const std::string& actuator,
               const std::array<uint8_t, 16>& nonce, uint64_t now);
    const std::string& boot() const { return boot_; }
    Result handle(const Command& command, uint64_t now, std::string& ack) {
        return handle(command, now, ack, now);
    }
    Result handle(const Command& command, uint64_t now, std::string& ack, uint64_t capturedAt);
    // Emit at most one terminal ACK; caller services independently of I/O.
    void tick(uint64_t now, std::string& ack);
    // Cache a cancellation failure but never emit an unsolicited offline ACK.
    void disconnected(uint64_t now);
private:
    struct Entry {
        Command command;
        std::string ack;
        uint64_t at = 0;
    };
    std::string envelope(const char* type, uint64_t now, const std::string& payload);
    void finish(std::size_t index, bool success, uint64_t now, std::string& ack);
    Actuator& actuator_;
    std::string device_, actuatorId_, prefix_, boot_;
    uint64_t sequence_ = 0, lastNow_ = 0, startedAt_ = 0, completedAt_ = 0;
    std::array<Entry, cacheCapacity> cache_{};
    std::size_t used_ = 0, active_ = cacheCapacity;
    bool ready_ = false, asynchronous_ = false, completionBarrier_ = false;
};

// Bounded ingress buffer; Mailbox owns it under its mutex.
class Inbox {
public:
    // Stage legal pre-SUBACK deliveries, but do not release them until success.
    void beginSubscription();
    void subscriptionAccepted();
    void connected();
    void disconnected();
    bool receive(const char* bytes, std::size_t length, bool retained, bool qos1, uint64_t now);
    bool offer(const Command& command, uint64_t capturedAt);
    bool next(uint64_t now, Command& out, uint64_t* capturedAt = nullptr);
private:
    struct Pending { Command command; uint64_t at = 0; };
    std::array<Pending, 4> entries_{};
    std::size_t head_ = 0, count_ = 0;
    bool accepting_ = false, ready_ = false;
};
// Cross-task handoff. No driver calls or network I/O under the lock.
// Epoch changes take precedence over any queued work or ACK.
struct Link {
    uint64_t epoch;
    bool ready;
};
class Mailbox {
public:
    Link link();
    uint64_t connected();
    void disconnected();
    // Transfer a validated staged command, preserving its original receipt time.
    bool offer(uint64_t epoch, const Command& command, uint64_t capturedAt);
    bool next(uint64_t epoch, uint64_t now, Command& command, uint64_t* capturedAt = nullptr);
    bool putAck(uint64_t epoch, const std::string& ack);
    bool takeAck(uint64_t epoch, std::string& ack);
private:
    std::mutex mutex_;
    Inbox inbox_;
    std::array<std::string, 4> acks_{};
    uint64_t epoch_ = 0;
    bool ready_ = false;
    std::size_t head_ = 0, count_ = 0;
};

// Only the actuator service task owns this coordinator and Executor.
class Coordinator {
public:
    Coordinator(Executor& executor, Mailbox& mailbox) : executor_(executor), mailbox_(mailbox) {}
    void tick(uint64_t now);
private:
    Executor& executor_;
    Mailbox& mailbox_;
    uint64_t epoch_ = 0;
};

} // namespace hall
} // namespace orfio
