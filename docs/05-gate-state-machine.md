# 05 — Gate State Model

## Firmware passage machine
HC-SR04 sensors are sampled sequentially, never simultaneously. A valid echo is required for occupied and clear readings; invalid/late samples are unknown. See the [Gate firmware README](../firmware/gate-node/README.md) for provisional wiring, calibration and timing.
- Unarmed startup requires stably clear S1/S2 before counting.
- Entry: stable clear → S1 only → both → S2 only → stable clear. Exit mirrors the sequence.
- Contradictory/reversing evidence, simultaneous initial occupancy, missing stages, unknown/stale samples and timeout suppress passage until the doorway is stably clear again. Debounce and hysteresis reduce noise, but geometry and cadence can cause missed crossings.
- Only completed passages publish `passage.detected`; RFID and physical facts share the existing bounded, same-session event delivery queue. Offline and expired passages are not replayed, so occupancy may drift and requires authorized reconciliation. Firmware never decides attendance credit.
- Thresholds/timings are configuration. ESP32 compilation and physical calibration remain pending for F-09.

## Server identity/attendance machine

The gateway passes each validated Gate event and its server receipt time to the attendance engine. RFID scans start a configurable identity window that defaults to 6 seconds. A scan alone changes neither attendance nor physical occupancy. Each gate retains its latest scan, including unknown or inactive cards, and a current entry consumes it. Entry is eligible to use it from its receipt time up to, but excluding, its expiry. The card must still be assigned to the same active student at entry. Exit has no identity requirement and leaves pending scans available.

Scans and entries older than the last identity-changing receipt for their gate leave newer identity alone. An older entry still counts as a physical passage without an attached identity. Equal receipt times use transaction order. Device uptime is diagnostic. A packet that first arrives late at the gateway gets a fresh server receipt time, so the engine cannot infer its earlier physical occurrence from the v1 wire message.

Every confirmed entry increases occupancy. Capacity compares the **pre-entry** count with the lecture capacity, so a passage can fill the final place. Every exit decreases occupancy with a floor of zero. An exit at zero is recorded with an anomaly flag. Blocked and full entries record both applicable policy violations and still increase physical occupancy. `entry_blocked` takes precedence over `room_full` for the door outcome.

The authoritative lecture selection uses rows marked `active` whose interval contains the server receipt time. Credit requires exactly one matching lecture, an active identified student, allowed entry, space before crossing, open attendance, and no existing attendance row for the student and lecture. An identified entry with no matching lecture yields `allowed_no_credit`. Overlapping active lectures yield `system_error` on entry and leave the passage unassigned. Unknown and inactive cards yield `unknown_card` unless an entry-policy, capacity, or lecture error takes precedence. An expired scan yields `scan_expired`, and an entry with no usable scan yields `unidentified_entry` when those higher-priority conditions do not apply.

To exercise the persisted gateway flow with the demo data, run the commands from the workspace root.

```sh
pnpm db:init data/local/orfio-demo.sqlite
pnpm db:seed data/local/orfio-demo.sqlite
pnpm device:simulate gate data/local/orfio-demo.sqlite
```

The seed's lecture starts in `scheduled` state. The scenario exercises identity and physical occupancy with no active lecture, and a second run replays the same event IDs. Automated tests exercise credit with active lecture fixtures.

## Directional publisher-session reconciliation (software candidate)

This separate branch reconciles the exact #26 direction firmware with #51's opt-in status and strict publisher-session producer. No pin, electrical, acquisition, debounce, crossing or physical acceptance criteria are changed. Both RFID and passage observations use the same connection ID after the boot/session marker PUBACK; stale queued observations and crossings spanning disconnect/reconnect are discarded and counted as passage loss as before. A completed crossing while offline or across a boundary is visible only in local diagnostics, not silently replayed; occupancy may drift and must be reconciled through the documented human procedure before resuming. Configure `ORFIO_ENABLE_GATE_SESSION 1` and the server's matching `ORFIO_GATE_SESSION_ID` only after the coordinated release and bench acceptance. `ORFIO_ENABLE_STATUS` remains separate. USB bench mode stays network-disabled. No flash or actuation from software verification. Preserve #26 at b9abb23; do not merge this candidate before independent review and physical acceptance.
