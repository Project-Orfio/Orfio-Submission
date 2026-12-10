# 21 — Attendance report foundation (F-12)

## Scope

Issue #41 adds an internal, read-only lecture report and UTF-8 CSV formatter. It does not register an HTTP endpoint, change the dashboard snapshot, expose a browser download, or alter the database schema.

Select one lecture by its exact persisted ID; the report can cover active, scheduled or ended lectures. A missing lecture yields null, an existing lecture without records yields a header-only CSV. The query uses a single read-only SQLite transaction, parameterized SQL and deterministic binary ordering by university ID then student ID. Existing inactive students' records remain included. The report carries lecture metadata separately from the CSV.

CSV columns, in order: university_id, student_name, method, credited (yes/no), check_in_at_utc (stored ISO timestamp). Values reflect existing attendance rows and current student names/IDs, not historical identity snapshots. Credited and noncredited counts refer only to persisted attendance rows. No enrollment roster exists: no absences, denominator or attendance percentages are inferred. Physical passages, occupancy, RFID UIDs, device/event IDs, pending scans and audit metadata are not exported.

## Format and limits

UTF-8 with BOM for Arabic and other Unicode spreadsheet imports; CRLF record separators; every data cell quoted and embedded double quotes doubled. Formula-like leading characters (including fullwidth variants, leading whitespace and Unicode format controls) receive an apostrophe prefix. Unsupported control characters are rejected. CSV cannot enforce spreadsheet cell types or universally guarantee safety after a spreadsheet re-saves/reinterprets it. Import columns as text to preserve leading zeroes and avoid type coercion; do not strip the safety prefix or enable formulas from untrusted exports. No executable Excel formula is emitted to preserve IDs.

Maximum 5,000 records and 2 MiB (raw selected metadata/text and final encoded CSV independently bounded). Overflow raises `AttendanceReportLimitError` without returning partial data. The lecturer adapter can map this type to its approved 422 response and handle storage or invalid data failures independently. Lecture selector limited to 512 UTF-8 bytes. No real student data belongs in fixtures or GitHub.

## Later integration proposal (not implemented or approved)

A lecturer-only read interface should select an explicit lecture (including ended lectures), then download the CSV as an attachment. Approve operator authentication/authorization and the exact HTTP path, status/error contract and selection interface before adding routes. Use no-store, same-origin restrictions, a safe generated filename, text/csv; charset=utf-8, attachment and nosniff headers. Do not put student names or university IDs in URLs or logs. No access through the student door listener, no public dashboard identity expansion, and no direct browser DB access. Existing loopback checks alone are not operator authentication. Use synthetic data for demonstrations. The internal export is not proof of secure deployment or runtime spreadsheet compatibility.
