#include "controller.h"

namespace orfio {
namespace light_switch {
namespace {
bool known(Light state) { return state == Light::on || state == Light::off; }
}

bool validCalibration(const Calibration& c) {
    // Software guardrails only; bench calibration may require tighter limits.
    return c.onPosition && c.offPosition && c.neutralPosition &&
           c.onPosition != c.offPosition && c.onPosition != c.neutralPosition &&
           c.offPosition != c.neutralPosition &&
           c.pressMs > 0 && c.pressMs <= 1000 &&
           c.neutralMs > 0 && c.neutralMs <= 1000 &&
           c.verifyMs > 0 && c.verifyMs <= 5000 &&
           c.observationMaxAgeMs > 0 && c.observationMaxAgeMs <= 5000 &&
           c.maxServiceGapMs > 0 && c.maxServiceGapMs <= 100 &&
           c.maxServiceGapMs <= c.pressMs && c.maxServiceGapMs <= c.neutralMs;
}

bool Controller::active() const {
    return phase_ == Phase::pressing || phase_ == Phase::returning ||
           phase_ == Phase::verifying;
}

void Controller::abort(Fault fault) {
    if (active()) outcome_ = Outcome::failed;
    // A failed move may already have energized the driver.
    if (powered_ && !outputFault_) {
        if (driver_.disable()) powered_ = false;
        else outputFault_ = true;
    }
    // Cancellation, reconnect or clock faults must not hide a failed disable.
    if (outputFault_) fault = Fault::driver;
    phase_ = Phase::unarmed;
    observed_ = target_ = Light::unknown;
    fault_ = fault;
}

bool Controller::readTime(uint64_t& now) {
    now = clock_.nowMs();
    if (timeSeen_ && now < lastNow_) {
        // Keep the old high-water mark. Recovery requires an explicit rearm
        // after the clock catches up, or a controller restart.
        abort(Fault::clock);
        return false;
    }
    lastNow_ = now;
    timeSeen_ = true;
    return true;
}

bool Controller::arm(const Calibration& calibration) {
    uint64_t now;
    if (!readTime(now) || phase_ != Phase::unarmed ||
        outcome_ != Outcome::none || outputFault_ || !validCalibration(calibration)) return false;
    if (!driver_.disable()) {
        powered_ = true;
        outputFault_ = true;
        fault_ = Fault::driver;
        return false;
    }
    powered_ = false;
    config_ = calibration;
    observed_ = target_ = Light::unknown;
    armedAt_ = now;
    phase_ = Phase::idle;
    fault_ = Fault::none;
    return true;
}

bool Controller::recoverOutput() {
    uint64_t now;
    if (!readTime(now) || phase_ != Phase::unarmed ||
        outcome_ != Outcome::none || !outputFault_) return false;
    if (!driver_.disable()) return false;
    powered_ = false;
    outputFault_ = false;
    // Leave the previous fault visible until a distinct local arm.
    return true;
}

bool Controller::fresh(uint64_t now) const {
    return known(observed_) && observedAt_ >= armedAt_ && now >= observedAt_ &&
           now - observedAt_ < config_.observationMaxAgeMs;
}

bool Controller::service(uint64_t now) {
    if (!active()) return true;
    if (powered_ && now - lastService_ > config_.maxServiceGapMs) {
        abort(Fault::timing);
        return false;
    }
    lastService_ = now;
    if (phase_ == Phase::pressing && now - phaseAt_ >= config_.pressMs) {
        // Never extend a missed transition by starting another movement late.
        if (now - phaseAt_ - config_.pressMs >= config_.maxServiceGapMs) {
            abort(Fault::timing);
            return false;
        }
        if (!driver_.move(config_.neutralPosition)) {
            abort(Fault::driver);
            return false;
        }
        phase_ = Phase::returning;
        phaseAt_ = now;
    } else if (phase_ == Phase::returning && now - phaseAt_ >= config_.neutralMs) {
        if (!driver_.disable()) {
            outputFault_ = true;
            abort(Fault::driver);
            return false;
        }
        powered_ = false;
        phase_ = Phase::verifying;
        phaseAt_ = now;
        observed_ = Light::unknown;
    } else if (phase_ == Phase::verifying && now - phaseAt_ >= config_.verifyMs) {
        abort(Fault::feedback);
        return false;
    }
    return true;
}

bool Controller::observe(Light state, uint64_t capturedAt) {
    uint64_t now;
    if (!readTime(now) || phase_ == Phase::unarmed) return false;
    // Observations cannot advance powered phases or refresh their service timer.
    // Only tick() performs timed motion transitions.
    if (!known(state)) {
        abort(Fault::feedback);
        return false;
    }
    if (phase_ == Phase::verifying && now - phaseAt_ >= config_.verifyMs) {
        abort(Fault::feedback);
        return false;
    }
    if (capturedAt <= armedAt_ || capturedAt > now ||
        now - capturedAt >= config_.observationMaxAgeMs) return false;
    if (phase_ == Phase::pressing || phase_ == Phase::returning) return false;
    if (phase_ == Phase::verifying) {
        // A sample taken before or at release cannot verify the result.
        if (capturedAt <= phaseAt_) return false;
        if (state != target_) {
            abort(Fault::feedback);
            return false;
        }
        observed_ = state;
        observedAt_ = capturedAt;
        target_ = Light::unknown;
        phase_ = Phase::idle;
        outcome_ = Outcome::succeeded;
        return true;
    }
    if (known(observed_) && capturedAt <= observedAt_) return false;
    observed_ = state;
    observedAt_ = capturedAt;
    return true;
}

Request Controller::request(Light target) {
    uint64_t now;
    if (!readTime(now)) return Request::rejected;
    // Do not progress an existing movement from incoming commands.
    if (active() || outcome_ != Outcome::none) return Request::busy;
    if (phase_ != Phase::idle || !known(target)) return Request::rejected;
    if (!fresh(now)) {
        abort(Fault::feedback);
        return Request::rejected;
    }
    if (target == observed_) {
        outcome_ = Outcome::succeeded;
        return Request::alreadySatisfied;
    }
    target_ = target;
    observed_ = Light::unknown;
    phase_ = Phase::pressing;
    phaseAt_ = lastService_ = now;
    powered_ = true;
    if (!driver_.move(target == Light::on ? config_.onPosition : config_.offPosition)) {
        abort(Fault::driver);
        // A terminal failure exists even when the driver fails immediately.
    }
    return Request::started;
}

void Controller::tick() {
    uint64_t now;
    if (readTime(now)) service(now);
}
void Controller::cancel() { abort(Fault::cancelled); }
void Controller::manualOverride() { abort(Fault::manualOverride); }
void Controller::disconnected() { abort(Fault::disconnected); }
Outcome Controller::takeOutcome() {
    const auto result = outcome_;
    outcome_ = Outcome::none;
    return result;
}

} // namespace light_switch
} // namespace orfio
