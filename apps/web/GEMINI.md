# Web App Local Instructions
- Read root rules, `PRODUCT.md`, `DESIGN.md`, and contracts.
- Never access MQTT/ESP32/SQLite directly; use typed server HTTP/realtime.
- Primary routes: `/door`, `/dashboard`, `/visualizer`.
- Optimize `/door` first for Galaxy Tab A7-class layout.
- Import shared enums/types; never invent backend status values locally.
- UI PRs include screenshots and runtime browser verification.
