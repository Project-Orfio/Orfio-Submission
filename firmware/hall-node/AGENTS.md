# Hall Firmware Component Rules (Universal)

Root `AGENTS.md` and root `GEMINI.md` apply to all work in this directory.

Before planning, reviewing, or changing `firmware/hall-node`:
1. Read `firmware/hall-node/GEMINI.md` in full.
2. All model-independent rules in that file (external 5V servo rail, common ground, executing structured commands and command IDs, verified IR, zero mains/220V control) are binding instructions for all coding agents (including OpenAI Codex).
3. Gemini/Antigravity-specific commands or tools are conditional on environment availability; use equivalent tools when available.
