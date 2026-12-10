# Server Local Instructions
- Authoritative for lecture state, policies, attendance, persisted occupancy, audit, reports.
- MQTT handlers validate contract then call core services; do not bury business policy in transport code.
- Device transport sits behind a simulator/MQTT gateway boundary.
- Event processing is idempotent by unique IDs.
- Cloud Gemini is isolated P1; server must operate without Gemini credentials.
