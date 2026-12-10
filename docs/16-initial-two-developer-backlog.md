# 16 — Initial Backlog for Two Active Developers

Use this only as the recommended starting sequence. Create actual GitHub Issues; Issue numbers may differ.

## First shared checkpoint — do together/review each other
### Bootstrap
Goal: approved monorepo/tooling with one verification command.
- pnpm workspace
- strict TypeScript baseline
- web/server/core/contracts/db/simulator packages wired
- lint/typecheck/test scripts
- `.env.example`
- minimal GitHub Actions CI

One developer implements; the other reviews. Merge before large parallel work.

### Contracts v1
Goal: freeze the first event/command/outcome schemas and enums used by simulator/server/web.
One developer implements; other reviews as integration-sensitive.

## Parallel Wave A
### Developer A — domain + persistence
- students/lectures/attendance/presence/audit schema
- pure attendance/occupancy engine
- idempotency tests
- server service integration

### Developer B — simulator + web shell
- deterministic Gate/Hall simulator using Contracts v1
- `/door`, `/dashboard`, `/visualizer` route shells
- realtime client adapter mocked against agreed outcome contracts

## Integration checkpoint
Connect simulator → server → DB/core → realtime → door UI.
Exit criterion: known RFID + simulated entry produces correct persisted attendance/occupancy and tablet state.

## Parallel Wave B
### Developer A
- policy/capacity/manual correction/report export
- device health/heartbeat/acks

### Developer B
- polished tablet states
- dashboard controls
- UR112 visualizer
- degraded/offline UX

## Hardware arrival split
One developer takes Gate firmware first; the other takes Hall firmware / integration. Swap/review as useful.

## Optional feature lanes after interfaces exist
Either developer may independently take IR, voice/tool calling, QR/manual fallback, reporting, or extra hall control through its own Issue/branch as long as dependencies in `docs/13-feature-registry.md` are respected.
