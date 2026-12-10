#pragma once

#include <cstdint>

namespace orfio {

enum class Direction { none, entry, exit };
enum class Zone { unknown, clear, occupied };

struct Passage {
    Direction direction = Direction::none;
    uint64_t capturedAt = 0;
    uint64_t session = 0;
};

// A valid echo is required even for clear: aim each sensor at a fixed background.
// Hysteresis prevents a reading near the threshold from repeatedly flipping state.
inline Zone classifyDistance(unsigned mm, Zone previous, unsigned enterMm, unsigned clearMm) {
    if (mm == 0 || mm < 20 || mm > 4000) return Zone::unknown;
    if (mm <= enterMm) return Zone::occupied;
    if (mm >= clearMm) return Zone::clear;
    return previous;
}

// Conservative one-person crossing: clear -> first only -> both -> second only -> clear.
// Require stable paired samples; any unknown or ambiguous reversal requires rearming.
class DirectionMachine {
public:
    enum class State { unarmed, idle, first, both, second };
    State state() const { return state_; }
    DirectionMachine(unsigned stablePairs = 2, uint64_t timeoutMs = 4000,
                     uint64_t maxGapMs = 350)
        : stablePairs_(stablePairs ? stablePairs : 1), timeoutMs_(timeoutMs), maxGapMs_(maxGapMs) {}

    bool observe(Zone s1, Zone s2, uint64_t now, uint64_t session, Passage& result) {
        if (seen_ && (now < last_ || now - last_ > maxGapMs_)) reset();
        seen_ = true;
        last_ = now;
        if (state_ != State::idle && state_ != State::unarmed &&
            (now < started_ || now - started_ >= timeoutMs_)) reset();
        if (s1 == Zone::unknown || s2 == Zone::unknown) {
            reset();
            return false;
        }
        if (state_ != State::idle && state_ != State::unarmed && session != session_) session_ = 0;
        const unsigned mask = (s1 == Zone::occupied ? 1U : 0U) |
                              (s2 == Zone::occupied ? 2U : 0U);
        // Reject contradictory evidence immediately, even before debounce. A
        // short ambiguous overlap or reversal must not be hidden by filtering.
        const unsigned second = first_ == 1 ? 2U : 1U;
        if ((state_ == State::idle &&
             (mask == 3 || (candidate_ == 1 && mask == 2) || (candidate_ == 2 && mask == 1))) ||
            (state_ == State::first && mask != first_ && mask != 3) ||
            (state_ == State::both && mask != 3 && mask != second) ||
            (state_ == State::second && mask != second && mask != 0)) {
            reset();
        }
        if (mask != candidate_) {
            candidate_ = mask;
            count_ = 1;
            candidateSession_ = session;
            candidateAt_ = now;
        } else {
            if (count_ < stablePairs_) ++count_;
            if (session != candidateSession_) candidateSession_ = 0;
        }
        if (count_ < stablePairs_ || mask == stable_) return false;
        stable_ = mask;
        switch (state_) {
        case State::unarmed:
            if (mask == 0) state_ = State::idle;
            break;
        case State::idle:
            if (mask == 1 || mask == 2) {
                first_ = mask;
                started_ = candidateAt_;
                session_ = candidateSession_;
                state_ = State::first;
            } else if (mask != 0) reset();
            break;
        case State::first:
            if (mask == 3) state_ = State::both;
            else reset();
            break;
        case State::both:
            if (mask == (first_ == 1 ? 2U : 1U)) state_ = State::second;
            else reset();
            break;
        case State::second:
            if (mask == 0) {
                result.direction = first_ == 1 ? Direction::entry : Direction::exit;
                result.capturedAt = now;
                result.session = session_;
                state_ = State::idle;
                return true;
            }
            reset();
            break;
        }
        return false;
    }

private:
    void reset() {
        state_ = State::unarmed;
        stable_ = candidate_ = 4;
        count_ = 0;
        session_ = candidateSession_ = 0;
    }
    State state_ = State::unarmed;
    unsigned stablePairs_;
    uint64_t timeoutMs_;
    uint64_t maxGapMs_;
    unsigned stable_ = 4;
    unsigned candidate_ = 4;
    unsigned count_ = 0;
    unsigned first_ = 0;
    uint64_t started_ = 0;
    uint64_t last_ = 0;
    uint64_t session_ = 0;
    uint64_t candidateSession_ = 0;
    uint64_t candidateAt_ = 0;
    bool seen_ = false;
};

} // namespace orfio
