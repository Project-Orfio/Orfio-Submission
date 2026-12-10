# Server Component Rules (Universal)

Root `AGENTS.md` and root `GEMINI.md` apply to all work in this directory.

Before planning, reviewing, or changing `apps/server`:
1. Read `apps/server/GEMINI.md` in full.
2. All model-independent architecture, authority, MQTT/gateway boundary, idempotency, and offline-first rules in that file are binding instructions for all coding agents (including OpenAI Codex).
3. Gemini/Antigravity-specific commands or tools are conditional on environment availability; use equivalent tools when available.
