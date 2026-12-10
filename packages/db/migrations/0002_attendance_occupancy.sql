CREATE TABLE pending_gate_identity (
  device_id TEXT PRIMARY KEY CHECK (length(trim(device_id)) > 0),
  rfid_uid TEXT NOT NULL CHECK (
    length(rfid_uid) IN (8, 14, 20) AND instr(rfid_uid, char(0)) = 0 AND rfid_uid NOT GLOB '*[^0-9A-F]*'
  ),
  student_id TEXT REFERENCES students(id) ON DELETE SET NULL,
  scanned_at TEXT NOT NULL CHECK (scanned_at IS strftime('%Y-%m-%dT%H:%M:%fZ', scanned_at, '+0 days')),
  expires_at TEXT NOT NULL CHECK (expires_at IS strftime('%Y-%m-%dT%H:%M:%fZ', expires_at, '+0 days')),
  CHECK (expires_at > scanned_at)
) STRICT;

CREATE INDEX pending_gate_identity_student_idx ON pending_gate_identity (student_id);

CREATE TABLE room_occupancy (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  count INTEGER NOT NULL CHECK (count BETWEEN 0 AND 9007199254740991)
) STRICT;

WITH steps AS (
  SELECT rowid, CASE direction WHEN 'entry' THEN 1 ELSE -1 END AS delta FROM presence_events
), balances AS (
  SELECT delta, sum(delta) OVER (ORDER BY rowid ROWS UNBOUNDED PRECEDING) AS running FROM steps
)
INSERT INTO room_occupancy (id, count)
SELECT 1, coalesce(sum(delta) - min(0, min(running)), 0) FROM balances;

CREATE TABLE attendance_event_results (
  device_event_id TEXT PRIMARY KEY CHECK (length(trim(device_event_id)) > 0),
  device_id TEXT NOT NULL CHECK (length(trim(device_id)) > 0),
  event_type TEXT NOT NULL CHECK (event_type IN ('rfid.scanned', 'passage.detected')),
  received_at TEXT NOT NULL CHECK (received_at IS strftime('%Y-%m-%dT%H:%M:%fZ', received_at, '+0 days')),
  result_json TEXT NOT NULL CHECK (json_valid(result_json) AND json_type(result_json) = 'object')
) STRICT;

CREATE INDEX attendance_event_results_gate_time_idx
  ON attendance_event_results (device_id, event_type, received_at);
