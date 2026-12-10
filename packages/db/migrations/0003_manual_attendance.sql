CREATE TABLE manual_attendance_corrections (
  presence_event_id TEXT PRIMARY KEY REFERENCES presence_events(device_event_id) ON DELETE RESTRICT,
  lecture_id TEXT NOT NULL,
  student_id TEXT NOT NULL,
  university_id TEXT NOT NULL CHECK (length(trim(university_id)) BETWEEN 1 AND 128),
  reason TEXT NOT NULL CHECK (length(trim(reason)) BETWEEN 1 AND 512),
  audit_id INTEGER NOT NULL UNIQUE REFERENCES audit_log(id) ON DELETE RESTRICT,
  FOREIGN KEY (lecture_id, student_id) REFERENCES attendance(lecture_id, student_id) ON DELETE RESTRICT,
  UNIQUE (lecture_id, student_id)
) STRICT;
