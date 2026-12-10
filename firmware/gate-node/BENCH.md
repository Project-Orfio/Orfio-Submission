# Gate bench qualification

Use one Gate board at a time. Power down and remove USB before adding or moving wires. Start without jumpers or peripherals, record the module and USB bridge markings, and compare USB enumeration before and after plugging in. Record the node, displayed GPIO labels and flash size in Issue #24. Keep the second ESP32 disconnected. A bridge VID/PID identifies the bridge family. ESP32 module and flash identification require separate evidence. Use a data-capable USB cable.

## First board on Fedora

The photographed first board has two 15-pin rows, a shield marked ESP-32, USB-C, and buttons labeled EN and BOOT. The bridge is marked CH340C. Fedora enumerated the bridge as `1a86:7523` (QinHeng CH340), with kernel driver `ch341` and node `/dev/ttyUSB0`. The by-id link was `/dev/serial/by-id/usb-1a86_USB_Serial-if00-port0`. Recheck enumeration after unplugging or moving the cable. The bridge family alone does not identify the ESP32 silicon, flash capacity, or header voltages. Keep the second ESP32 sealed until needed.

1. Set the bare board on a dry, nonconductive surface. Connect only its USB data cable directly to the laptop. Leave all header pins empty. Check that a new USB serial device appears in `lsusb` and `ls -l /dev/serial/by-id/`.
2. If Fedora lists the port but your user cannot open it, grant your own account temporary access to that exact node. For the observed first board the command is `sudo setfacl -m "u:$(id -un):rw" /dev/ttyUSB0`. Recheck the node first and grant access again after reconnecting if needed. This changes device permissions until unplug and does not install a driver or modify the board.
3. Use the pinned esptool `flash_id` command over the by-id port with no serial monitor open. It reports the ESP32 chip family and flash capacity. The automatic connection may reset the board into its ROM loader. It does not write flash. If the tool cannot connect, keep the board bare and diagnose download mode before considering a write.
4. Stop at bare USB if rail and signal levels cannot be established. The photographed `VIN` and `3V3` labels and the power LED are not voltage measurements.

## Firmware builds and monitor

Use the pinned toolchain in [README](README.md). The default build exercises the shipped configuration. For a configured production build, use an isolated copy and synthetic placeholder Wi-Fi and broker settings. Never flash that test configuration or commit credentials.

For the bare-board and RFID-only tests, copy the example header to ignored `include/local_config.h`. Set `ORFIO_GATE_BENCH 1` and `ORFIO_BENCH_SENSOR_MASK 0`. Bench mode disables MQTT and does not drive either ultrasonic trigger when the mask is zero. It emits bounded serial telemetry at 115200 baud about four times a second with no incoming command handler. It reports counters and measurements without UIDs, Wi-Fi settings, device IDs, or event payloads. For S1-only use mask 1, for S2-only use mask 2, and for direction trials use mask 3. Each firmware change requires an observed board and a supervised upload. Leave the serial tester disconnected during upload.

Use Python 3.12 or newer on Linux with the existing curses and termios standard-library modules.

```sh
python3 firmware/gate-node/test/bench.py --port /dev/serial/by-id/YOUR_GATE_NODE
python3 firmware/gate-node/test/bench.py --synthetic
```

The USB session opens only the chosen port for reading. Enter `connect` to open the port and `disconnect` to release it. “USB open” means the port is open. “USB LIVE” requires a recent diagnostic frame. USB CDC control lines can reset some boards when opening a serial port. The display starts a fresh observation when serial uptime or counters reset.

## Physical sequence

1. **Bare board.** Keep every GPIO unconnected. Confirm the isolated board and use only its exact port for identification and upload. Verify boot and USB telemetry. The absent RFID reader can produce probe failures in this phase.
2. **RFID only.** Confirm the pin map from the delivered silkscreen with power off. Connect the MFRC522 to measured 3.3 V and common ground. Confirm the reader initializes. Tap, hold, remove and re-tap each of the six demo cards separately. Expect one tap increment per presentation, held polls to climb without another tap, and a new tap after removal. Failed polls include recovery and probe retries, and are distinct from normal absence. Write only counts and observations in the report.
3. **One ultrasonic.** With all power removed, check which rails are split and which holes share continuity. Bridge only intended same-voltage sections. Establish a common ground and verify the board's 5 V rail under the intended load. Keep the ECHO divider output physically disconnected from the ESP32 while checking voltage. Verify the TRIG logic, fixed-background echo, distinct near/far readings and timeout behavior with one sensor enabled. Repeat for the second sensor. A missing echo does not indicate a clear zone.
4. **Both sensors.** Verify each divider independently and connect it to its provisional ECHO GPIO only after measurement. Enable both sensors. Observe individual readings and paired timing against the background. Start labeled trials only with both zones clear and the state machine idle. Use `start entry label`, `start exit label` or `start none label`, then `end` after the observation. Use labels without personal information. Check entry, exit, turnaround, simultaneous movement, incomplete crossing, and typical walking speeds. Record at least 50 independently labeled trials. Use `export /tmp/orfio-gate-trials.json` to export a new file. A reconnect, reset or stale telemetry invalidates an active trial.
5. **Confirm production behavior.** Rebuild and restore the intended production firmware after qualification, with a supervised upload and the bench option off. Compare bench passage counts against the manual record and verify production delivery separately on the isolated broker. Bench counts are local observations.

### Provisional divider correction

The Issue #24 proposal uses **1.8 kΩ from ECHO to the junction** and **1.8 kΩ + 1 kΩ in series from the junction to common GND**. With nominal components and 5.00 V input, the junction is about 3.04 V. The earlier 1 kΩ / 1.8 kΩ divider gives about 3.21 V at nominal conditions and less upper margin. Neither reading certifies the delivered hardware.

With power off, measure the actual resistances and verify continuity. For a checked supply and output, calculate `Vjunction = Vecho × Rlower / (Rupper + Rlower)`. Verify the board's actual GPIO domain supply and the divided ECHO pulse on the disconnected junction. Use the delivered part's input limits. The classic ESP32 data sheet gives a high threshold of 0.75 × VDD and an upper DC input bound of VDD + 0.3 V. Aim for margin above the threshold and keep the verified high peak at or below measured VDD. A multimeter can check DC rails, resistor values and a steady divider, but an averaged pulse reading does not establish its peak. Keep ECHO disconnected if the pulse and voltage margin cannot be established. Keep RFID on the separate 3.3 V rail and do not backfeed USB from a second 5 V supply. [Espressif electrical characteristics](https://documentation.espressif.com/esp32_datasheet_en.html)

The diagnostic wire format is local USB CSV. Its `ORFIO_BENCH,1` prefix distinguishes it from log lines. Validity describes the echo range, while zone indicates the classifier output. Skew is time between the two readings in the latest pair and gap is time between pair completions. Neither timestamp is wall clock time. USB telemetry does not change the F-01 MQTT wire format.
