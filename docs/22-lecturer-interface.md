# 22 — Private lecturer interface

Issue #45, PR #46. The loopback HTTPS listener protects lecture selection and CSV exports with its own lecturer session. Room occupancy and credited attendance remain separate in the F-06 dashboard. The lecturer and student-door listeners have separate origins, cookies, sessions, and route allowlists. See the existing HTTP contract in [03-contracts.md](03-contracts.md).

## Normal startup

1. Build Orfio and start the Next.js app on `127.0.0.1`. Initialize the SQLite database used by Gate ingestion and the dashboard.
2. In the ignored repository-root `.env`, set `ORFIO_DASHBOARD_DB_PATH` to that database. Set `ORFIO_LECTURER_PORT` to an unused port such as 3443. Set absolute paths for `ORFIO_LECTURER_TLS_CERT`, `ORFIO_LECTURER_TLS_KEY`, and `ORFIO_LECTURER_RUNTIME_DIR`. Optionally set `ORFIO_LECTURER_WEB_PORT` if Next.js uses a port other than 3000.
3. Use an already trusted local certificate with IP SAN `127.0.0.1`, and keep its private key outside Git. The local operator directory must be owned by the running user with mode 0700. Use a separate directory from the student-door operator.
4. Run `pnpm --filter @orfio/server start`. Open the HTTPS lecturer address printed by the server. Issue a single-use code from the OS account that runs the server.

   ```sh
   node apps/server/scripts/lecturer-admin.mjs /absolute/private/lecturer-runtime pair
   ```

5. Select a UTC date range, choose the lecture explicitly, and download its CSV. Run the same operator command with `revoke` to invalidate a pending code or active session. Sign-out invalidates the browser session. Restarting invalidates all lecturer sessions.

The lookup returns only lecture metadata, ordered by descending start time and ascending ID. Results beyond the 100-lecture limit are rejected. Export reads committed attendance from the shared SQLite database. An oversized report returns 422 without a partial download. The lecturer route is independent of the aggregate dashboard and visualizer, which stay on loopback. The student-door listener cannot serve lecturer data.

## Lecture lifecycle and policies

The room overview shows the last server snapshot, including physical occupancy, credited attendance and the active lecture's policies. Select a specific lecture from the date range or choose **Manage active lecture**. Refresh to check for new counts or a change from another tab. The interface reports the server's outcome before showing a change as saved.

Start accepts a scheduled lecture only during its persisted half-open interval `startsAt <= server time < endsAt`. It rejects another active lecture overlapping any remaining part of that interval. End changes an active lecture to ended, including cleanup of an expired active record. Neither action changes the schedule timestamps. Only the single eligible active lecture accepts policy changes. Entry permission and attendance credit are separate settings. The entry restriction changes the door decision and tablet guidance. Physical passages and occupancy are still recorded.

Each actual change and its audit row commit in one SQLite write transaction. The row stores the lecturer role, lecture ID, action, server UTC time and previous/new status and policies. The latest lecture audit row ID is the selection revision, starting at zero when no row exists. Two edits submitted with the same revision cannot both change the lecture. Lifecycle and policy changes affect subsequent attendance decisions without rewriting prior credit or presence.

Physical Hall control is disabled. The production lecturer backend uses the accepted Hall command service with no transport attached. Pairing and environment settings cannot attach transport, grant readiness, or publish a physical command. A future hardware integration needs independent local readiness and reconciliation, along with bench qualification and approval. HTTP cancellation bounds the wait and keeps the slot occupied until underlying work settles. A terminal command result describes that request, and actual light state needs independent observation.

## Explicit software demonstration

Run the built Next.js app on loopback. The following standalone command uses synthetic records and the existing in-process Hall simulator. It opens no MQTT connection and accesses no hardware or production database. Use a separate HTTPS port and runtime directory if running alongside normal startup.

```sh
node apps/server/scripts/lecturer-demo.mjs /absolute/path/cert.pem /absolute/path/key.pem /absolute/private/demo-runtime 3444 3000
node apps/server/scripts/lecturer-admin.mjs /absolute/private/demo-runtime pair
```

In the labeled demo, find the synthetic lecture for today's UTC date, download the sample CSV, and exercise simulated ON or OFF. Keep certificate verification enabled. The deployment gates are separate from the software rehearsal: normal certificate trust on the target tablet, a local broker deployment smoke test, and actual Gate/Hall bench evidence.

## Manual attendance (F-13)

Run the existing db:migrate command on the initialized database before use. Select the active lecture with attendance open, find unidentified entries, choose the actual physical entry, verify the student's university ID in person, enter a reason and confirm. Only newly captured eligible original-entry evidence can support credit. Closed/blocked/full/out-of-order or legacy receipts are excluded. No physical count changes. An exact retry confirms the existing result; conflicting retries or prior student credit are rejected. Reports include method manual and the original entry time. The correction is audited separately. The list shows at most 100 recent eligible entries. No automatic credit, student-facing correction, or Hall activation.

Candidates are displayed to the second in UTC. If more than one recorded entry shares that second, none can be corrected through this workflow, even if only one would otherwise be eligible. The server checks again in the correction transaction, so an entry that arrives after the list was loaded can invalidate the selection. Verify the physical entry in person. A timestamp alone does not identify a student.
