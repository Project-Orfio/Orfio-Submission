# Submission demo on a private LAN

Use a reviewed submission commit and dedicated demo cards. Keep Wi-Fi and broker credentials, configured firmware images, and the demo database private.

## Setup

1. Connect the laptop, boards and tablet to a trusted private network. Use `ip -4 addr` (Linux) or `ipconfig` (Windows) for the laptop IPv4. Keep that address stable. The broker and student door bind that address. Switching the laptop to a different configured subnet requires network-specific runtime files, but the quick launcher keeps the same persistent SQLite database.
2. Use Node.js 22.23.1 and pnpm 11.25.0. Run `pnpm install --frozen-lockfile` and `pnpm verify`.
3. Run `python3 tools/configure-wireless-bench.py` (Windows: `py -3 tools/configure-wireless-bench.py`). Choose demo mode for strict Gate MQTT and both devices' health. Enter separate device broker accounts and the laptop address for each LAN. The wizard writes ignored local headers. Bench mode works without MQTT. ArduinoOTA is opt-in and authenticated throughout each Wi-Fi connection. Enable it only on trusted private networks. It does not encrypt or sign uploads.
4. Create fresh local setup with `python3 tools/prepare-live-demo.py --bind <laptop-ip> --mosquitto-prefix <mosquitto-usr-prefix>`. Use Mosquitto 2.1.4 and OpenSSL. The prefix must contain the password tool under bin and both plugins under lib64 or lib. On Windows, use the same setup in WSL with validated LAN routing, or configure a native listener, publisher roles and ACLs using the [broker guide](../apps/server/README.md). Use `--name <new-name>` for a separate run. The script asks for a dedicated demo card UID privately. The lecture defaults to five minutes ago through 24 hours ahead. Set explicit ISO 8601 offsets with `--start` and `--end` when needed.
5. Check the public CA fingerprint locally using `openssl x509 -in data/local/live-demo/ca.pem -noout -fingerprint -sha256`. Import only that public CA on the demo laptop and student tablet. Keep the firewall enabled and allow only TCP 1883 and 8443 from the intended private subnet. Remove demo CA trust afterward.

## Start and pair

From the repository root, start three separate terminals. For the restored Fedora toolchain:

~~~bash
MOSQ="$HOME/.local/share/orfio-fedora/mosquitto-2.1.4/usr"
LD_LIBRARY_PATH="$MOSQ/lib64" "$MOSQ/bin/mosquitto" -c data/local/live-demo/mosquitto.conf
~~~

~~~bash
pnpm --filter @orfio/web start
~~~

~~~bash
node --env-file=data/local/live-demo/server.env apps/server/dist/index.js
~~~

Open the two HTTPS URLs printed by the server. Use `node apps/server/scripts/lecturer-admin.mjs "$PWD/data/local/live-demo/lecturer" pair` and `node --env-file=data/local/live-demo/server.env apps/server/scripts/door-admin.mjs pair`. Enter each code directly in its browser. Start the scheduled lecture and open attendance from the paired lecturer controls.

## Identify and deploy firmware

Use PlatformIO Core 6.2.0 with CPython 3.13.14. On Fedora, the restored executable is `$HOME/.local/share/orfio-fedora/platformio-6.2.0/bin/pio`. Export `PLATFORMIO_CORE_DIR=$HOME/.local/share/orfio-fedora/pio-core`. On Windows, use the matching environment's pio.exe and python.exe.

Compile with `pio run -d firmware/gate-node -e esp32dev` and `pio run -d firmware/hall-node -e esp32dev`. With the PlatformIO environment's Python, run `python tools/flash-orfio.py gate` or `python tools/flash-orfio.py hall` to verify the USB match. It refuses ambiguous VID/PID results. Add `--upload` only when the selected board is safe to reset. Keep servo linkage clear during the initial Hall flash and calibration.

Open `http://orfio-gate.local` for live distances and raw pair decisions and `http://orfio-hall.local` for Hall calibration. If mDNS is unavailable, check the router DHCP list or the serial DHCP address at 115200 after identifying the board. Hall dashboard user is `orfio`. Its password is the one entered in the wizard.

Hall MQTT publishes device health while the calibration dashboard is active. The application actuator stays unavailable pending the physical readiness and independent light-state feedback gates. The private Hall dashboard issues bounded movement to saved positions after calibration. The operator verifies actual light state at the switch.

## Demonstrate

Check a known demo-card entry, unidentified entry, and no-card exit. Compare the physical tally, occupancy and credited attendance and check the paired student door. Use raw Gate pair traces to diagnose misses before changing thresholds or timing. Check lecturer controls, CSV and a local assistant query. Qualify Hall movement only with the owner present and the calibrated mechanism ready. End the lecture and stop the server, web and broker after the demonstration.

## Fedora private prototype

Run `python3 tools/quick-start-demo.py` from the built checkout. This reuses
one persistent `data/local/orfio-live.sqlite` database and ignored firmware configuration.
On first upgraded startup, the previous per-LAN database is imported using SQLite backup;
if multiple previous databases exist, choose the authoritative file once with
`ORFIO_IMPORT_DEMO_DB`. Old database files remain untouched. The per-LAN directories
hold broker/TLS settings; switching networks does not reset enrollment or attendance. It enables
`ORFIO_PRIVATE_DEMO_DIRECT=1` for automatic same-origin session bootstrap.
Lecturer remains loopback-only. Student door remains on the dedicated private
HTTPS listener and serves no lecturer routes. This opt-in mode grants those on
the private demo LAN access to the anonymous door feedback without a code.

Use the exact displayed HTTPS addresses. Lobby links can navigate to the page,
while wrong hosts and cross-origin API requests are refused. Import only the
public demo CA on the viewing device. The laptop's Hall calibration URL is
`http://127.0.0.1:3080/`. It uses the saved Hall credential server-side and
exposes calibration controls only on loopback. Use this with a supervised rig.
The ESP32's own dashboard retains authentication.

For an actual firmware change, run `python3 tools/quick-ota.py gate` or
`python3 tools/quick-ota.py hall`. If needed pass a confirmed DHCP address with
`--ip`. It uses the existing ignored OTA key. For future card enrollment run
`node --env-file=data/local/<live-demo>/server.env tools/enroll-demo-cards.mjs`
directly in a terminal, leaving stdin available for prompts.

The private lecturer page includes **RFID attendance** and **Register a card**.
RFID-only mode is saved with the shared database. An eligible tap may earn one
credit for the active, open lecture. The door labels this as RFID-only and CSV
uses `rfid_only`. Occupancy is paused until directional mode is selected again.
Registration reserves the next validated Gate scan for up to 60 seconds. It
does not credit attendance or overwrite an existing card or university ID.

Hall controls in the private lecturer page use saved calibration via the local
Hall bridge. The server requires distinct valid ON/OFF positions and an idle
Hall device, then sends one bounded movement request. A command is reported as
requested, with physical light state unverified. No automatic retries.

Hall calibration supports commands from 1000 to 2000 µs in 50 µs steps in the
browser. Begin at 1500 µs with the linkage clear and move outward only as
needed. Endpoints depend on the actual servo and mount. Stop at binding,
buzzing, hard stops or unexpected motion. Each command emits a single bounded
1.2-second train, then the output returns low. Save distinct ON and OFF
positions and verify the actual switch before using lecturer controls.
