# 03 — Shared Contracts
`@orfio/contracts` exports the v1 Zod validators, inferred TypeScript types, and MQTT topic constants for software consumers. Use the JSON shapes below when implementing ESP32 firmware and the simulator.

## HTTP bootstrap health check

`GET /health` returns HTTP 200 and `{"status":"ok"}` when the server can answer requests.

## Lecturer dashboard snapshot (F-06)

`GET /dashboard/snapshot` returns a `dashboardSnapshotSchema` response. It is read-only, uncached, and limited to a same-machine demo. The browser calls the same-origin Next.js adapter, which validates the Fastify response against the same strict Zod schema.

| Field | Meaning |
| --- | --- |
| `asOf` | Server wall-clock timestamp in UTC ISO format with milliseconds. |
| `lecture` | `state: active` includes `courseCode`, `title`, `startsAt`, `endsAt`, `capacity`, `entryPolicy`, `attendancePolicy`, and `creditedCount`. `state: none` includes `next`, which is null or a schedule containing only `courseCode`, `title`, `startsAt`, and `endsAt`. `state: ambiguous` indicates multiple eligible active lectures and has no further fields. |
| `occupancy` | Persisted physical room count across lectures, including when no lecture can be selected. |
| `recentPassages` | Up to six passages in reverse persistence order. Each contains only `direction` (`entry` or `exit`) and server `receivedAt`. |
| `deviceTelemetry` | `unavailable` when observation is disabled; otherwise `{gate, hall}` with each role `unknown`, `online`, `stale` or `offline` as defined below. No IDs or actuator state. |

An active lecture has persisted status `active` and satisfies `startsAt <= asOf < endsAt`, the same eligibility rule the attendance engine uses. The count includes only `credited = 1` records for that lecture. The snapshot carries no student names or IDs, RFID UIDs, device IDs, event IDs, or raw diagnostics.

Fastify returns `403` outside its loopback boundary and `503` when the database setting is missing or the database cannot supply a valid snapshot. The Next.js adapter rejects non-local hosts and cross-origin browser requests, returns `504` when Fastify is unreachable, and uses `502` for invalid upstream responses. A misconfigured adapter origin returns `500`. HTTP `Cache-Control` is `no-store`.


## Private lecturer HTTPS interface (F-06/F-12, #45)

Approved software-only interface, separate from the student door listener and existing aggregate dashboard. The isolated demonstration listener binds only 127.0.0.1, uses a supplied trusted TLS certificate, and injects a synthetic backend. It is not registered in normal server startup.

The local operator issues one 128-bit single-use code (2 minutes) through its own Unix socket in an owner-only 0700 directory, mode 0600. One active lecturer session, hashed 256-bit opaque token, 30-minute inactivity and four-hour absolute expiry. Cookie: __Secure-orfio-lecturer; Secure; HttpOnly; SameSite=Strict; Path=/lecturer; no Domain. Logout, local revocation and restart invalidate authority; browser login does not arm hardware.

Exact Host, Origin and same-origin fetch boundary; no forwarded headers, no CORS, no student role tokens, no cookies forwarded to the loopback web proxy. Protected responses no-store. Only the public lecturer page and explicitly allowed static assets are proxied. POST bodies use application/json and strict schemas. The limit is 256 bytes except for the lecture mutation. Pairing is limited to five attempts per minute on the loopback listener.

| Method and path | Request | Success / other result |
| --- | --- | --- |
| POST /lecturer/pair | {code:string} | 204 + cookie; 400 malformed, 401 invalid/expired, 409 occupied, 429 rate limit |
| GET /lecturer/session | no parameters | 204 active, 401 otherwise |
| POST /lecturer/logout | {} | 204 + clear cookie |
| GET /lecturer/lectures | from and to canonical UTC ISO milliseconds | 200 {lectures:[{id,courseCode,title,startsAt,endsAt,status}]}; 400 invalid, 422 >31 days or >100 records; start inclusive/end exclusive; sorted startsAt DESC/id ASC |
| GET /lecturer/room | optional single `lectureId` query parameter | 200 private room projection, 400 invalid query, 404 missing selection, 503 unavailable |
| POST /lecturer/lecture | `{lectureId,expectedRevision,action}`, plus `value` only for policy actions | 200 committed room projection, 400 invalid request, 404 missing lecture, 409 conflict, 503 unavailable |
| GET /lecturer/attendance.csv | lectureId | 200 UTF-8 CSV attachment, 404 missing, 422 export limit, 503 unavailable |
| POST /lecturer/hall/light | {state:'on' or 'off'} | 200 {status:'succeeded' or 'failed' or 'unknown', commandId?, reason?}; 409 busy/reconciliation_required, 503 unavailable |

Protected routes return 401 for invalid sessions, 403 for forbidden origin/host. Unknown query parameters and duplicate selectors are rejected. Lecture metadata only in list; CSV limit 2 MiB and 512-byte lecture ID selector. Command results are historical, not observed state; no automatic retry or caller-selected actuator/topic. Session cancellation stops the HTTP wait. The command slot stays occupied until underlying work settles. Normal lecturer startup leaves the Hall service unattached and returns unavailable for light requests. The labeled demo uses an in-process simulator. Additive lecturer HTTP schemas in packages/contracts/src/lecturer.ts; MQTT v1 is unchanged. See docs/22-lecturer-interface.md for normal startup, the synthetic demo, and deployment gates.

The room projection is `{snapshot,activeLectureId,selected}`. `snapshot` uses the existing dashboard schema. `activeLectureId` is null unless exactly one lecture is currently eligible. `selected` is null when no selection is requested. Otherwise it contains the same metadata as the lecture list, plus `entryPolicy`, `attendancePolicy`, and nonnegative safe integer `revision`. This projection stays on the lecturer origin. Lecture IDs are nonblank, NUL-free and at most 512 UTF-8 bytes.

The lecture mutation accepts strict JSON up to 4096 bytes. Actions are `start`, `end`, `entry` with `allowed|blocked`, and `attendance` with `open|closed`. `expectedRevision` is the revision of the selected lecture as read by the client. Rejection with 409 returns `{reason}` and one of `stale`, `invalid_transition`, `outside_interval`, or `active_conflict`. Refresh the selection on conflict. Successful mutations return the room projection for the same selection. An already-set policy with a matching revision succeeds without adding an audit row. The standalone synthetic Hall demo has no management database and returns 503 on these routes.

## MQTT v1 namespace

| Topic | v1 contract |
| --- | --- |
| `orfio/v1/gate/events` | Gate to server, `gateEventSchema` |
| `orfio/v1/gate/status` | Additive device link status, `deviceStatusSchema` (F-23) |
| `orfio/v1/gate/commands` | Reserved for Gate commands |
| `orfio/v1/gate/acks` | Reserved for Gate acknowledgments |
| `orfio/v1/hall/events` | Hall to server, `hallEventSchema` |
| `orfio/v1/hall/status` | Additive device link status, `deviceStatusSchema` (F-23) |
| `orfio/v1/hall/commands` | Server to Hall, `hallCommandSchema` |
| `orfio/v1/hall/acks` | Hall to server, `hallAcknowledgmentSchema` |

Use the topic-specific schema when validating a message received on MQTT. `deviceEventSchema` accepts the Gate and Hall event variants for code that handles both. `MQTT_TOPICS_V1` includes reserved topic names so future work can retain the namespace.

## Device connection status (F-23)

The separate status topics carry either a strict heartbeat or a connection-scoped Last Will:

```json
{"schemaVersion":1,"deviceId":"gate-01","connectionId":"a1b2c3d4e5f60718","kind":"heartbeat","sequence":1,"uptimeMs":5000}
{"schemaVersion":1,"deviceId":"gate-01","connectionId":"a1b2c3d4e5f60718","kind":"offline"}
```

The producer must generate a fresh random 64-bit lowercase hexadecimal connection ID before each MQTT CONNECT and configure its nonretained QoS 1 Will on its own status topic. Publish nonretained QoS 1 heartbeat immediately after successful connection and every five seconds, incrementing sequence (1..2^32-1) per connection; never reuse a sequence or replay offline backlog. Rotate the connection before sequence overflow. Uptime is a wrapping uint32 diagnostic, not trusted time. The Will cannot include a current uptime. A graceful disconnect may publish the same offline frame first.

The server accepts only configured device IDs on their role's exact status topic under authenticated role-specific broker ACLs. Frames are limited to 512 UTF-8 bytes. A newly granted clean subscription begins unknown; a valid increasing heartbeat means online (recently observed), 15 seconds without a new sequence means stale, and a matching current-connection Will means offline. Loss of broker observation means unknown, not confirmed physical disconnection. A bounded retired-connection set prevents old known sessions from resurrecting; saturation fails closed until a fresh subscription. No retained status or offline queue. MQTT v1 cannot prove first-delivery age or fence an entirely unseen old session. Status never positively authorizes attendance. When configured, an accepted first or changed Gate heartbeat or matching current Gate Will is negative continuity evidence: the server clears only that device's unconsumed identity before processing further packets and invalidates its pending door feedback. Duplicate/retired/invalid frames, unrelated Wills, same-session heartbeats, Hall frames and mere freshness expiry do not clear identity. No prior committed attendance or physical occupancy changes. Failure to persist the boundary closes the ingestion epoch and requires durable subscription-start invalidation before resuming. Neither heartbeat nor Will proves sensor function, attendance, physical presence, light state or actuator readiness.

This PR introduces the validator and opt-in observer on the existing Gate ingestion connection. Each configured role requires its own exact QoS 1 status subscription grant. A refused or delayed grant leaves only that role unknown and does not stop other granted status observations or attendance ingestion. Pre-grant frames are ignored; loss of the shared connection invalidates all grants. Optional startup observation and aggregate dashboard/private lecturer room projection use the same monitor, with no new HTTP routes. The existing strict dashboard snapshot accepts the original `unavailable` literal or the role-only object above. Observation is diagnostic; firmware publishers, door projection and physical broker qualification remain subsequent work under #50.

## Device event and acknowledgment envelope

```json
{"schemaVersion":1,"id":"gate-01:boot-7:1","deviceId":"gate-01","type":"rfid.scanned","uptimeMs":123456,"payload":{"uid":"0001020304A5B6"}}
```

All fields are required. Validators reject unknown fields at both levels, unknown message types, unsupported versions, and values with the wrong JSON type. `schemaVersion` is the number `1`. IDs are case-sensitive strings that start with an ASCII alphanumeric character and may then contain ASCII letters, digits, `.`, `_`, `:`, and `-`. `deviceId` identifies the source of device messages and the destination of commands. Device producers assign a unique `id` to each event or acknowledgment across devices and reboots. Retransmissions of the same message keep its `id`.

`uptimeMs` is a nonnegative safe integer measuring milliseconds since device boot. Device counters can reset or wrap. The server supplies trusted wall-clock `receivedAt` after validation and stores it separately from the device message. The v1 device wire schemas reject a supplied `receivedAt`.

## Gate events

| `type` | Required `payload` fields |
| --- | --- |
| `rfid.scanned` | `uid` is the 4-, 7-, or 10-byte UID encoded as 8, 14, or 20 uppercase hex characters with no separators. Preserve byte order and leading zeroes. [NXP UID reference](https://www.nxp.com/docs/en/application-note/AN10927.pdf) |
| `passage.detected` | `direction` is `entry` for S1→S2 or `exit` for S2→S1. The event represents physical passage independently of identification. |
| `sensor.health` | `sensor` is `S1`, `S2`, or `RFID`. `status` is `ok` or `fault`. |
| `device.boot` | `firmwareVersion` is a nonempty string without whitespace. The simulator uses its build version in the same field. |

## Hall events

| `type` | Required `payload` fields |
| --- | --- |
| `actuator.state` | `actuatorId` follows the ID format above. `state` is the device-reported `on` or `off` state. |
| `device.boot` | `firmwareVersion` uses the same format as the Gate boot event. |

## Hall command and acknowledgment

The v1 `light.set` command requests a target state of `on` or `off` for one `actuatorId`. Its required fields are `schemaVersion`, `commandId`, `deviceId`, `type`, and `payload`. The server generates a unique `commandId` for each logical command and reuses it when retrying the same command.

```json
{"schemaVersion":1,"commandId":"cmd-42","deviceId":"hall-01","type":"light.set","payload":{"actuatorId":"light-01","state":"on"}}
```

The Hall device sends a `command.ack` using the device envelope. It assigns the acknowledgment its own `id` and copies the command's `commandId` into `payload.commandId`. The server correlates acknowledgments using both `deviceId` and `commandId`. `payload.status` is `succeeded` or `failed`. Timeouts are determined by the server. `actuator.state` carries the reported state separately from the command result. IR commands are reserved for a future verified feature.

```json
{"schemaVersion":1,"id":"hall-01:boot-3:17","deviceId":"hall-01","type":"command.ack","uptimeMs":4291,"payload":{"commandId":"cmd-42","status":"succeeded"}}
```

## Shared states

`entryPolicy` is `allowed` or `blocked`. `attendancePolicy` is `open` or `closed`.

The server derives `DoorOutcome` as an object with one required field, `status`. `DoorStatus` is `ready`, `identity_pending`, `accepted`, `allowed_no_credit`, `entry_blocked`, `room_full`, `unknown_card`, `scan_expired`, `unidentified_entry`, `device_offline`, or `system_error`. The UI maps these values to presentation.

### Optional Gate link status on the paired door stream

When device observation is configured, existing v1 snapshot, feedback and heartbeat frames include an optional `gateLink` enum (`unknown`, `online`, `stale`, `offline`). When disabled, frames retain their original shape. Only Gate link status is projected, never device IDs, Hall information or physical readiness. The tablet clears the observation on stream loss; a degraded Gate status suppresses idle tap guidance, but does not replace committed feedback. An observed Gate connection boundary invalidates that Gate's pending scan feedback. Heartbeats refresh the observation every 10 seconds; status is a sampled diagnostic, not a passage or credit decision. Deploy the updated listener and web client together.

### Firmware status publishers

Gate and Hall share a bounded portable encoder. Each MQTT CONNECT attempt generates a fresh eight-byte random connection ID after Wi-Fi radio startup; its non-retained QoS1 Will contains only the connection identity. Heartbeats use increasing sequence numbers and low 32 bits of monotonic uptime; no offline queue or replay. Gate publishes its first heartbeat before admitting observations on a new connection when status is enabled; Hall's first heartbeat is due immediately after setup. Subsequent heartbeats are due five seconds after the last attempt. Boot, fresh Gate observations and Hall terminal ACKs take priority over recurring diagnostic traffic; under sustained traffic a delayed diagnostic may become stale rather than interfere with primary work. Enable `ORFIO_ENABLE_STATUS 1` in ignored firmware local configuration only after exact role status publication/Will ACLs are provisioned. Default disabled preserves existing bench configuration. A failed attempted heartbeat closes the MQTT connection and creates a new ID on reconnect. Status does not establish sensor or actuator function. No changes to hardware pins, commands or actuator activation; #26 remains independent and needs reconciliation after qualification.

**Reconnect limitation:** the opt-in status fence is conservative on observed boundaries only. MQTT 3.1.1 ordering across separate topics and first delivery age are not guaranteed; a denied/missing/delayed status observation cannot prove continuity, and the status-disabled path is unchanged. The strict publisher-session binding below addresses this separate credit-correctness issue; the #26 directional firmware reconciliation is still required. Do not claim that the optional monitor eliminates every cross-reconnect race.

### Gate publisher-session binding (strict operational mode)

Additive v1 Gate-only event `gate.session.started` on the existing events topic: payload exactly `{connectionId: <16 lowercase hex>}`, event ID exactly `deviceId + ":session-" + connectionId`. Gate RFID scan and physical passage envelopes optionally carry the same top-level `connectionId`. Other event types retain their original shape. All use QoS1, nonretained, clean publisher sessions. Generate a new random ID per CONNECT; publish boot if needed, then session marker and wait for its broker PUBACK before admitting fresh scans/passages; discard queued observations on disconnect. No claim that publisher PUBACK proves subscriber persistence or delivery age.

Set server `ORFIO_GATE_SESSION_ID` to the configured Gate device ID (1–32 safe ASCII characters) and firmware `ORFIO_ENABLE_GATE_SESSION 1`. Strict mode requires the configured device and currently accepted connection for identity, independent of status topics. A newly accepted marker clears pending identity transactionally and records a durable canonical ID in existing audit_log (no schema migration). Previously observed marker IDs cannot reopen retired sessions, including after restart. The server tracks only one active connection in memory; reset on subscriber reconnect or new boot. When a subscriber misses the marker or restarts, strict RFID credit stays unavailable until a fresh publisher CONNECT/marker; ordinary physical passages still count, and manual controls remain. No replay of old scans/markers; rejected scans are durably recorded as ignored and do not create identity. Unbound entries still count without RFID credit, clear pending identity for their device, and retain existing policy evaluation and deduplication. Legacy mode (unset) is for simulator/bench only: untagged events preserve previous behavior, tagged events never downgrade into unbound RFID credit. Do not deploy legacy mode as reconnect-safe. Trust authenticated exclusive Gate publisher ACLs, not arbitrary device-supplied IDs. This does not prove age of previously unseen messages or protect against a compromised authorized publisher.

The RFID-only firmware producer is implemented here; directional producer #26 remains unchanged and must adopt the same session marker/connection tag before full physical qualification. No physical output activation. Do not enable strict operational deployment until that reconciliation and independent review.

### Controlled status recovery

After 32 retired IDs, an additional retirement can saturate that role's observation; it remains unknown rather than evicting old IDs or accepting replay. Do not reset this diagnostic limit during an active demonstration/lecture. Check the broker and Wi-Fi stability, stop admitting entries, and perform a controlled application restart between lectures using the normal local startup procedure. Wait for the clean subscriber and status grants, then deliberately reconnect the Gate publisher so strict mode receives a fresh session marker. Wait for fresh role heartbeats and verify the anonymous occupancy and attendance counts before resuming; never clear the database or audit history to recover telemetry. An unavailable role remains unknown, and Hall physical output stays disabled. Subscriber failure clears health before reporting door unavailability so the first feedback cannot carry stale online status.

## Private manual attendance (F-13)

On the existing authenticated lecturer origin only: GET `/lecturer/manual/passages?lectureId=...` returns `{passages:[{passageId,receivedAt}],truncated}` (maximum 100 newest eligible entries); POST `/lecturer/manual/correct` accepts strict JSON `{lectureId,passageId,universityId,reason}` (4096-byte body; passage ID 512, university ID 128, reason 512 UTF-8 bytes; trimmed nonempty text without controls). Both require the existing origin/session checks; mutation rechecks authorization after reading the body. Success is `{status:'ok',replayed:boolean}`; 409 `{reason}` is lecture_unavailable, passage_ineligible, passage_used, student_unavailable or already_recorded. Invalid input 400, revoked session 401, forbidden origin 403, unavailable database/backend 503. No additional student/door routes or MQTT messages. The association uses the original physical entry and no original receipt is rewritten. An entry is ineligible when another physical entry shares its displayed UTC second, including entries filtered out of the candidate list. The server checks this at selection and commit. Existing exact retries remain idempotent.

## Private professor assistant (F-19–21)

POST `/lecturer/assistant` on the paired lecturer HTTPS origin only (not demo or student door). Strict JSON up to 4096 bytes: `{action:'propose',text,lectureId?,cloudConsent?:true}`, `{action:'confirm',token,lectureId?}`, or `{action:'cancel'}`. Text is bounded to 256 characters, no control characters; selected lecture uses the existing ID schema. Proposals return a bounded aggregate answer, a server-owned one-use confirmation with exact action and lecture revision, or unsupported/unavailable/closed/selection_required. Confirmation returns rejected/unavailable, existing lecture transaction result, or existing Hall result; no automatic retry. Cancel returns 204. Valid requests otherwise return 200; existing origin/session/body failures use 403/401/400. Same session lifetime and shared Hall single-flight/deadline apply. Optional Gemini intent interpretation only when server configured and explicit per-request cloudConsent is true and local parsing fails. Bounded text-only request, no room/identity context, one in-flight per session, 5-second timeout, cancellation and no automatic retry. Cloud failure leaves local/manual paths usable. On-device-only speech does not upload audio. Physical output remains disabled. Strict schemas are in `packages/contracts/src/assistant.ts`.

### Private prototype RFID and Hall

With direct private demo access and strict Gate MQTT enabled, authenticated
lecturer requests may read `/lecturer/demo/state` and POST validated mode or
registration actions to `/lecturer/demo/action`. The RFID-only mode persists
an audit event, clears pending identities on transition, and records method
`rfid_only` without writing presence or occupancy. Additive door outcomes
`rfid_attendance_recorded` and `rfid_no_credit` describe only the card tap.
A registration reservation is session-bound and its captured scan does not
credit attendance. New registrations reuse the existing unique student keys.

In this private prototype, the existing validated Hall command may request
one bounded bench move after checking the saved calibration. A successful
request returns `commanded_unverified`. Neither that result nor a saved
position establishes physical light state. Normal Hall startup and MQTT
contracts are unchanged.

The private lecturer `identify` action reserves the same fresh Gate scan as
registration. It returns active student name and university ID only to the
owning lecturer session, suppresses attendance and cannot save an enrollment.
Explicit private welcome mode adds an optional first-name-only `welcome`
field to recognized scan feedback. The field is ephemeral and is omitted
from SQLite event receipts. It contains no university ID or card UID.
