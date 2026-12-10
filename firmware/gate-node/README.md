# Gate firmware — F-08 RFID and F-09 direction

The Gate reads ISO/IEC 14443-A UIDs and publishes F-01 `device.boot`, `rfid.scanned` and `passage.detected` observations on `orfio/v1/gate/events`. The server owns identity, attendance and occupancy decisions. This feature does not wire a broker into the server or use the reserved Gate topics.

## Board and provisional wiring

Use the project-selected MOST Electronics classic ESP32 development board with USB Type-C. The first delivered board is marked CH340C and enumerated as a QinHeng CH340. The USB bridge does not change the ESP32 build target. PlatformIO's [`esp32dev` target](https://docs.platformio.org/en/latest/boards/espressif32/esp32dev.html) assumes a classic ESP32 and 4 MB flash. Confirm the delivered module marking, flash size and both board silkscreens. A matching software target alone does not confirm the vendor's physical header layout.

| MFRC522 SPI breakout | Provisional ESP32 connection |
| --- | --- |
| 3.3 V | 3V3 |
| GND | GND |
| SCK | GPIO18 |
| MISO | GPIO19 |
| MOSI | GPIO23 |
| SDA / SS | GPIO25 (SPI chip select) |
| RST | GPIO26 |
| IRQ | Leave open |

Wire with power disconnected. Power the ESP32 via USB-C and the reader at **3.3 V only**, with a common ground and short SPI leads. The names in the table are GPIO numbers, not header positions. Override them in `include/local_config.h` after checking the delivered board. Compile-time guards reject duplicate assignments, strap pins, flash/PSRAM pins, the flashing UART, and input-only pins for driven signals. See the [ESP32 GPIO restrictions](https://docs.espressif.com/projects/esp-idf/en/v4.4.7/esp32/api-reference/peripherals/gpio.html) and [MFRC522 electrical specifications](https://www.nxp.com/docs/en/data-sheet/MFRC522.pdf).

### Two HC-SR04 sensors (F-09)

| Signal | S1 (corridor side) | S2 (room side) |
| --- | --- | --- |
| VCC | Regulated 5 V | Regulated 5 V |
| GND | Common GND | Common GND |
| TRIG | GPIO27 | GPIO32 |
| ECHO | Divider to GPIO34 | Divider to GPIO35 |

Each ECHO needs its own measured divider. Use the provisional correction and preconnection checks in [Gate bench qualification](BENCH.md#provisional-divider-correction). GPIO34/35 are input-only. Check the actual board rail and preserve a common ground. The Hall board is separate.

Aim each sensor across the walking path toward a fixed reflecting background; an empty doorway must produce a valid echo beyond the configured clear threshold. Mount the zones with enough overlap for a single person to occupy both during a crossing, while preserving distinguishable first/last zones. Do not obstruct passage or egress. The default thresholds are not measured classroom dimensions.

## Configuration and verification

1. Use PlatformIO Core **6.2.0** with CPython **3.13.14** in an isolated environment. `platformio.ini` pins the approved platform, Arduino framework, compiler, uploader and two libraries.
2. For a configured bench build, copy `include/local_config.example.h` to the Git-ignored `include/local_config.h`. Set a unique case-sensitive device ID (1–32 F-01 identifier characters), the protected 2.4 GHz Wi-Fi network, and the LAN broker's IPv4 address, port and bench credentials. The placeholder configuration builds with networking disabled. Keep the local header and any binary compiled with it private.
3. Run these commands from the repository root. The PlatformIO build does not flash hardware.

```sh
bash firmware/gate-node/test/run.sh
pio run -d firmware/gate-node -e esp32dev
pnpm verify
```

The host runner uses the existing C++ compiler and passes generated firmware frames through the existing F-01 Zod schema, including the MQTT topic check. The firmware toolchain is separate from the software workspace. Use the [Gate bench procedure](BENCH.md) for default/configured ESP32 build evidence and supervised physical verification. F-08 compile evidence does not qualify changed F-09 firmware.

## Direction acquisition and state machine

- Alternating S1/S2 pings: 10 µs trigger, bounded 25 ms echo wait, at least 60 ms quiet after each ping completes. The Arduino loop runs RFID polling and one ultrasonic sample when due; the MQTT task is separate. Actual cadence depends on RFID and scheduling. No echo, invalid distance or excessive pair skew is unknown, not clear.
- Defaults: occupied at ≤600 mm, clear at ≥800 mm, hysteresis in between; 2 consecutive coherent pairs for each stable state, 180 ms maximum within-pair skew, 350 ms maximum pair gap, and 4 s crossing timeout from the first candidate sample. Configuration is in `direction_config.h` with local overrides illustrated in `local_config.example.h`; these are starting values for bench tuning, not validated settings.
- From a stably clear doorway, entry requires S1-only → both → S2-only → clear; exit mirrors that sequence. Publish one physical passage only after stable clearance. Unarmed startup, simultaneous first detection, contradictory/reversing pairs, incomplete or skipped stages, stale pairs, timeout and unknown measurements suppress output until stable clear re-arms the machine. Even a single contradictory pair can cancel a crossing. Do not infer a direction from missing observations.
- Two-sample debounce and sequential pings can miss fast walking, non-overlapping zones, close followers or multiple simultaneous people. At least 120 ms is needed per pair before echo/RFID overhead; each stable stage may need substantially longer. Tune spacing, thresholds and debounce using actual trial results; do not present this as guaranteed counting or identity verification.
- Local serial diagnostics report aggregate entry/exit/invalid-pair counts even with networking disabled, useful for bench comparison. No personal data or raw UIDs are logged.

## Reader behavior and delivery

- Held-card suppression uses the last confirmed UID. Two consecutive clean no-response polls re-arm the same UID. Read errors and collisions interrupt that sequence and preserve the held UID. While a UID is held, a different UID needs two consecutive successful selections. A removal and re-tap shorter than the polling/debounce interval can be indistinguishable from holding the card. Use one card at a time for the bench tests and measure the actual reliable re-tap interval.
- The adapter uses WUPA so halted tags can still be observed. It checks the reader and RF timeout status before reporting a clean miss. An interrupted selection cycles the antenna and invalid reader registers trigger a delayed reinitialization, both without reporting a removal.
- The device uses a per-boot 128-bit nonce generated with the Wi-Fi radio enabled and a monotonic sequence. Retransmissions reuse the encoded bytes. A boot event stays pending across reconnects until the broker acknowledges it. Successful reconnects after that acknowledgment do not create additional boot events.
- A separate FreeRTOS task owns the MQTT session. Wi-Fi and broker reconnects use independent jittered exponential backoff capped at 30 seconds. Scans and completed passages share one eight-slot FIFO RAM buffer in observation-offer order (not necessarily capture-time order). One in-flight event counts toward that limit. A passage may enter only if its first candidate through final clear was observed in the same ready connection; a scan retains its existing F-08 session semantics. A queued observation expires one second after capture/completion. The transport checks the deadline before sending and before each non-blocking socket write. It allows at most two attempts within the original connection, with a retry only when the socket was busy before any MQTT bytes were attempted. The pinned MQTT client closes its connection on a failed publish, so that failure drops the observation. On observed disconnect, queued and uncertain in-flight observations are discarded. A card held from the outage must be removed and presented again.
- Publish MQTT 3.1.1 with QoS 1, clean sessions and no retain flag. PUBACK confirms broker receipt, not server processing or the original physical occurrence time. A publish may have reached the broker even if its acknowledgment was lost. The broker or a subscriber can still deliver a duplicate or delay a message that already left the device. The eventual server subscriber should avoid offline session replay for RFID and retain F-03 duplicate-ID handling. F-04 still starts the six-second identity window at **server receipt**.
- Use synthetic cards and a local bench broker with credentials and a publish ACL restricted to the Gate events topic. Restrict plaintext traffic to an isolated LAN. Do not port-forward the broker or expose it to the internet. Run the [network preflight](../../docs/18-network-and-personal-preferences.md) for the hotspot and fallback router before depending on either. Serial diagnostics report aggregate drops without UIDs or credentials. The passageLost counter is a subset of dropped observations, including uncertain in-flight passages; it does not prove the server missed every counted event. Offline/expired/dropped passages are not replayed because late entries can consume the wrong identity. Occupancy may drift after losses or sensor misses; compare with a manual room count and reconcile using an authorized server-side procedure (not implemented by F-09).

## Hardware validation checklist

Every item below is pending physical hardware.

- [ ] Record the delivered revision, module marking, flash size and header labels. Verify the 3.3 V supply, common ground and provisional SPI mapping before connecting the reader.
- [ ] Flash over the CP2102 USB-C data connection with `pio run -d firmware/gate-node -e esp32dev -t upload`. Check startup and reader initialization with `pio device monitor -d firmware/gate-node` at 115200 baud.
- [ ] Tap each synthetic NTAG215 card repeatedly. Compare the 7-byte UID for consistency across reboots and test orientation and range. If compatible 4- or 10-byte tags are already available, confirm those lengths on a bench too.
- [ ] Hold a card, pull it away and re-tap at different speeds, and swap cards. Record the minimum reliable removal interval. Check that intermittent read faults and obvious collisions do not re-arm a held card.
- [ ] On the isolated hotspot and router, subscribe to the Gate topic and inspect boot and scan frames with internet access disabled. Check cross-device and reboot IDs, boot acknowledgment behavior, and identical bytes if an unacknowledged boot is retried.
- [ ] Interrupt the Wi-Fi or broker before a tap and during a publish, then reconnect. Confirm queued/offline scans do not replay, the held card needs a fresh presentation and the next genuine tap works. Use a clean test subscriber and note any broker-delivered copies or delays separately.
- [ ] Once the server has a real MQTT adapter, repeat the outage/reconnect test with synthetic attendance data and confirm the server does not open a fresh pending identity from stale broker data.

- [ ] With power off, verify both ECHO dividers, 5 V supply and GPIO mapping; test each ultrasonic alone, then alternating operation. Confirm valid empty-background echoes and measured sampling cadence with RFID active.
- [ ] Record at least 50 manual ground-truth trials: entry/exit, normal/fast/slow walking, stops, reversals, incomplete paths, two close followers, simultaneous occupancy, invalid/no echo. Record missed/wrong/duplicate counts and tune geometry and local settings. Do not claim robust multi-person detection.
- [ ] Confirm a tap followed by crossing produces the expected ordered wire events; verify boot while occupied, reconnect mid-crossing, offline passage loss counters and no stale replay. Compare server occupancy against actual headcount after an outage.

Record RFID bench results in Issue #21 and F-09 compile/bench results, physical revision and pin changes in Issue #24 before freezing the hardware map.

## Directional publisher-session reconciliation (software candidate)

This separate branch reconciles the exact #26 direction firmware with #51's opt-in status and strict publisher-session producer. No pin, electrical, acquisition, debounce, crossing or physical acceptance criteria are changed. Both RFID and passage observations use the same connection ID after the boot/session marker PUBACK; stale queued observations and crossings spanning disconnect/reconnect are discarded and counted as passage loss as before. A completed crossing while offline or across a boundary is visible only in local diagnostics, not silently replayed; occupancy may drift and must be reconciled through the documented human procedure before resuming. Configure `ORFIO_ENABLE_GATE_SESSION 1` and the server's matching `ORFIO_GATE_SESSION_ID` only after the coordinated release and bench acceptance. `ORFIO_ENABLE_STATUS` remains separate. USB bench mode stays network-disabled. No flash or actuation from software verification. Preserve #26 at b9abb23; do not merge this candidate before independent review and physical acceptance.
