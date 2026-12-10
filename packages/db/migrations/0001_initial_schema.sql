CREATE TABLE students (
  id TEXT PRIMARY KEY CHECK (length(trim(id)) > 0),
  university_id TEXT NOT NULL UNIQUE CHECK (length(trim(university_id)) > 0),
  display_name TEXT NOT NULL CHECK (length(trim(display_name)) > 0),
  rfid_uid TEXT UNIQUE CHECK (
    length(rfid_uid) IN (8, 14, 20) AND instr(rfid_uid, char(0)) = 0 AND rfid_uid NOT GLOB '*[^0-9A-F]*'
  ),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at TEXT NOT NULL CHECK (created_at IS strftime('%Y-%m-%dT%H:%M:%fZ', created_at, '+0 days')),
  updated_at TEXT NOT NULL CHECK (updated_at IS strftime('%Y-%m-%dT%H:%M:%fZ', updated_at, '+0 days')),
  CHECK (updated_at >= created_at)
) STRICT;

CREATE TABLE lectures (
  id TEXT PRIMARY KEY CHECK (length(trim(id)) > 0),
  course_code TEXT NOT NULL CHECK (length(trim(course_code)) > 0),
  title TEXT NOT NULL CHECK (length(trim(title)) > 0),
  starts_at TEXT NOT NULL CHECK (starts_at IS strftime('%Y-%m-%dT%H:%M:%fZ', starts_at, '+0 days')),
  ends_at TEXT NOT NULL CHECK (ends_at IS strftime('%Y-%m-%dT%H:%M:%fZ', ends_at, '+0 days')),
  status TEXT NOT NULL CHECK (status IN ('scheduled', 'active', 'ended')),
  capacity INTEGER NOT NULL CHECK (capacity > 0),
  entry_policy TEXT NOT NULL CHECK (entry_policy IN ('allowed', 'blocked')),
  attendance_policy TEXT NOT NULL CHECK (attendance_policy IN ('open', 'closed')),
  CHECK (ends_at > starts_at)
) STRICT;

CREATE TABLE attendance (
  lecture_id TEXT NOT NULL REFERENCES lectures(id) ON DELETE RESTRICT,
  student_id TEXT NOT NULL REFERENCES students(id) ON DELETE RESTRICT,
  method TEXT NOT NULL CHECK (length(trim(method)) > 0),
  credited INTEGER NOT NULL CHECK (credited IN (0, 1)),
  check_in_at TEXT NOT NULL CHECK (check_in_at IS strftime('%Y-%m-%dT%H:%M:%fZ', check_in_at, '+0 days')),
  PRIMARY KEY (lecture_id, student_id)
) STRICT;

CREATE TABLE presence_events (
  device_event_id TEXT PRIMARY KEY CHECK (length(trim(device_event_id)) > 0),
  device_id TEXT NOT NULL CHECK (length(trim(device_id)) > 0),
  lecture_id TEXT REFERENCES lectures(id) ON DELETE RESTRICT,
  direction TEXT NOT NULL CHECK (direction IN ('entry', 'exit')),
  student_id TEXT REFERENCES students(id) ON DELETE RESTRICT,
  identified INTEGER NOT NULL CHECK (identified IN (0, 1)),
  received_at TEXT NOT NULL CHECK (received_at IS strftime('%Y-%m-%dT%H:%M:%fZ', received_at, '+0 days')),
  device_uptime_ms INTEGER NOT NULL CHECK (device_uptime_ms BETWEEN 0 AND 9007199254740991),
  diagnostics TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(diagnostics) AND json_type(diagnostics) = 'object'),
  CHECK (identified = (student_id IS NOT NULL))
) STRICT;

CREATE TABLE device_state (
  device_id TEXT PRIMARY KEY CHECK (length(trim(device_id)) > 0),
  device_type TEXT NOT NULL CHECK (device_type IN ('gate', 'hall')),
  online INTEGER NOT NULL CHECK (online IN (0, 1)),
  last_seen TEXT CHECK (last_seen IS strftime('%Y-%m-%dT%H:%M:%fZ', last_seen, '+0 days')),
  firmware_version TEXT CHECK (length(trim(firmware_version)) > 0),
  diagnostics TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(diagnostics) AND json_type(diagnostics) = 'object')
) STRICT;

CREATE TABLE audit_log (
  id INTEGER PRIMARY KEY,
  actor TEXT NOT NULL CHECK (length(trim(actor)) > 0),
  action TEXT NOT NULL CHECK (length(trim(action)) > 0),
  entity_type TEXT NOT NULL CHECK (length(trim(entity_type)) > 0),
  entity_id TEXT NOT NULL CHECK (length(trim(entity_id)) > 0),
  previous_metadata TEXT CHECK (previous_metadata IS NULL OR (json_valid(previous_metadata) AND json_type(previous_metadata) = 'object')),
  new_metadata TEXT CHECK (new_metadata IS NULL OR (json_valid(new_metadata) AND json_type(new_metadata) = 'object')),
  created_at TEXT NOT NULL CHECK (created_at IS strftime('%Y-%m-%dT%H:%M:%fZ', created_at, '+0 days'))
) STRICT;

CREATE INDEX lectures_status_start_idx ON lectures (status, starts_at);
CREATE INDEX attendance_student_idx ON attendance (student_id, lecture_id);
CREATE INDEX presence_events_lecture_time_idx ON presence_events (lecture_id, received_at);
CREATE INDEX presence_events_student_time_idx ON presence_events (student_id, received_at);
CREATE INDEX presence_events_device_time_idx ON presence_events (device_id, received_at);
CREATE INDEX audit_log_entity_time_idx ON audit_log (entity_type, entity_id, created_at);
