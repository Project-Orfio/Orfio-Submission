# Orfio

Repository for **Project Orfio** — Smart Student Attendance & Lecture Hall Management System for UR112 (Introduction to Computers).

- Organization: `Project-Orfio`
- Repository: `Project-Orfio/Orfio`
- Remote: `https://github.com/Project-Orfio/Orfio.git`

## Current team mode
Two active technical developers are working now. The workflow is intentionally designed to scale when the remaining project team members join for hardware, QA, testing, review, documentation, and implementation.

## System direction
Orfio is one modular system, not separate throwaway P0/P1 prototypes. Priority labels indicate reliability/risk and demo importance, but the architecture supports developing any approved subsystem when useful.

Core capabilities include:
- tap RFID identity;
- S1/S2 physical entry/exit detection;
- attendance vs occupancy separation;
- door tablet feedback/fallback;
- lecturer dashboard and policies;
- SQLite/audit/reporting;
- UR112 logic/number-system/IPO visualization;
- Gate and Hall ESP32 nodes over private Wi-Fi;
- non-invasive hall control;
- verified IR integrations when applicable;
- optional professor voice assistant through strict server tool calls.

## Golden architecture rule
Software develops against `tools/device-simulator` first. Simulator and real ESP32 firmware implement the same external contracts, so hardware arrival should not require rewriting the UI/domain/server.

## AI/Git workflow
Read `GEMINI.md`, `AGENTS.md`, and `docs/09-team-git-workflow.md` before repository work. GitHub Issues and Draft PRs are the shared coordination mechanism between both developers and their AI agents.

## Start here
1. `SETUP-QUICKSTART.md`
2. `docs/00-project-charter.md`
3. `docs/02-architecture.md`
4. `docs/13-feature-registry.md`
5. `docs/09-team-git-workflow.md`

## Software development

Use Node.js `22.23.1` and pnpm `11.25.0` from the workspace root.

```sh
pnpm install --frozen-lockfile
pnpm verify
```

`pnpm verify` runs `pnpm lint`, `pnpm typecheck`, `pnpm test`, and `pnpm build`.
Run `pnpm --filter @orfio/web dev` for the web scaffold at `http://127.0.0.1:3000`.
After building, run `pnpm --filter @orfio/server start` for the server and check
`GET http://127.0.0.1:3001/health`.

The server binds to `127.0.0.1:3001` by default. To change the address or port,
copy `.env.example` to `.env` at the workspace root and set `ORFIO_SERVER_HOST`
and `ORFIO_SERVER_PORT`. Values set in the shell take precedence.

## Network
Preferred demo/development network is a phone hotspot after peer-traffic preflight; old router + phone USB tether is the fallback. See `docs/18-network-and-personal-preferences.md`.

## Live demonstration

Use the [submission demo guide](docs/27-submission-demo.md) for Fedora and Windows
setup, private configuration, broker and HTTPS startup, and USB deployment.

## Submission demo

The live setup was exercised on Fedora 45. Use Node.js 22.23.1, pnpm 11.25.0,
Python 3, OpenSSL, Mosquitto 2.1.4 with its password and ACL plugins, PlatformIO
Core 6.2.0 with CPython 3.13.14, and a C++ compiler for the host tests. Fedora's
launcher also uses NetworkManager and iproute. Windows can run the Node/pnpm
checks and PlatformIO build commands, but this release did not verify Windows
deployment. The Fedora launcher is Linux-specific. Use the separate service
instructions and check USB, LAN routing and TLS trust if using Windows or WSL.

1. Run `pnpm install --frozen-lockfile` and `pnpm verify` from the repository root.
   From the source ZIP, run `git init` once in the extracted root so configuration
   tools can check that private paths are ignored.
2. On an already configured laptop, run `python3 tools/quick-start-demo.py`.
   It reuses the saved device settings and the same ignored
   `data/local/orfio-live.sqlite` on every LAN. The command prints the actual
   lecturer, door and board addresses. On a new setup, use the ignored
   per-device configuration workflow in the [demo guide](docs/27-submission-demo.md).
3. On a DHCP change, stop the running launcher. If the boards still use the
   previous literal broker address, connect both to the same private LAN and
   use `python3 tools/quick-start-demo.py --rebind` with the Hall linkage clear
   for reset. This detects the active saved network, updates its ignored
   address entries, and builds and uploads changed images using saved OTA
   credentials. If a board cannot resolve over mDNS or has OTA disabled,
   the command stops. Recover that board via the documented USB deployment.
   The new door IP needs a matching TLS certificate and browser trust.
4. Open the printed lecturer URL. Start an eligible lecture and open attendance.
   **RFID only** is the private demo default. Directional mode is optional and
   requires mounted, qualified ultrasonic sensors. **Scan to identify** uses
   the next authorized tap without crediting it. **Register a card** creates
   a student through the same protected capture flow.
5. The private door shows only the first name briefly after a recognized tap.
   **Enable sound** reads it aloud only if a local English voice is available.
   Start with `--no-welcome` to keep names off the door, and `--no-hall`
   to run without Hall controls. Hall movement requires saved, supervised
   calibration. A command response does not establish the light's state.

See the [wiring and bench guides](firmware/gate-node/BENCH.md) before connecting
Gate sensors. Keep ECHO within ESP32 input limits through the documented
divider. For Hall use the documented external regulated 5 V supply and common
ground for the MG90S, verify free travel, and keep the system isolated from
mains wiring. See [live troubleshooting and deployment](docs/27-submission-demo.md)
for port conflicts, TLS CA trust, DHCP fallback and VID/PID-checked USB upload.
Missing echoes with unmounted sensors do not establish a hardware failure.
