# Core Domain Component Rules (Universal)

Root `AGENTS.md` and root `GEMINI.md` apply to all work in this directory.

Before planning, reviewing, or changing `packages/core`:
1. Read `packages/core/GEMINI.md` in full.
2. All model-independent rules in that file (pure deterministic domain logic, zero network/DB/UI/hardware dependencies, explicit time modeling, comprehensive unit tests) are binding instructions for all coding agents (including OpenAI Codex).
3. Gemini/Antigravity-specific commands or tools are conditional on environment availability; use equivalent tools when available.
