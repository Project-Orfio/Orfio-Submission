#pragma once

#include "hall.h"
#include "controller.h"

namespace orfio {
namespace hall {

// Local observation, calibration and recovery remain explicit owner actions.
// MQTT input cannot arm, recover or supply physical observations.
class ControllerActuator final : public Actuator {
public:
    explicit ControllerActuator(light_switch::Controller& controller) : controller_(controller) {}
    Completion start(State state) override {
        const auto request = controller_.request(state == State::on ?
            light_switch::Light::on : light_switch::Light::off);
        if (request == light_switch::Request::rejected ||
            request == light_switch::Request::busy) {
            cancel();
            return Completion::failed;
        }
        return completion();
    }
    Completion poll() override {
        controller_.tick();
        return completion();
    }
    void cancel() override {
        controller_.disconnected();
        controller_.takeOutcome();
    }
private:
    Completion completion() {
        const auto result = controller_.takeOutcome();
        if (result == light_switch::Outcome::succeeded) return Completion::succeeded;
        if (result == light_switch::Outcome::failed) return Completion::failed;
        return Completion::pending;
    }
    light_switch::Controller& controller_;
};
} // namespace hall
} // namespace orfio
