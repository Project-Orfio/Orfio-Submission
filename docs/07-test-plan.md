# 07 — Test Plan

## Software-only
Known RFID+entry; scan without crossing; unknown RFID; entry without RFID; exit; exit-at-zero anomaly; duplicate event ID; two scans/one crossing; token expiry; attendance closed+entry allowed; entry blocked+physical crossing; capacity; server restart; device offline/online; hall command success/timeout; malformed MQTT rejection.

## Gate bench
Board flash/serial; RC522 repeated reads; each ultrasonic alone; verify safe divider wiring; alternating two-sensor operation; normal/fast walking; stop/reverse; backpack/clothing; close-following people; 50+ trial accuracy record.

## Hall bench
Servo movement; no ESP brownout; command/ack; mount stability; humans can still use switch; stop if property could be damaged.

## UI
Galaxy Tab A7 layout; offline/degraded states; readable status; no color-only meaning; lecturer control feedback.
