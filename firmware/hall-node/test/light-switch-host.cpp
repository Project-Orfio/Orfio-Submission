#include "controller.h"

#include <cassert>
#include <cstdint>
#include <iostream>
#include <vector>

using namespace orfio::light_switch;

namespace {
struct FakeClock : Clock {
    uint64_t time = 10;
    uint64_t nowMs() const override { return time; }
};
struct FakeDriver : Driver {
    std::vector<uint16_t> actions;
    bool moveOk = true, disableOk = true, enabled = false;
    bool move(uint16_t token) override {
        actions.push_back(token);
        enabled = true; // Even a failed call may have energized output.
        return moveOk;
    }
    bool disable() override {
        actions.push_back(0);
        if (disableOk) enabled = false;
        return disableOk;
    }
};
Calibration calibration() {
    Calibration c;
    // Arbitrary test tokens, not real servo positions or pulse widths.
    c.onPosition = 11; c.offPosition = 22; c.neutralPosition = 33;
    c.pressMs = 40; c.neutralMs = 30; c.verifyMs = 60;
    c.observationMaxAgeMs = 100; c.maxServiceGapMs = 10;
    return c;
}
struct Rig {
    FakeClock clock;
    FakeDriver driver;
    Controller controller{clock, driver};
    void arm(Light state = Light::off) {
        assert(controller.arm(calibration()));
        ++clock.time;
        assert(controller.observe(state, clock.time));
    }
    void step(uint64_t ms) {
        clock.time += ms;
        controller.tick();
    }
    void steps(unsigned count) {
        for (unsigned i = 0; i < count; ++i) step(10);
    }
    void release() {
        steps(4);
        assert(controller.phase() == Phase::returning);
        steps(3);
        assert(controller.phase() == Phase::verifying);
        assert(!driver.enabled);
    }
    void confirm(Light state) {
        ++clock.time;
        assert(controller.observe(state, clock.time));
        assert(controller.takeOutcome() == Outcome::succeeded);
        assert(controller.phase() == Phase::idle);
    }
    void failed(Fault fault) {
        assert(controller.phase() == Phase::unarmed);
        assert(controller.fault() == fault);
        assert(controller.takeOutcome() == Outcome::failed);
        assert(controller.takeOutcome() == Outcome::none);
        assert(controller.request(Light::on) == Request::rejected);
    }
};

void startupAndCalibration() {
    Rig r;
    assert(r.controller.phase() == Phase::unarmed);
    r.controller.tick();
    r.controller.disconnected();
    assert(r.driver.actions.empty());
    assert(r.controller.request(Light::on) == Request::rejected);
    assert(!r.controller.observe(Light::off, r.clock.time));
    auto c = calibration();
    c.onPosition = c.offPosition;
    assert(!r.controller.arm(c));
    c = calibration(); c.neutralPosition = 0;
    assert(!r.controller.arm(c));
    c = calibration(); c.pressMs = 1001;
    assert(!r.controller.arm(c));
    c = calibration(); c.neutralMs = 0;
    assert(!r.controller.arm(c));
    c = calibration(); c.verifyMs = 5001;
    assert(!r.controller.arm(c));
    c = calibration(); c.observationMaxAgeMs = 0;
    assert(!r.controller.arm(c));
    c = calibration(); c.maxServiceGapMs = 101;
    assert(!r.controller.arm(c));
    c = calibration(); c.maxServiceGapMs = c.neutralMs + 1;
    assert(!r.controller.arm(c));
    assert(r.driver.actions.empty());
    assert(r.controller.arm(calibration()));
    assert((r.driver.actions == std::vector<uint16_t>{0}));
    assert(!r.controller.observe(Light::off, r.clock.time));
    assert(!r.controller.observe(Light::off, r.clock.time + 1));
    assert(r.controller.request(Light::on) == Request::rejected);
    assert(r.controller.phase() == Phase::unarmed);
}

void bothDirections() {
    Rig r;
    r.arm();
    assert(r.controller.request(Light::off) == Request::alreadySatisfied);
    assert(r.controller.request(Light::on) == Request::busy);
    assert(r.controller.takeOutcome() == Outcome::succeeded);
    assert((r.driver.actions == std::vector<uint16_t>{0}));
    assert(r.controller.request(Light::on) == Request::started);
    assert(r.controller.request(Light::off) == Request::busy);
    assert(r.controller.takeOutcome() == Outcome::none);
    r.steps(3);
    r.step(9);
    assert(r.controller.phase() == Phase::pressing);
    r.step(1);
    assert(r.controller.phase() == Phase::returning);
    r.steps(3);
    assert(r.controller.phase() == Phase::verifying);
    assert(!r.controller.observe(Light::on, r.clock.time));
    assert(r.controller.takeOutcome() == Outcome::none);
    r.confirm(Light::on);
    assert((r.driver.actions == std::vector<uint16_t>{0, 11, 33, 0}));
    assert(r.controller.request(Light::on) == Request::alreadySatisfied);
    assert(r.controller.takeOutcome() == Outcome::succeeded);
    assert(r.controller.request(Light::off) == Request::started);
    r.release();
    r.confirm(Light::off);
    assert((r.driver.actions == std::vector<uint16_t>{0, 11, 33, 0, 22, 33, 0}));
}

void feedback() {
    Rig stale;
    stale.arm();
    stale.clock.time += 100;
    assert(stale.controller.request(Light::on) == Request::rejected);
    assert(stale.controller.phase() == Phase::unarmed);
    assert(stale.driver.actions.size() == 1);
    Rig unknown;
    unknown.arm();
    assert(!unknown.controller.observe(Light::unknown, unknown.clock.time));
    assert(unknown.controller.request(Light::on) == Request::rejected);
    Rig order;
    order.arm();
    ++order.clock.time;
    assert(order.controller.observe(Light::on, order.clock.time));
    assert(!order.controller.observe(Light::off, order.clock.time - 1));
    assert(order.controller.request(Light::on) == Request::alreadySatisfied);
    Rig mismatch;
    mismatch.arm();
    assert(mismatch.controller.request(Light::on) == Request::started);
    mismatch.steps(1);
    assert(!mismatch.controller.observe(Light::on, mismatch.clock.time));
    mismatch.steps(3);
    mismatch.steps(3);
    ++mismatch.clock.time;
    assert(!mismatch.controller.observe(Light::off, mismatch.clock.time));
    mismatch.failed(Fault::feedback);
    Rig absent;
    absent.arm();
    assert(absent.controller.request(Light::on) == Request::started);
    absent.release();
    absent.step(59);
    assert(absent.controller.phase() == Phase::verifying);
    absent.step(1);
    absent.failed(Fault::feedback);
    Rig unknownDuringMotion;
    unknownDuringMotion.arm();
    assert(unknownDuringMotion.controller.request(Light::on) == Request::started);
    unknownDuringMotion.clock.time += 40;
    assert(!unknownDuringMotion.controller.observe(Light::unknown, unknownDuringMotion.clock.time));
    unknownDuringMotion.failed(Fault::feedback);
    assert((unknownDuringMotion.driver.actions == std::vector<uint16_t>{0, 11, 0}));
}

void cancellation() {
    for (int stage = 0; stage < 3; ++stage) {
        Rig r;
        r.arm();
        assert(r.controller.request(Light::on) == Request::started);
        if (stage >= 1) r.steps(4);
        if (stage == 2) r.steps(3);
        r.controller.manualOverride();
        r.failed(Fault::manualOverride);
        assert(!r.driver.enabled);
        const auto actions = r.driver.actions.size();
        r.steps(20);
        assert(r.driver.actions.size() == actions);
        assert(r.controller.arm(calibration()));
        assert(r.controller.request(Light::on) == Request::rejected);
    }
    Rig r;
    r.arm();
    assert(r.controller.request(Light::on) == Request::started);
    r.controller.disconnected();
    assert(!r.controller.arm(calibration())); // terminal result must be consumed
    r.failed(Fault::disconnected);
    assert(r.controller.arm(calibration()));
    ++r.clock.time;
    assert(r.controller.observe(Light::off, r.clock.time));
    assert(r.controller.request(Light::on) == Request::started);
    r.controller.cancel();
    r.failed(Fault::cancelled);
    assert(!r.driver.enabled);
    Rig idle;
    idle.arm();
    idle.controller.manualOverride();
    assert(idle.controller.takeOutcome() == Outcome::none);
    assert(idle.controller.request(Light::on) == Request::rejected);
    // A new controller starts disabled and never resumes an old operation.
    FakeDriver cleanDriver;
    Controller restarted(idle.clock, cleanDriver);
    restarted.tick();
    assert(cleanDriver.actions.empty());
    assert(restarted.request(Light::off) == Request::rejected);
}

void driverFaults() {
    Rig armFailure;
    armFailure.driver.disableOk = false;
    assert(!armFailure.controller.arm(calibration()));
    assert(armFailure.controller.fault() == Fault::driver);
    assert(armFailure.controller.outputFaultLatched());
    armFailure.driver.disableOk = true;
    assert(!armFailure.controller.arm(calibration()));
    assert(armFailure.controller.recoverOutput());
    assert(armFailure.controller.phase() == Phase::unarmed);
    assert(armFailure.controller.arm(calibration()));
    Rig press;
    press.arm();
    press.driver.moveOk = false;
    assert(press.controller.request(Light::on) == Request::started);
    press.failed(Fault::driver);
    assert(!press.driver.enabled);
    Rig neutral;
    neutral.arm();
    assert(neutral.controller.request(Light::on) == Request::started);
    neutral.driver.moveOk = false;
    neutral.steps(4);
    neutral.failed(Fault::driver);
    assert(!neutral.driver.enabled);
    Rig disable;
    disable.arm();
    assert(disable.controller.request(Light::on) == Request::started);
    disable.steps(4);
    disable.driver.disableOk = false;
    disable.steps(3);
    disable.failed(Fault::driver);
    assert(disable.driver.enabled); // false means the output is not proven safe
    assert(disable.controller.outputFaultLatched());
    const auto actions = disable.driver.actions.size();
    disable.controller.disconnected();
    disable.controller.manualOverride();
    disable.step(100);
    assert(disable.controller.fault() == Fault::driver);
    assert(disable.driver.actions.size() == actions);
    assert(!disable.controller.arm(calibration()));
    assert(!disable.controller.recoverOutput());
    disable.driver.disableOk = true;
    assert(!disable.controller.arm(calibration()));
    assert(disable.controller.recoverOutput());
    assert(!disable.controller.outputFaultLatched());
    assert(disable.controller.phase() == Phase::unarmed);
    assert(disable.controller.fault() == Fault::driver);
    assert(disable.controller.request(Light::on) == Request::rejected);
    assert(disable.controller.arm(calibration()));
    assert(!disable.driver.enabled);
}

void timingAndClock() {
    Rig late;
    late.arm();
    assert(late.controller.request(Light::on) == Request::started);
    late.step(11);
    late.failed(Fault::timing);
    assert((late.driver.actions == std::vector<uint16_t>{0, 11, 0}));
    Rig returning;
    returning.arm();
    assert(returning.controller.request(Light::on) == Request::started);
    returning.steps(4);
    returning.step(11);
    returning.failed(Fault::timing);
    assert(!returning.driver.enabled);
    Rig regression;
    regression.arm();
    assert(regression.controller.request(Light::on) == Request::started);
    --regression.clock.time;
    regression.controller.tick();
    regression.failed(Fault::clock);
    assert(!regression.controller.arm(calibration()));
    ++regression.clock.time;
    assert(regression.controller.arm(calibration()));
    // A feedback callback cannot move the servo or hide a stalled service loop.
    Rig callbacks;
    callbacks.arm();
    assert(callbacks.controller.request(Light::on) == Request::started);
    for (int i = 0; i < 4; ++i) {
        callbacks.clock.time += 10;
        assert(!callbacks.controller.observe(Light::on, callbacks.clock.time));
    }
    assert((callbacks.driver.actions == std::vector<uint16_t>{0, 11}));
    callbacks.controller.tick();
    callbacks.failed(Fault::timing);
    assert((callbacks.driver.actions == std::vector<uint16_t>{0, 11, 0}));
    // A late observation must fail even when tick has not yet run at deadline.
    Rig deadline;
    deadline.arm();
    assert(deadline.controller.request(Light::on) == Request::started);
    deadline.release();
    deadline.clock.time += 60;
    assert(!deadline.controller.observe(Light::on, deadline.clock.time));
    deadline.failed(Fault::feedback);
    Rig invalid;
    invalid.arm();
    assert(invalid.controller.request(static_cast<Light>(99)) == Request::rejected);
    assert(invalid.driver.actions.size() == 1);
}
}

int main() {
    startupAndCalibration();
    bothDirections();
    feedback();
    cancellation();
    driverFaults();
    timingAndClock();
    std::cout << "F-11: 6 native actuator test groups passed\n";
}
