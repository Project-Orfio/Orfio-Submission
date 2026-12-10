# Gate MQTT ingestion

Use an initialized, migrated Orfio SQLite database with synthetic records. The server uses the same `ORFIO_DASHBOARD_DB_PATH` for ingesting scans/passages and reading the existing loopback dashboard snapshot. Set `ORFIO_MQTT_URL`, `ORFIO_MQTT_USERNAME` and `ORFIO_MQTT_PASSWORD` together in the ignored root `.env`. Omit all three to leave MQTT off. The URL uses `mqtt://` with a loopback or RFC 1918 IPv4 address and an optional port. Keep credentials out of command-line URLs and leave packet-level debugging off. Server diagnostics use fixed messages without payloads or credentials.

From the repository root, use the existing database setup in [SQLite Schema](../../docs/04-database-schema.md), then run:

```sh
pnpm --filter @orfio/server... build
pnpm --filter @orfio/server start
```

The server and dashboard retain their existing loopback settings. Broker availability has no effect on the HTTP liveness route. The snapshot reports the last persisted room state, so a transport outage can leave the data incomplete. Boot events do not establish link health. Optional status observation is configured separately. Run only one Gate ingress server on this shared room database.

## Optional device link observation (F-23)

With Gate MQTT enabled, set `ORFIO_HEALTH_GATE_ID` to the exact configured Gate device ID in the ignored root .env. Optionally set `ORFIO_HEALTH_HALL_ID` to a distinct Hall ID. Omit both for existing behavior. Blank, invalid or duplicate IDs and health without MQTT are rejected at startup.

Grant the ingestion account read access to the configured exact `orfio/v1/gate/status` and (if configured) `orfio/v1/hall/status` topics. Grant each device account write access to its own status topic only; do not widen command permissions. A refused status grant does not stop attendance ingestion. Dashboard and lecturer snapshots show only role health at server check time, never raw IDs, physical readiness or sensor state. Firmware publishers and physical qualification remain pending; unknown is expected until a valid heartbeat arrives. Hall output remains disabled.

## Local broker

Deploy Eclipse Mosquitto **2.1.4** separately on the Orfio laptop and bind its MQTT listener to the specific Orfio LAN interface address. Use loopback for software-only trials. Keep the listener off public networks and port forwards. The current Gate transport uses plaintext MQTT 3.1.1, so restrict it to the isolated Orfio network. Use a dedicated broker with retention and persistence disabled, and set a small packet limit. Replace the example paths and listener address for your installation. See the [Mosquitto listener options](https://mosquitto.org/man/mosquitto-conf-5.html), [password plugin](https://mosquitto.org/documentation/plugins/password-file/), and [ACL plugin](https://mosquitto.org/documentation/plugins/acl-file/).

```text
persistence false
retain_available false
max_packet_size 8192

global_plugin /path/to/mosquitto_password_file.so
plugin_opt_password_file /path/to/private/orfio.passwd

global_plugin /path/to/mosquitto_acl_file.so
plugin_opt_acl_file /path/to/private/orfio.acl

listener 1883 127.0.0.1
protocol mqtt
accept_protocol_versions 4
listener_allow_anonymous false
max_qos 1
```

Create separate accounts with `mosquitto_passwd` using its interactive prompt. Use `-c` only when creating a fresh file. Keep the credential and ACL files outside the checkout. Example ACL entries for the two accounts follow.

```text
user orfio-gate
topic write orfio/v1/gate/events

user orfio-ingest
topic read orfio/v1/gate/events
```

## Delivery and recovery

- The server subscribes to the exact F-01 Gate events topic at QoS 1 using a clean session. It drops retained deliveries, other QoS levels, invalid UTF-8, and payloads above 4 KiB before gateway validation. The dedicated broker disables retention at the source because MQTT 3.1.1 may clear the retain flag when forwarding to an existing subscriber.
- The adapter bounds connection and subscription attempts to five seconds each, retries with jittered backoff capped at 30 seconds, and cancels retries and closes its clean session on shutdown. Each connection subscribes afresh. Hall publishing and acknowledgments remain outside this integration.
- A Gate publisher's PUBACK confirms receipt by the broker. The server processes deliveries in order and acknowledges valid scan and passage deliveries after F-04 commits or recognizes an existing event ID. Invalid or unsupported deliveries are consumed without persistence. On a database failure the subscriber closes the session without acknowledging the failed delivery. This provides no retry guarantee to the publisher. A repeat of a successfully persisted event ID cannot grant credit or change occupancy twice.
- A newly established subscription clears all stored pending Gate identities before accepting events. A validated boot event clears pending identity for that Gate only. Either boundary may hide a passage or a change of person, so the next entry needs a fresh scan for credit. A Gate-only link outage with no boot event and an uninterrupted server subscription is still invisible to this adapter. Entries and exits still update physical occupancy. This applies to MQTT ingress and preserves the standalone F-04 engine's restart behavior.
- Clean sessions avoid subscriber offline backlog. An event already on an active broker or socket path can still arrive late. F-01 provides device uptime without a trusted occurrence timestamp. The six-second identity window starts at server receipt, so a delayed first delivery can be treated as fresh. Lost passage events can cause occupancy drift until reconciled.
- Existing simulator scenarios still run without a broker. The automated integration tests use authenticated Aedes on an ephemeral loopback port with synthetic records. Mosquitto deployment and physical Gate testing are follow-up checks.

Run the focused tests after building the server's workspace dependencies with `pnpm typecheck`.

```sh
pnpm exec vitest run apps/server/src/gate-mqtt.test.ts
pnpm verify
```
