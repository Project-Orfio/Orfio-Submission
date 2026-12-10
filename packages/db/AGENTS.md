# Database Package Component Rules (Universal)

Root `AGENTS.md` and root `GEMINI.md` apply to all work in this directory.

Before planning, reviewing, or changing `packages/db`:
1. Read `packages/db/GEMINI.md` in full.
2. All model-independent rules in that file (integration-sensitive surface, SQLite local storage, append-only migrations, synthetic data only, audit log preservation, no DB in UI/core, schema docs updates) are binding instructions for all coding agents (including OpenAI Codex).
3. Gemini/Antigravity-specific commands or tools are conditional on environment availability; use equivalent tools when available.
