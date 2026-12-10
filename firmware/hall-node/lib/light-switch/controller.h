#pragma once

#include <cstdint>

namespace orfio {
namespace light_switch {

enum class Light { unknown, off, on };
enum class Phase { unarmed, idle, pressing, returning, verifying };
enum class Request { rejected, busy, started, alreadySatisfied };
enum class Outcome { none, succeeded, failed };
enum class Fault { none, cancelled, manualOverride, disconnected, clock, timing, driver, feedback };

// Abstract calibrated position tokens, NOT PWM widths or angles.
// Physical adapter must map them to bench-verified safe geometry.
struct Calibration {
    uint16_t onPosition = 0;
    uint16_t offPosition = 0;
    uint16_t neutralPosition = 0;
    uint32_t pressMs = 0;
    uint32_t neutralMs = 0;
    uint32_t verifyMs = 0;
    uint32_t observationMaxAgeMs = 0;
    uint32_t maxServiceGapMs = 0;
};

class Clock {
public:
    virtual ~Clock() = default;
    virtual uint64_t nowMs() const = 0;
};

class Driver {
public:
    virtual ~Driver() = default;
    // Nonblocking; output must be disabled by hardware default.
    virtual bool move(uint16_t positionToken) = 0;
    // Best effort; false means output safety cannot be established.
    virtual bool disable() = 0;
};

bool validCalibration(const Calibration& calibration);

// Single owner; call tick regularly and deliver disconnect/manual override
// immediately. Hardware must enforce a separate output timeout on stalled code.
class Controller {
public:
    Controller(Clock& clock, Driver& driver) : clock_(clock), driver_(driver) {}
    Controller(const Controller&) = delete;
    Controller& operator=(const Controller&) = delete;
    bool arm(const Calibration& calibration);
    // Local operator recovery only, after mechanical safety is established.
    // A successful disable clears the latch, but never arms or moves.
    bool recoverOutput();
    bool outputFaultLatched() const { return outputFault_; }
    // Caller supplies locally trusted physical observation, captured in this
    // clock domain. No inference from servo position or desired state.
    bool observe(Light state, uint64_t capturedAt);
    Request request(Light target);
    void tick();
    void cancel();
    void manualOverride();
    void disconnected();
    Outcome takeOutcome();
    Phase phase() const { return phase_; }
    Fault fault() const { return fault_; }

private:
    bool readTime(uint64_t& now);
    bool service(uint64_t now);
    void abort(Fault fault);
    bool fresh(uint64_t now) const;
    bool active() const;
    Clock& clock_;
    Driver& driver_;
    Calibration config_{};
    Phase phase_ = Phase::unarmed;
    Outcome outcome_ = Outcome::none;
    Fault fault_ = Fault::none;
    Light observed_ = Light::unknown, target_ = Light::unknown;
    uint64_t armedAt_ = 0, observedAt_ = 0, phaseAt_ = 0;
    uint64_t lastNow_ = 0, lastService_ = 0;
    bool timeSeen_ = false, powered_ = false, outputFault_ = false;
};

} // namespace light_switch
} // namespace orfio
