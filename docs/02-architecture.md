# 02 — Architecture

## Network modes

### Preferred: phone hotspot (LAN + internet together)
```text
                     AMMAR/OMAR PHONE HOTSPOT
                       Wi-Fi + mobile data
                              |
            +-----------------+------------------+
            |                 |                  |
       Server Laptop      ESP32 Gate         ESP32 Hall
            |                 |                  |
            +-----------------+------------------+
                              |
                        Door/Lecturer Tablets
```

This is the simplest default: every Orfio device joins the same phone hotspot SSID. The hotspot provides the local Wi-Fi network and, while mobile data is available, internet for Gemini/cloud services. **Core P0 still works if mobile data is unavailable**, provided the hotspot remains active and allows connected clients to communicate with each other.

Because phone/OEM hotspot behavior varies, run the network preflight in `docs/18-network-and-personal-preferences.md` once on each demo phone. Do not assume peer-to-peer client traffic until tested.

### Fallback: old router as local LAN + phone USB tether for laptop internet
If the phone hotspot isolates clients or is unstable:
```text
                    OLD ROUTER (no internet required)
                              | Wi-Fi
              +---------------+---------------+
              |               |               |
         Server Laptop    ESP32 Gate      ESP32 Hall/Tablets
              |
              | USB tether
              v
             Phone -> mobile internet for laptop/cloud AI
```

No LAN cable from an upstream home router is required. The laptop can use Wi-Fi for the Orfio router's local subnet while using phone USB tethering as its internet path. This is a fallback, not the default.

## Logical topology
```text
apps/web -> HTTP/realtime -> apps/server -> packages/db -> SQLite
                              |      |
                         packages/core
                              |
                      packages/contracts
                              |
                       DeviceGateway
                        /          \
              SimulatorGateway   MqttGateway
                    |               |
          tools/device-simulator  ESP32s
```

## Device gateway and simulator

The server's `DeviceGateway` subscribes to a `DeviceTransport` for inbound `(topic, JSON text)` messages and publishes Hall commands through the same interface. A transport supplies an unsubscribe function and receives an `AbortSignal` for each publish attempt. The Gate-only [MQTT adapter](../apps/server/README.md) uses the same boundary and sends validated observations to the attendance engine. Hall commands remain available through the simulator. The in-process simulator implements this interface for local scenarios without a broker, network configuration, or a separate HTTP API.

The gateway validates each inbound message with its F-01 topic schema. It accepts Gate and Hall events and Hall acknowledgments. The reserved topics remain unsupported during F-03. The event consumer receives `{ event, receivedAt }`, with server receipt time separate from the device's `uptimeMs`.

Device message IDs are claimed before dispatch to suppress concurrent redelivery. A successful dispatch retains the ID for the gateway instance's lifetime. A rejected consumer call releases the ID for a later delivery. Consumers should handle their own atomicity, and durable deduplication across restarts belongs in the persistence layer. Closing a gateway unsubscribes and cancels pending command waits.

The gateway gives each Hall command a unique `commandId` and waits for an acknowledgment matching `(deviceId, commandId)`. By default it makes at most two attempts, each with a 1-second deadline covering publish and acknowledgment. A publish error or deadline expiry can trigger an identical retransmission. A `succeeded` or `failed` acknowledgment ends the command, and a late acknowledgment can still complete it while an attempt remains active. Timeout leaves the device's actual state unknown, because canceling the publish wait cannot retract a delivered command. The simulator caches the responses by command ID and replays them on retry without executing the command again.

Run either deterministic scenario from the workspace root after installing dependencies.

```sh
pnpm device:simulate gate
pnpm device:simulate hall
```

The Gate scenario emits boot, sensor health, a synthetic RFID scan, entry, and exit. It replays the entry to exercise deduplication. The Hall scenario emits a boot and runs one successful command and one command for an unknown actuator. Integration tests also inject malformed messages, simulate dropped acknowledgments and offline devices, and use fake timers to verify retries and timeouts.

## Physical nodes
- **Gate ESP32**: MFRC522 + HC-SR04 S1/S2.
- **Hall ESP32**: MG90S and later only verified IR/other actuators.
- **Server laptop**: broker/gateway, API, DB, realtime, optional cloud AI.
- **Tablets**: `/door` and `/dashboard`/professor surfaces.

## Lecturer dashboard local demo (F-06)

Run the F-06 dashboard in a browser on the computer that runs Fastify and Next.js. The checked-in `@orfio/web` development and production commands bind Next.js to `127.0.0.1`. Keep that binding. Do not forward the dashboard through a reverse proxy, tunnel, public listener, or port forward. For the demo, use only synthetic records in a separate, initialized database. A same-origin adapter and local network boundaries provide no lecturer authentication. LAN tablet access and identifiable attendance require an authenticated deployment design.

1. Initialize a synthetic database using the commands in [SQLite Schema](04-database-schema.md). Set `ORFIO_DASHBOARD_DB_PATH` in root `.env` to its absolute path or to `../../data/local/orfio-demo.sqlite` (relative to `apps/server` when using `pnpm start`). Omitting the setting leaves snapshot data unavailable.
2. Build the workspace, then run `pnpm --filter @orfio/server start` and `pnpm --filter @orfio/web dev` in separate terminals. Open `http://127.0.0.1:3000/dashboard`. For the built web app, use `pnpm --filter @orfio/web start`. If Fastify changes ports, configure `ORFIO_DASHBOARD_SERVER_ORIGIN` in `apps/web/.env.local` with the matching HTTP loopback origin. The default is `http://127.0.0.1:3001`.
3. Use **Preview demo data** in development to see a synthetic active lecture and named attendance table. `/dashboard/demo` returns 404 in production. The regular dashboard uses only the configured Fastify snapshot and keeps the last successful snapshot in memory, visibly marked stale if the server becomes unavailable.

Fastify checks the actual loopback socket peer and local `Host` on the snapshot route. Next checks the local `Host` and browser fetch metadata, restricts its upstream to loopback, and refuses redirects. Use the standard loopback startup commands for both applications. The dashboard polls every five seconds while visible and refreshes on return. Fastify reads the lecture, credited attendance, physical occupancy, and recent passages in one read-only SQLite transaction. Missing device telemetry is shown as unavailable. Both policy states are display-only.

## UR112 visualizer (F-07)

Open `http://127.0.0.1:3000/visualizer` on the same computer as Fastify and Next.js. It shares the dashboard's validated snapshot and polling, so the same startup steps and loopback restrictions apply. The top-down schematic shows the approximate three-section layout, the top-left entrance, and the direction of the latest persisted passage. Its seating is illustrative. The two totals come directly from the snapshot, and lecture-specific values are unavailable when there is no single active lecture.

In development, choose **Open simulated walkthrough** to teach the gate flow with fixed synthetic data. **Next step** advances from RFID recognition through credited, unidentified and blocked entries to an exit. **Reset** restores the starting state. Each event has an interactive Input → Process → Memory → Output trace, a simplified F-04 circuit, and a corresponding truth-table row. Optional number-system examples use the simulated physical count. The regular visualizer keeps its server snapshot source when the server becomes unavailable, and the demo route returns 404 in production.

## Authority
Server: students, lecture state, policies, attendance, persisted occupancy/events, reports, audit.
Gate: RFID/sensor observations, passage direction, health.
Hall: actuator execution/ack.

## Address/discovery strategy
Do not hard-code a guessed hotspot subnet such as `192.168.43.x`. Hotspot DHCP ranges vary.
- During software-only development, use `localhost`.
- For hardware integration, the server exposes/logs its active LAN address at startup.
- Device configuration stores a configurable broker/server host.
- mDNS such as `orfio.local` may be added as a convenience only after testing; it is not the sole discovery mechanism because hotspot multicast behavior can vary.

## Local-first
Core remains functional without cloud internet as long as the active Orfio access point (phone hotspot or old router), laptop, ESP nodes, and tablets can communicate locally. Cloud AI can disappear without breaking manual controls.

## Safety
No direct 220V university wiring. Only non-invasive verified controls.
