# Orfio Technical Showcase / Viva Reference

This is a source-grounded technical reference for explaining the Orfio educational prototype. It complements the bilingual showcase PDFs prepared from the team's hardware study guides. It documents the design and its evidence limits; it is not a claim that every optional physical path has passed end-to-end acceptance.

## 1. System overview

- **Gate / Node 1:** classic ESP32 DevKit, MFRC522 RFID reader, and two optional HC-SR04 ultrasonic sensors.
- **Hall / Node 2:** a separate classic ESP32 DevKit and an MG90S servo used in a supervised mechanical light-switch prototype.
- **Local application:** Next.js/React/TypeScript web UI, Fastify server, SQLite persistence, MQTT messaging via Mosquitto, Zod/shared contracts, and Python setup/flash tools.
- **Data path:** device evidence → Wi-Fi LAN → MQTT broker → server validation and attendance rules → SQLite transaction → lecturer/student-door UI and CSV report.
- Wi-Fi is the network link; MQTT is the publish/subscribe application protocol. A Wi-Fi connection alone does not prove broker/MQTT readiness.

## 2. Gate / Node 1 — RFID pin map

The uploaded MFRC522 wiring guide documents this SPI mapping:

| MFRC522 pin | Gate ESP32 pin | Meaning |
|---|---|---|
| SDA / SS | GPIO25 | SPI chip-select (CS); it is not I²C SDA in this configuration |
| SCK | GPIO18 | SPI clock from ESP32 |
| MOSI | GPIO23 | Master-out, slave-in: ESP32 → reader |
| MISO | GPIO19 | Master-in, slave-out: reader → ESP32 |
| RST | GPIO26 | Reader reset |
| 3.3V | 3V3 | Reader supply |
| GND | GND | Common reference / return |
| IRQ | NC | Not connected in the documented wiring |

The MFRC522 is for compatible 13.56 MHz contactless cards. The card's UID is read by the reader; the server maps that identifier to a student record. The UID is not the student's name and is not treated as uncopyable high-security authentication.

## 3. Gate / Node 1 — ultrasonic wiring

Both HC-SR04 modules are documented with 5 V supply and common ground.

| Signal | S1 | S2 | Explanation |
|---|---:|---:|---|
| VCC | 5 V | 5 V | Sensor supply |
| GND | Common GND | Common GND | Shared voltage reference and return |
| TRIG | GPIO27 | GPIO32 | ESP32 output pulse starts a measurement |
| ECHO | Through its own divider → GPIO34 | Through its own divider → GPIO35 | Echo pulse width is measured by the ESP32 |

GPIO34 and GPIO35 are input-only pins on the classic ESP32 family. They are appropriate for reading ECHO, not for generating TRIG.

The common HC-SR04 measurement model is:

`distance = speed_of_sound × echo_round_trip_time / 2`

The division by two is required because the pulse travels to the target and back. A missing echo means **unknown / invalid**, not a confirmed empty zone.

## 4. ECHO voltage divider — documented assembly versus newer proposal

### Team's uploaded as-built wiring guide

The uploaded ultrasonic guide documents **four resistors per sensor**:

- Upper series string: 1.0 kΩ + 1.8 kΩ = 2.8 kΩ, from sensor ECHO to the midpoint.
- Lower series string: 1.8 kΩ + 1.0 kΩ = 2.8 kΩ, from the midpoint to common GND.
- The midpoint is tapped to GPIO34 for S1 or GPIO35 for S2.
- There is one independent divider per sensor. The grounds are common.

Nominal calculation at 5.0 V:

`Vout = Vin × Rbottom / (Rtop + Rbottom) = 5 × 2.8 / (2.8 + 2.8) = 2.50 V`

Total divider resistance is 5.6 kΩ; nominal divider current is approximately 5/5600 = 0.89 mA. These are calculations using nominal values, not a fresh measurement of the current assembly.

### Newer repository bench proposal

The current public `firmware/gate-node/BENCH.md` also records a **proposed** alternative ratio: 1.8 kΩ upper and 2.8 kΩ lower (1.8 kΩ + 1.0 kΩ in series), giving approximately 3.04 V from 5 V.

That proposal is **not evidence that the physical breadboard was changed**. Do not conflate the two. Inspect and measure the actual assembly before claiming which ratio is currently installed or changing it.

The uploaded guide's 2.50 V nominal as-built output is close to the classic ESP32's specified minimum HIGH threshold at 3.3 V (0.75 × 3.3 = 2.475 V). This leaves limited nominal margin. The team's earlier ADC test used a known 3.3 V GPIO signal and observed about half voltage; it did not measure the 5 V ECHO pulse peak with an oscilloscope. Therefore it does not prove the real ECHO high-level margin or explain a particular invalid-reading failure.

### Resistor identification

For the documented four-band, ±5% resistors:

- 1.0 kΩ: brown – black – red – gold.
- 1.8 kΩ: brown – grey – red – gold.
- Gold is the tolerance band (typically ±5%).
- Ordinary fixed resistors are not polarized; reversing one does not change its electrical behavior.

## 5. Breadboard topology

For the documented half-size breadboard convention:

- A–E holes in the same numbered column are internally connected.
- F–J holes in the same numbered column form a separate connected group.
- The centre trench separates A–E from F–J.
- Adjacent numbered columns are not connected by default.
- Power rails are separate from the terminal strips and may be split in the middle.
- A jumper is required to join separate groups or split rail segments.

The uploaded ultrasonic guide records an earlier physical layout: S1 columns 1, 5, 10, 15 and 20, with midpoint A10 → GPIO34; S2 columns 31, 35, 40, 45 and 50, with midpoint A40 → GPIO35; and a ground bridge B20 → E50. These are documented coordinates for that particular assembly, not a universal breadboard rule. Verify the actual wire endpoints if the layout has since been rearranged.

## 6. Direction logic

The public Gate configuration defaults document:

- Enter threshold: 600 mm.
- Clear threshold: 800 mm.
- Two stable pairs before accepting a state transition.
- Passage timeout: 4,000 ms.
- Quiet interval between sensor pings: 60 ms.
- Maximum pair skew: 180 ms.
- Maximum pair gap: 350 ms.

Hysteresis: a valid measurement at or below 600 mm is classified occupied; at or above 800 mm it is clear; between thresholds the previous state is retained. Invalid / absent echo is unknown.

With bit order `S2 S1`, an S1-first passage is:

`00 → 01 → 11 → 10 → 00`

The reverse sequence indicates the opposite direction. A complete stable sequence is needed. Unknown readings, timeout, excessive gaps or ambiguous reversals reset/re-arm the state machine. The algorithm is conservative: it prefers rejecting uncertain evidence over inventing a direction.

Physical directional accuracy still requires correctly mounted sensors, valid fixed-background echoes and labelled walking trials. Do not claim full physical acceptance from simulator tests or isolated sensor tests.

## 7. Hall / Node 2 — servo power and signal

The uploaded servo guide documents this topology:

| Connection | From → To | Purpose |
|---|---|---|
| PWM signal | Hall ESP32 GPIO18 / D18 → MG90S orange (some leads may be yellow) | Position command only |
| Servo supply | USB-A breakout VCC / VBUS (+5 V) → MG90S red | External motor supply |
| Servo return | MG90S brown → USB-A breakout GND | Motor-current return |
| Common reference | Hall ESP32 GND → same USB-A breakout GND node | Gives the D18 signal a common voltage reference |
| Capacitor positive | 470 µF capacitor + → +5 V node | Positive supply side |
| Capacitor negative | Stripe-marked − → GND node | Ground side |
| Controller supply | Laptop USB → Hall ESP32 USB socket | Powers/programs the ESP32 separately |

**Do not connect power-bank +5 V to ESP32 VIN or 3V3 while the Hall board is powered from laptop USB.** Only the grounds are shared in the documented arrangement.

### USB-A male breakout

It is a connector breakout that exposes USB VBUS/VCC (+5 V nominal) and GND as accessible pins. It is not a voltage regulator or controller. The servo power circuit does not use USB D+ or D− data pins.

### 470 µF / 25 V electrolytic capacitor

- 470 µF is capacitance; 25 V is its rated maximum working voltage, not the output voltage.
- The capacitor is **in parallel** across +5 V and GND, near the servo supply.
- It provides a small local charge reserve for short current surges and can help reduce transient dips. It cannot replace a capable 5 V source or guarantee against a power bank's low-load auto shutoff.
- At 5 V, `Q = C × V = 470 µF × 5 V = 2.35 mC`.
- On a typical aluminium electrolytic capacitor, the body stripe marks the negative side. Connect − to GND and + to +5 V. The longer lead is usually positive only if the leads have not been trimmed; confirm the body marking.
- Reverse polarity can cause leakage, heating, venting or failure. Never reverse it as an experiment.

### Series versus parallel in Node 2

- The capacitor is parallel with the servo supply because both capacitor leads connect to the same two electrical nodes as the supply: +5 V and GND.
- Servo red and capacitor positive are branches sharing the +5 V node.
- Servo brown, capacitor negative, power-bank GND and ESP32 GND share the common GND node.
- D18 is a separate signal path; it is not joined to +5 V or GND.

### MG90S / PWM

The public servo bench source documents GPIO18, a 20,000 µs frame (50 Hz), pulse bounds of 1,000–2,000 µs and 60 frames per movement command (1.2 seconds). The exact physical angle depends on the actual servo variant and mechanism; pulse width is not a degree measurement.

**Important implementation boundary:** public Hall production `main.cpp` instantiates `UnavailableActuator`. The separate `servo_bench.h` provides the optional standalone calibration/diagnostic path. The team observed standalone servo movement and mechanical light-switch operation, but this source snapshot does not establish a qualified production MQTT lecturer-command-to-servo path or independent lamp-state feedback.

## 8. Software and attendance data flow

- **Frontend:** Next.js / React / TypeScript lecturer and student-door interfaces.
- **Server:** Node.js / Fastify API and event processing.
- **Database:** SQLite with migrations and transactional reads/writes.
- **Messaging:** Mosquitto MQTT; Gate/Hall devices communicate over Wi-Fi and publish/subscribe using the project contracts.
- **Firmware:** C++ on ESP32 Arduino framework; PlatformIO builds and uploads firmware.
- **Tools:** Python setup, configuration, flash and diagnostic helpers; simulator for synthetic contract testing.

The server is authoritative for attendance. In RFID-only mode, a valid registered card scan may earn one credit for the active lecture if attendance is open and policy permits it. A duplicate scan does not create a second credit. RFID-only mode does not change occupancy.

In directional mode, the scan can establish a pending identity; later valid passage evidence determines whether to credit attendance and change occupancy. An exit can reduce occupancy without erasing the student's attendance credit.

SQLite persists student, lecture, attendance and event data. The attendance report exports student ID, name, method, credited status and check-in timestamp, with aggregate credited / non-credited counts.

## 9. Examiner questions to prepare

1. **Why use RFID and ultrasonic sensors together?** RFID identifies a card; the two sensors provide ordered movement evidence. Identity and physical movement are different facts.
2. **Why not connect HC-SR04 ECHO directly to ESP32?** A traditional HC-SR04 ECHO can be near 5 V, while the ESP32 GPIO domain is 3.3 V. A verified divider reduces the input voltage.
3. **Why two resistors in series above and below the tap?** The documented assembly uses available 1 kΩ and 1.8 kΩ parts to form two 2.8 kΩ strings; the midpoint is the divided output.
4. **What if one divider resistor is removed?** The series path opens or the divider ratio changes; the midpoint no longer provides the documented level.
5. **Why is the capacitor not in series?** In parallel it shares the supply voltage and can provide transient charge; in series it would interrupt or alter the DC supply path.
6. **How do you know capacitor polarity?** Read the stripe/minus marking on the can. The stripe side is negative and connects to GND.
7. **Why common ground between separate supplies?** The servo interprets D18 relative to its own ground; both devices need the same signal reference. Sharing GND does not mean joining the positive supply rails.
8. **Why use a USB-A breakout?** It makes VBUS (+5 V) and GND accessible; it does not regulate voltage.
9. **Does an RFID tap prove the student entered?** No. It proves the reader observed a compatible card. Directional evidence is a separate optional input.
10. **Does a command prove the light changed?** No. A command or servo position is not independent feedback from the lamp.
11. **What if an ultrasonic echo is missing?** The reading is unknown/invalid, not clear. A conservative state machine resets rather than guessing.
12. **What is the difference between simulated and physical tests?** Simulation validates software behavior with synthetic events; it does not establish wiring, RF, sensor or actuator operation.

## 10. Primary source paths

- `firmware/gate-node/src/main.cpp`
- `firmware/gate-node/src/rfid_reader.cpp`
- `firmware/gate-node/lib/gate/direction.h`
- `firmware/gate-node/include/direction_config.h`
- `firmware/gate-node/BENCH.md`
- `firmware/hall-node/src/main.cpp`
- `firmware/hall-node/src/servo_bench.h`
- `firmware/hall-node/LIGHT-SWITCH.md`
- `apps/server/src/attendance-engine.ts`
- `packages/db/src/attendance-report.ts`

Prepared from the team's supplied hardware study guides and the public Orfio submission source. Confirm physical wire placement against the actual assembly before making hardware changes.
