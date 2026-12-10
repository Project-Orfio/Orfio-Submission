# AI Core Context — Orfio

## Canonical GitHub
- Organization: `Project-Orfio`
- Repository: `Project-Orfio/Orfio`
- Current active developers: 2; scale later to full team.

## Current engineering stance
- two USB-C classic ESP32 boards;
- MFRC522 + NTAG215-compatible cards;
- two HC-SR04 for S1/S2 first, sequential pinging;
- one MG90S for first verified switch actuator;
- door tablet is primary feedback;
- phone hotspot is the preferred Orfio LAN + internet source; old router is fallback local LAN;
- simulator-first software development;
- server owns policies/database/attendance logic;
- Gate ESP32 owns sensing/physical event facts;
- Hall ESP32 owns actuator execution/ack facts;
- IR only after actual remote verification;
- voice assistant is allowed as an independent feature lane but must call the same validated server commands as manual UI;
- P0/P1/P2 are priority/risk labels, not strict coding locks.

## Preferred software architecture after bootstrap approval
- monorepo with pnpm workspaces;
- TypeScript strict mode;
- `apps/web`: Next.js App Router + React + Tailwind;
- `apps/server`: Fastify + realtime WebSocket + local MQTT broker/gateway;
- SQLite + approved typed DB layer;
- Zod contracts;
- `packages/core`: pure deterministic domain logic;
- Vitest for software tests;
- PlatformIO + Arduino framework/C++ for firmware.

Pin exact versions during bootstrap using current documentation; do not store remembered version guesses here.
