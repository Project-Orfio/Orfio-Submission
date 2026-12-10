# F-05 follow-up — Live door tablet feedback

Issue #33 implements the live door display using the accepted Gate MQTT integration in Issue #25. The HTTPS listener is opt-in. Reader health belongs to F-23.

## HTTP and SSE

Run a dedicated, opt-in Node HTTPS front door on the Orfio LAN address, with TLS 1.2 or newer and one configured exact origin. Use the existing Node and Fastify installations. Keep the Next.js and Fastify application ports on loopback. Allow only these routes on the LAN origin.

| Route | Behavior |
| --- | --- |
| `GET /door` | Existing branded feedback screen. Before pairing, show the pairing form. |
| `POST /door/pair` | Accept same-origin JSON `{"code":"<22 base64url characters>"}`. On success issue a session cookie and return 204. |
| `GET /door/session` | Return 204 for an active session or 401 to request pairing. |
| `GET /door/events` | Send the authenticated SSE stream. Missing, revoked or expired session returns 401. |
| `GET /_next/static/…`, `GET /brand/…`, `GET /icon.svg` | Serve only the assets needed by the built door page. Accept Next.js’s generated icon cache key and strip it upstream. |

Reject other paths and methods. Match canonical paths and reject encoded separators, traversal, path overrides, and untrusted forwarded headers. The HTTPS layer and the committed feedback feed run in the same process. The operator control socket is local and accessible only to the Orfio process account. Leave the dashboard, visualizer, and internal interfaces off the LAN origin. Check the exact configured Host and any Origin headers, require the exact Origin for pairing, reject cross-site fetch metadata, disable CORS, and use `Cache-Control: no-store` on session, pairing, and SSE responses. Keep secrets and feedback bodies out of access logs.

The stream uses UTF-8 `text/event-stream` with compression and proxy buffering off. Each event contains one JSON `data:` line. The first event is `snapshot`; subsequent events are `feedback` or `heartbeat`. No SSE `id:` field or history buffer is used. A `Last-Event-ID` header never selects history.

```ts
type Frame =
  | { v: 1; seq: number; sentAtMs: number; outcome: DoorOutcome; expiresAtMs: number | null } // snapshot or feedback
  | { v: 1; seq: number; sentAtMs: number }; // heartbeat
```

All numeric fields are nonnegative safe integers. `seq` starts at 0 for each connection and increases by one for every frame. The first frame must be a `snapshot` within five seconds. Timestamps are server UTC Unix milliseconds. Reject unknown fields and names, invalid version, invalid status, bad sequence, and ill-formed expiry. Keep the existing `DoorOutcome` schema strict. `ready`, `device_offline` and `system_error` have null expiry. `identity_pending` expires at F-04's original absolute deadline, at most 6,000 ms ahead of `sentAtMs`. Other outcomes have a non-null deadline at most 3,000 ms ahead of `sentAtMs`. All non-null deadlines must be strictly after `sentAtMs`. Heartbeats arrive every 10 seconds.

```text
event: snapshot
data: {"v":1,"seq":0,"sentAtMs":1795942800000,"outcome":{"status":"identity_pending"},"expiresAtMs":1795942804250}

event: feedback
data: {"v":1,"seq":1,"sentAtMs":1795942800750,"outcome":{"status":"accepted"},"expiresAtMs":1795942803750}
```

Publish an outcome only after the F-04 transaction completes successfully. A scan can show pending or unknown. Only committed credit shows accepted. Blocked, full, expired, unidentified, and no-credit outcomes follow F-04. Physical passage can increase occupancy even when policy denies entry or attendance. Exits update occupancy through F-04 and leave entry feedback alone. Expiry shows `scan_expired` only if the same pending scan still owns the display. This display timer never mutates identity or attendance. Frames carry no raw IDs, RFID UIDs, names, occupancy counts, or credentials.

Visible tabs in one browser profile coordinate exclusive stream ownership using the secure-context Web Locks API. Hidden tabs close their stream and release the lock; a second visible window waits rather than repeatedly displacing the first. Unsupported browsers show feedback unavailable instead of opening competing streams. Server-side replacement and revocation remain enforced; no SSE contract changes. Verify this handoff in two tabs on the target browser before deployment.

Gate continuity is invalidated before SUBSCRIBE, not after SUBACK. Valid early QoS1 deliveries are committed in packet order before PUBACK; a later subscription failure still disconnects the transport. SUBACK does not overwrite already committed feedback.

Every connection begins with a fresh projection of `ready`, `device_offline`, `system_error` or still-unexpired `identity_pending`. Completed and rejected entry results are live-only. A broken connection clears transient feedback immediately. Use a monotonic client timer to expire it and refresh on return from tablet sleep. Start a monotonic timer before opening each EventSource. For the first snapshot, bound the server time at receipt by `sentAtMs + elapsedOpenMs`; for following frames advance that bound by monotonic elapsed time and take the maximum with each new `sentAtMs`. Expire against the resulting conservative server-time estimate. A pre-expired frame never extends a scan window. Close a connection after 25 seconds without a valid frame, and recreate it with jittered 1–15 second backoff after checking the session endpoint. Display pairing required on 401. Track feedback connectivity separately from physical reader liveness. Broker or stream outage can make feedback unavailable. A quiet but connected reader is not evidence of a hardware failure.

## Pairing and resource limits

1. The operator runs a local command through a mode-0600 Unix socket in a mode-0700 runtime directory to create a single-use, random 128-bit pairing code with a two-minute expiry. Transfer it to the tablet in person and paste it into the HTTPS form. Do not put codes in URLs.
2. Redeem atomically. Issue a random opaque 256-bit session token as `__Host-orfio-door` with `Secure; HttpOnly; SameSite=Strict; Path=/; Max-Age=28800` and no Domain. Keep only token digests and expiry times in memory. Allow up to two active tablet sessions. A restart invalidates them.
3. The operator can list sessions by a server-generated short label and revoke either session or all sessions. Revocation and the eight-hour expiry close every open stream for that session immediately. Recheck the session before each write and heartbeat. A single replacement stream closes the earlier stream for that tablet.
4. Cap outstanding pairing codes at two, pairing attempts at five per IP per minute and 20 globally per minute, and pairing bodies at 256 bytes. Bound the limiter state. Use a shared invalid/expired-code response, 413 for oversize, and 429 for rate limits or capacity. Reject unsupported content types and unexpected fields.
5. Cap the LAN frontend at 32 TCP connections, two SSE streams, 8 KiB request headers, and a five-second TLS handshake, request-header, and pairing-body deadline. Allow one active request per connection and reject pipelining. Use no per-client event backlog. Close a response if its write backpressures instead of buffering later frames. Clean up timers, sockets, and listeners on disconnect, expiry, or shutdown. Graceful shutdown revokes sessions and destroys any streams still open after two seconds.

## Start and operate

Build the workspace using `pnpm build`. Run `pnpm --filter @orfio/web start` with the built Next.js page on loopback. In the ignored root `.env` set the existing MQTT and database variables, then set `ORFIO_DOOR_ORIGIN`, `ORFIO_DOOR_TLS_CERT`, `ORFIO_DOOR_TLS_KEY` and `ORFIO_DOOR_RUNTIME_DIR` as shown in `.env.example`. Use absolute TLS and runtime paths. `ORFIO_DOOR_WEB_PORT` defaults to 3000 and selects the loopback Next.js port. Run `pnpm --filter @orfio/server start`. A door configured without MQTT shows feedback unavailable. For a synthetic demo, use an initialized synthetic SQLite database and the authenticated local Gate broker.

From the repository root, use the same operator account and ignored `.env` as the server:

```sh
node --env-file=.env apps/server/scripts/door-admin.mjs pair
node --env-file=.env apps/server/scripts/door-admin.mjs list
node --env-file=.env apps/server/scripts/door-admin.mjs revoke LABEL
node --env-file=.env apps/server/scripts/door-admin.mjs revoke-all
```

Pair at most two tablets. Treat the printed code as private and share it in person only. On startup the server will refuse an unsafe runtime directory or existing socket. After an unclean stop, verify the prior process is gone before removing a stale socket. The HTTPS origin forwards only listed web assets to loopback Next.js. Authentication and SSE are handled at the listener, with no forwarding of browser cookies to Next.js.

The gateway remembers at most 1,024 completed IDs and separately bounds in-flight IDs. For Gate scans and passages, SQLite remains the final replay authority after cache eviction and restart. Previously observed Gate boot IDs are recorded transactionally in the existing indexed audit log alongside pending-identity invalidation. Neither a duplicate boot nor an old duplicate passage can republish feedback. Deploy a single MQTT ingestion process per room database. Gate-only outages invisible to that subscription and delayed first broker deliveries remain protocol limits.

## Certificate setup for the demo

Use the laptop's stable private LAN IPv4 address and reserve it through the demo router where possible. Confirm both tablets can reach the laptop on the selected network. If the address changes, reissue the leaf certificate with the new IP SAN and update the configured origin. Use the existing OpenSSL tools. Keep CA keys, server keys and generated certificates outside Git. The CA should be dedicated to the demo.

Run the following in a private directory, substituting the laptop's actual LAN address.

```sh
umask 077
lan_ip=192.168.1.20
openssl req -x509 -newkey rsa:3072 -noenc -sha256 -days 180 \
  -subj '/CN=Orfio Demo Root' -addext 'basicConstraints=critical,CA:TRUE,pathlen:0' \
  -addext 'keyUsage=critical,keyCertSign,cRLSign' -keyout ca.key -out ca.crt
openssl req -new -newkey rsa:2048 -noenc -subj '/CN=Orfio Door' -keyout door.key -out door.csr
cat > door.ext <<EXT
basicConstraints=critical,CA:FALSE
keyUsage=critical,digitalSignature,keyEncipherment
extendedKeyUsage=serverAuth
subjectAltName=IP:$lan_ip
EXT
openssl x509 -req -in door.csr -CA ca.crt -CAkey ca.key -CAcreateserial \
  -out door.crt -days 30 -sha256 -extfile door.ext
openssl verify -CAfile ca.crt -purpose sslserver -verify_ip "$lan_ip" door.crt
openssl x509 -in ca.crt -outform DER -out orfio-demo-ca.cer
openssl x509 -in ca.crt -noout -fingerprint -sha256
```

Keep the CA key offline after issuing the leaf. Point the LAN frontend at `door.crt` and `door.key`. Transfer only the public CA certificate to each Galaxy Tab A7 and confirm its fingerprint in person. Install it as a CA certificate through Android's certificate installation settings, then open `https://<LAN-IP>:8443/door` in Chrome with the correct date and time. Confirm normal certificate verification and a successful stream on both tablets. Never click through a certificate warning. If a tablet's management policy blocks user-installed CAs, arrange an approved certificate enrollment before the demo. Remove the demo CA after use. See [Android certificate installation](https://support.google.com/pixelphone/answer/2844832), [OpenSSL verification](https://docs.openssl.org/master/man1/openssl-verification-options/), and the [SSE standard](https://html.spec.whatwg.org/multipage/server-sent-events.html).

## Verification

| Software before deployment | Tablet and LAN acceptance |
| --- | --- |
| Exercise every F-04 status with synthetic events. Check expiry at 5,999 and 6,000 ms, no stale acceptance on reconnect, out-of-order rejection, transaction failure, and separation of credit and occupancy. | Pair both Tab A7 devices in Chrome, verify certificate and IP SAN on each, and repeat with internet disabled. |
| Test expired, revoked and reused codes, bad origins and hosts, direct requests to unlisted routes, oversized and slow bodies, third-session rejection, slow and excess streams, and active-session expiry/revocation. | Test landscape and portrait, zoom at 200%, keyboard and TalkBack, reduced motion, reconnect after Wi-Fi sleep, and distinct status language. |
| Verify the correct chain and IP pass over HTTPS and the wrong CA or address fails. Test 401, network/broker failure, teardown, and heartbeat timeout with fake clocks and local sockets. | Verify hotspot and fallback router reachability, expired/revoked session cuts off the live stream, and an unrelated phone cannot view feedback or either private dashboard route. |

The development-only preview still shows simulated disconnect and reconnect. With the HTTPS listener disabled, the production door page shows unavailable. Browser verification uses synthetic data. Certificate enrollment and physical verification on both Tab A7 tablets remain pending.
