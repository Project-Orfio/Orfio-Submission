# Device Simulator Component Rules (Universal)

Root `AGENTS.md` and root `GEMINI.md` apply to all work in this directory.

Before planning, reviewing, or changing `tools/device-simulator`:
1. Read `tools/device-simulator/GEMINI.md` in full.
2. All model-independent rules in that file (strict external contract parity with real firmware, deterministic scenarios, demo controls, no simulator-only public API) are binding instructions for all coding agents (including OpenAI Codex).
3. Gemini/Antigravity-specific commands or tools are conditional on environment availability; use equivalent tools when available.
