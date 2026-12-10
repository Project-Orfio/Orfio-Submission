# 01 — Roadmap / Dependency Guide

This is a **recommended dependency order**, not a rule preventing work on later features. If the user explicitly chooses a later lane, the agent may work there after checking prerequisites and isolating incomplete integration.

## Foundation lane — shared by everything
- repository/bootstrap/tooling;
- runtime contracts;
- pure domain core;
- DB schema/migrations;
- device gateway abstraction;
- simulator;
- CI/verification.

## Attendance lane
- RFID pending identity;
- S1/S2 entry/exit;
- attendance/occupancy separation;
- policy/capacity decisions;
- dedupe/idempotency;
- manual correction + audit.

## Experience lane
- `/door` tablet UI;
- `/dashboard` lecturer UI;
- `/visualizer` UR112 UI;
- offline/degraded states;
- reporting/export.

## Gate hardware lane
- exact ESP32 board verification;
- RC522 bench test;
- HC-SR04 safety/dividers;
- sequential S1/S2 state machine;
- Wi-Fi/MQTT/protocol;
- simulator parity tests.

## Hall-control lane
- structured command/ack path;
- MG90S bench/power/mount validation;
- light-switch demo;
- additional actuators only after validation.

## IR lane
Can be developed after remote verification even if some other P0 polish remains:
- identify protocol/receiver placement;
- capture/replay remote commands;
- projector/screen command registry;
- multiple emitters only if physical aiming requires them.

## Voice/AI lane
May be developed early behind mocks if the developer wants, but it depends only on the server command abstraction, not hardware completion:
- push-to-talk input;
- strict function schema;
- authorization/validation;
- server command invocation;
- timeout/fallback/manual UI.

## QA/demo lane
Runs throughout:
- unit/integration/scenario tests;
- tablet/browser tests;
- hardware accuracy trials;
- recorded evidence;
- demo script/recovery plan.

## Priority labels
- **P0**: must be stable for the base demo.
- **P1**: high-value enhancement, implement when dependencies are safe.
- **P2**: optional/experimental/future extension.

Priority is not a branch hierarchy and does not stop explicitly requested parallel experimentation.
