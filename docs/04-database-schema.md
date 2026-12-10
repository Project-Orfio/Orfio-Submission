# 04 — SQLite Schema

## Storage contract

`packages/db/migrations/0001_initial_schema.sql` defines six `STRICT` tables. Booleans use integers `0` and `1`. Wall-clock fields use the UTC format emitted by `Date.toISOString()` for four-digit years, such as `2030-01-15T09:15:00.000Z`. Diagnostics and audit metadata are JSON objects stored as text.

| Table | Fields and constraints |
| --- | --- |
| `students` | Text primary key `id`. `university_id` is unique. `rfid_uid` is nullable and unique when assigned, using uppercase 8-, 14-, or 20-character hexadecimal strings from F-01. Includes `display_name`, `active`, `created_at`, and `updated_at`. |
| `lectures` | Text primary key `id`. Includes `course_code`, `title`, `starts_at`, `ends_at`, `status`, `capacity`, `entry_policy`, and `attendance_policy`. The end follows the start and capacity is positive. Status is `scheduled`, `active`, or `ended`. Policy values match F-01. |
| `attendance` | Composite primary key `(lecture_id, student_id)` and foreign keys to both tables. Stores `method`, `credited`, and `check_in_at`. `method` is nonempty text for use by the attendance layer. |
| `presence_events` | `device_event_id` is the globally unique primary key from the device envelope. Stores `device_id`, nullable `lecture_id` and `student_id` foreign keys, `direction` (`entry` or `exit`), `identified`, `received_at`, `device_uptime_ms`, and `diagnostics`. `identified` agrees with whether `student_id` is present. |
| `device_state` | Text primary key `device_id`. Stores `device_type` (`gate` or `hall`), `online`, nullable `last_seen` and `firmware_version`, and `diagnostics`. |
| `audit_log` | Integer primary key `id`. Stores `actor`, `action`, `entity_type`, `entity_id`, nullable `previous_metadata` and `new_metadata`, and `created_at`. The entity key can identify different kinds of records. |

Referenced students and lectures are protected from deletion. Indexes support lecture lookup by status and start time, attendance by student, presence timelines by lecture, student or device, and audit history by entity.

Presence and attendance are stored separately. A passage can have no active lecture or known student. It carries the server-supplied `received_at` and the device's elapsed `device_uptime_ms` in separate columns. The device ID is retained independently of the latest device-state row so the first passage can be recorded before that row exists. Device event IDs are globally unique, including across device IDs.

### Attendance and occupancy migration

`0002_attendance_occupancy.sql` adds three `STRICT` tables alongside the original schema.

| Table | Purpose |
| --- | --- |
| `pending_gate_identity` | One row per `device_id` with `rfid_uid`, optional `student_id`, `scanned_at`, and `expires_at`. Deleting a student clears the pending foreign key. |
| `room_occupancy` | One row with `id = 1` and nonnegative `count` for physical occupancy across all gates and lectures. |
| `attendance_event_results` | One row per global `device_event_id`, with `device_id`, `event_type`, `received_at`, and the server decision in `result_json`. |

The migration initializes `room_occupancy` from existing `presence_events` in ascending SQLite `rowid` order. It sums entries and exits while applying the zero floor after each exit. The SQL computes this as the final running sum minus the lowest negative running sum. A fresh database starts at zero. The migration history prevents a second backfill. A legacy passage keeps its existing ID, so the engine recognizes its replay directly from `presence_events`.

The engine uses one write transaction per accepted RFID or passage event. The pending scan, presence event, occupancy snapshot, attendance credit, and event receipt commit together when applicable. `presence_events.diagnostics` records `policyViolations` and `exitAtZero`, and the receipt stores the door outcome and decision. Write passage records through the engine after migration so the snapshot stays synchronized. Existing attendance rows retain their credit and check-in time.

The F-06 dashboard reads the existing schema on a read-only connection in one transaction. It shares the attendance engine's active lecture query and selects only the credited count, room count, and a limited identity-free projection of passage activity. There is no enrollment roster in this schema.

### F-13 original-entry evidence (foundation only)

New unidentified confirmed entry receipts with exactly one eligible lecture include a versioned internal `manualIdentityEvidence` object in `attendance_event_results.result_json`: `version: 1`, original `entryPolicy`, original `attendancePolicy`, `capacity`, and `inOrder` (the receipt is not older than the last identity-changing receipt on that gate). The existing decision contains original lecture ID, pre-entry occupancy and policy violations. The evidence is written in the same F-04 transaction, is not a device or browser contract, and does not alter the decision, occupancy, presence, or credit. It is absent for scans, exits, identified entries, or entries without a unique eligible lecture. No existing receipt is rewritten or backfilled; legacy rows without the evidence cannot support an automatic inference about historical policy. Migration 0003 adds manual_attendance_corrections, keyed by original presence event ID, with unique lecture/student, foreign keys to attendance and audit, and original university ID/reason for exact retry. A correction inserts manual credited attendance at the original entry receipt time, audit at correction time, and the association in one BEGIN IMMEDIATE transaction. No original passage, receipt or occupancy changes. Existing databases must run db:migrate before using this feature.

## Initialization, migration, and demo data

Run these from the workspace root with Node.js `22.23.1` and the workspace dependencies installed.

```sh
pnpm db:init data/local/orfio.sqlite
pnpm db:migrate data/local/orfio.sqlite
pnpm db:init data/local/orfio-demo.sqlite
pnpm db:seed data/local/orfio-demo.sqlite
```

`db:init` creates the parent directory and database if needed and applies outstanding migrations. `db:migrate` applies outstanding migrations to an existing file. Both commands report the versions applied. Every connection enables and checks foreign-key enforcement.

Add new numbered SQL files under `packages/db/migrations` and register them in ascending order in `packages/db/src/migrations.ts`. Keep committed migrations immutable. The runner owns the transaction boundary for all pending migrations and their `schema_migrations` entries. The history stores version, filename, SHA-256 checksum and application time. A mismatch or an unrecognized version stops the migration. Checksums normalize CRLF to LF so Git checkout settings do not change the history.

`db:seed` explicitly targets an initialized database. It inserts two synthetic students and one synthetic lecture in one transaction. Reruns preserve existing rows with those primary keys. A conflicting university ID or RFID UID on a different row aborts the seed. Use the separate demo database path above to keep fixtures apart from operational records. Local SQLite files and their sidecars are ignored by Git.

## Runtime compatibility

The runtime uses the experimental `node:sqlite` API from Node.js `22.23.1` inside `packages/db`. The official Node distribution used by CI bundles SQLite `3.51.3`. The package exports initialization, migration, seed, and attendance transaction operations without exposing Node's driver objects or types. The build uses the checked-in SQL files alongside the compiled package, so retain `packages/db/migrations` when deploying the compiled code. [Node.js SQLite API](https://nodejs.org/download/release/v22.23.1/docs/api/sqlite.html)
