# Orfio — Smart Attendance & Lecture Hall Management

**UR112 — Introduction to Computers | Innovation University**

This is the public university submission. It contains the full application source, database migrations, ESP32 firmware for both devices, setup tools, tests, wiring guides and project documentation.

**[Download the complete source ZIP](https://github.com/Project-Orfio/Orfio-Submission/archive/refs/heads/main.zip)** · [Quick start](SETUP-QUICKSTART.md) · [Live hardware guide](docs/27-submission-demo.md) · [Technical showcase / viva reference](docs/SHOWCASE-VIVA-TECHNICAL-REFERENCE.md)

## 1. Project overview

Orfio records attendance using RFID, shows lecturer and student-door feedback, stores records in SQLite, and exports attendance reports. RFID-only attendance is the recommended demonstration mode. Optional directional sensors distinguish entry from exit; occupancy and credited attendance are separate. A second ESP32 supports calibrated mechanical lighting control. The application and firmware communicate over private Wi-Fi using MQTT. An educational visualizer illustrates course concepts.

| Component | Source |
| --- | --- |
| Web application (Next.js, React, TypeScript) | [apps/web](apps/web) |
| Local server (Fastify, MQTT) | [apps/server](apps/server) |
| Shared code and SQLite schema | [packages](packages) |
| Gate ESP32: RFID and ultrasonic sensors | [firmware/gate-node](firmware/gate-node) |
| Hall ESP32: servo and lighting control | [firmware/hall-node](firmware/hall-node) |
| Simulator, setup and deployment tools | [tools](tools) |
| Architecture, wiring and testing documentation | [docs](docs) |

## 2. Installation — Windows 11 and Linux

The software-only mode works without ESP32 boards, a broker, Wi-Fi credentials or a Gemini API key. Use it first to inspect the project.

### Prerequisites

- [Git](https://git-scm.com/downloads)
- [Node.js](https://nodejs.org/) **22.23.1** (the project requires Node 22, at least 22.23.1)
- pnpm **11.25.0**, installed with the command below
- Internet access for the initial dependency installation

For hardware deployment also install Python (the tested firmware toolchain uses CPython 3.13.14), PlatformIO Core 6.2.0, OpenSSL, Mosquitto 2.1.4 with password and ACL plugins, and the appropriate USB serial drivers. The physical deployment was exercised on Fedora 45; Windows instructions are provided but a complete Windows hardware run has not been qualified.

### Windows — PowerShell

Open PowerShell in your preferred project directory:

```powershell
git clone https://github.com/Project-Orfio/Orfio-Submission.git
cd Orfio-Submission
node --version
npm install --global pnpm@11.25.0
pnpm --version
pnpm install --frozen-lockfile
pnpm build
```

If PowerShell blocks npm/pnpm script shims, use `npm.cmd` and `pnpm.cmd` instead. Do not globally disable execution policy.

### Linux — Terminal

```bash
git clone https://github.com/Project-Orfio/Orfio-Submission.git
cd Orfio-Submission
node --version
npm install --global pnpm@11.25.0
pnpm --version
pnpm install --frozen-lockfile
pnpm build
```

Use a user-managed Node installation if global npm installation requires administrator privileges. If you downloaded the ZIP instead, extract it, open the extracted project directory (the one containing `package.json`), skip the clone command and run the remaining setup commands. Run `git init` once before configuring hardware from an extracted ZIP so the local configuration tools can check ignored paths.

## 3. Run without hardware — Windows and Linux

From the project root, open two terminals.

**Terminal 1 — server:**

First create a separate synthetic database (on either OS):

```sh
pnpm db:init data/local/orfio-demo.sqlite
pnpm db:seed data/local/orfio-demo.sqlite
```

Then start the server using the appropriate shell.

Windows PowerShell:

```powershell
$env:ORFIO_DASHBOARD_DB_PATH = Join-Path (Get-Location).Path 'data/local/orfio-demo.sqlite'
pnpm --filter @orfio/server start
```

Linux:

```bash
export ORFIO_DASHBOARD_DB_PATH="$PWD/data/local/orfio-demo.sqlite"
pnpm --filter @orfio/server start
```

**Terminal 2 — web app (both operating systems):**

```sh
pnpm --filter @orfio/web dev
```

Keep both terminals running. Open these pages:

| URL | Purpose |
| --- | --- |
| http://127.0.0.1:3000 | Project home |
| http://127.0.0.1:3000/dashboard | Local dashboard backed by the server |
| http://127.0.0.1:3000/dashboard/demo | Synthetic dashboard walkthrough (development mode) |
| http://127.0.0.1:3000/visualizer/demo | Simulated UR112 educational walkthrough (development mode) |
| http://127.0.0.1:3001/health | Server health check |

The synthetic demo routes deliberately use sample data, not real student attendance. The private lecturer and student-door live interfaces are enabled by the hardware setup below. Stop each service with Ctrl+C.

Optional simulator and validation commands (a separate terminal):

```sh
pnpm device:simulate gate
pnpm device:simulate hall
pnpm verify
```

The simulator emits test scenarios to the console; it does not prove physical hardware operation. `pnpm verify` performs lint, type checking, tests and build. Host-side firmware tests may additionally need a C++ compiler.

## 4. Hardware — assemble and configure

Use the [Gate wiring and bench guide](firmware/gate-node/BENCH.md) and [live deployment guide](docs/27-submission-demo.md) before attaching components.

1. Connect the Gate ESP32, RFID reader and, if directional mode is desired, two ultrasonic sensors according to the wiring guide. Keep ECHO voltage within ESP32 input limits using the documented resistor divider.
2. The optional Hall ESP32 uses the documented servo wiring, regulated external 5 V supply and common ground. Verify unobstructed travel, disconnect the mechanism while flashing, and keep the prototype isolated from mains wiring.
3. Put the computer and both ESP32s on the same private LAN that allows device-to-device traffic. Find the computer's LAN IPv4 with `ipconfig` (Windows) or `ip -4 addr` (Linux).
4. Install the firmware tools and create the local configuration as follows. The wizard saves Wi-Fi, broker and optional OTA settings into ignored device headers. Choose demo mode and enter the current broker computer's LAN IP. Do not commit credentials.

### Linux — configure and flash via USB

```bash
python3 -m venv .venv-pio
.venv-pio/bin/python -m pip install platformio==6.2.0
python3 tools/configure-wireless-bench.py
.venv-pio/bin/python tools/flash-orfio.py gate
.venv-pio/bin/python tools/flash-orfio.py gate --upload
.venv-pio/bin/python tools/flash-orfio.py hall
.venv-pio/bin/python tools/flash-orfio.py hall --upload
```

### Windows — configure and flash via USB (PowerShell)

```powershell
py -3 -m venv .venv-pio
.\.venv-pio\Scripts\python.exe -m pip install platformio==6.2.0
py -3 tools/configure-wireless-bench.py
.\.venv-pio\Scripts\python.exe tools/flash-orfio.py gate
.\.venv-pio\Scripts\python.exe tools/flash-orfio.py gate --upload
.\.venv-pio\Scripts\python.exe tools/flash-orfio.py hall
.\.venv-pio\Scripts\python.exe tools/flash-orfio.py hall --upload
```

The flash helper identifies the expected USB-UART VID/PID before uploading. Use the command without `--upload` to check detection. On Linux, ensure serial-device permissions; on Windows, check Device Manager and install the relevant CH340/CP210x driver if needed. See each firmware directory's `platformio.ini` for pinned dependencies. The boards use the `esp32dev` environment.

## 5. Run the full live prototype on Linux

### Existing configured Fedora demonstration laptop

From the existing configured, built project directory (do not replace its ignored local files with the public ZIP):

```bash
python3 tools/quick-start-demo.py
```

Options:

```bash
python3 tools/quick-start-demo.py --no-hall
python3 tools/quick-start-demo.py --no-welcome
python3 tools/quick-start-demo.py --rebind
```

These are alternatives, not commands to execute simultaneously. Stop the running launcher with Ctrl+C first. The launcher starts the services, keeps the persistent database at `data/local/orfio-live.sqlite`, and prints the actual URLs. Use `--rebind` only when the LAN IP changes and the boards are reachable through configured OTA. If OTA cannot discover/upload a board, update the broker address in its ignored configuration and use the USB flash command above. Keep the Hall linkage clear during resets.

This Fedora launcher expects Mosquitto at `~/.local/share/orfio-fedora/mosquitto-2.1.4/usr`, NetworkManager, iproute2, Python 3, Node and pnpm. Its OTA tool also expects the installed PlatformIO environment at `~/.local/share/orfio-fedora/platformio-6.2.0`. See the manual method below on a different installation.

### Fresh Linux installation / manual service startup

Install Mosquitto 2.1.4 including its password-file and ACL-file plugins, OpenSSL and the prerequisites above. Use the [Mosquitto project](https://mosquitto.org/download/) for installation. Complete section 4, run `pnpm build` and stop other listeners on ports 1883, 3000, 3001, 3443 and 8443.

Set the real LAN IPv4 and the actual Mosquitto installation prefix (the directory containing `bin/mosquitto`, `bin/mosquitto_passwd`, and `lib` or `lib64` with the plugins):

```bash
read -rp "Laptop LAN IPv4: " LAN_IP
read -rp "Mosquitto installation prefix: " MOSQ
python3 tools/prepare-live-demo.py --bind "$LAN_IP" --mosquitto-prefix "$MOSQ"
```

This prepares a new ignored `data/local/live-demo/` directory with broker settings, TLS material and a demo database. It does not overwrite an existing prepared directory. Preserve any existing live database; use the configured launcher for the established demonstration.

Start services in separate terminals from the project root:

```bash
# Terminal 1 — broker; set MOSQ to the same prefix
read -rp "Mosquitto installation prefix: " MOSQ
"$MOSQ/bin/mosquitto" -c data/local/live-demo/mosquitto.conf
```

```bash
# Terminal 2 — production web app
pnpm --filter @orfio/web start
```

```bash
# Terminal 3 — server and HTTPS interfaces
ORFIO_PRIVATE_DEMO_DIRECT=1 ORFIO_PRIVATE_DEMO_WELCOME=1 node --env-file=data/local/live-demo/server.env apps/server/dist/index.js
```

```bash
# Terminal 4 — optional Hall calibration proxy
python3 tools/hall-local-proxy.py
```

For a non-default Mosquitto prefix, add its plugin/library directory to the broker's `LD_LIBRARY_PATH` if required. This manual configuration is for one LAN; use the Fedora launcher for automatic persistent-database handling when moving networks.

## 6. Full hardware runtime on Windows

The native PowerShell software and USB flash procedures are in sections 2–4. For the complete live MQTT/HTTPS runtime, the supplied setup scripts target Linux. On Windows 11, use WSL2 with a reachable private LAN:

1. In an administrator PowerShell terminal, run `wsl --install -d Ubuntu` and restart if requested.
2. On Windows 11 22H2 or later with an updated WSL, enable mirrored networking if required by creating/editing `%UserProfile%\.wslconfig` with:

   ```ini
   [wsl2]
   networkingMode=mirrored
   ```

   Run `wsl --shutdown` and reopen Ubuntu. Verify the LAN can reach the WSL broker; configure Windows/Hyper-V firewall access only on the trusted private network.
3. Inside Ubuntu, follow the Linux installation and manual service startup in sections 2 and 5. Install the same Mosquitto version and plugins, OpenSSL, Node, pnpm and Python there. Clone into the Linux filesystem rather than sharing Windows-built `node_modules`.
4. Configure the boards with the actual broker-reachable IP. Flash them from Windows using section 4; securely copy only the matching ignored device configuration headers into the WSL checkout so the preparation tool uses the same credentials and IDs.
5. Open the printed lecturer and door URLs. Verify MQTT connectivity and TLS trust before demonstrating.

WSL networking, firewall and USB behavior depend on the host. This full Windows/WSL path is documented for portability but was not end-to-end qualified; the tested live deployment is Fedora. If hardware networking is unavailable, use section 3 to inspect the software and simulator on Windows.

## 7. Live demonstration and URLs

| Address | Function |
| --- | --- |
| https://127.0.0.1:3443/lecturer | Lecturer controls, enrollment, card lookup, attendance reports |
| https://<laptop-LAN-IP>:8443/door | Student door feedback on a LAN-connected device |
| http://127.0.0.1:3080/ | Optional Hall calibration |
| http://orfio-gate.local/ | Gate diagnostics when mDNS resolves |

The generated demo CA must be trusted by the viewing device for HTTPS. Use only the CA certificate generated by your own local setup. If device names fail to resolve, use their actual IP addresses.

Suggested examiner walkthrough:

1. Open an eligible lecture and open attendance. Select RFID-only mode.
2. Register a card and student, or use an existing enrolled card. Tap it and observe the result.
3. Use **Scan to identify** to look up a card without awarding attendance. Select the lecture and export the CSV.
4. If enabled, show the brief door welcome and optional local speech.
5. Demonstrate directional sensing or Hall servo only if physically qualified. Keep RFID-only mode as the fallback.

## 8. Troubleshooting and validation

- **Software build:** confirm Node and pnpm versions, then run `pnpm install --frozen-lockfile` and `pnpm build`.
- **No web page:** keep the server and web terminals running; check ports and `/health`.
- **No RFID events:** check board power, same-LAN connectivity, MQTT credentials and broker IP; use Gate diagnostics.
- **USB upload failure:** check the cable, drivers, device permissions and correct VID/PID; close other serial monitors.
- **Changed LAN IP:** follow section 5; do not delete the live database.
- **No Hall movement:** check power and saved calibration; verify actual movement before claiming success.

See [live troubleshooting and deployment](docs/27-submission-demo.md) for details. The submission includes source and lockfile, not `node_modules`, compiled binaries, local student records, private Wi-Fi settings or TLS keys. These are installed/generated locally. The project is a supervised educational prototype, not a production access-control system.

The audited software snapshot passed 232 tests together with lint, type checking and build on Fedora. Documentation changes do not change the application or firmware. Physical features must be evaluated separately.
