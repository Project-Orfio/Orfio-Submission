# Database Package Local Instructions

Scope: `packages/db`.

This is an integration-sensitive area.
- SQLite is the P0 local database.
- Migrations are append-only once shared; do not casually rewrite a migration another branch may have consumed.
- Repository code uses synthetic/demo students only.
- Enforce unique/deduplication constraints defined in `docs/04-database-schema.md`.
- Manual corrections/policy changes that require auditability must preserve `audit_log` behavior.
- Keep DB access out of UI and pure `packages/core`.
- Schema changes require updating docs, affected repositories/services/tests, and the PR handoff.
- Never commit generated local `.db`, WAL, or SHM files.
