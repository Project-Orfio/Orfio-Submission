# Gate Firmware Component Rules (Universal)

Root `AGENTS.md` and root `GEMINI.md` apply to all work in this directory.

Before planning, reviewing, or changing `firmware/gate-node`:
1. Read `firmware/gate-node/GEMINI.md` in full.
2. All model-independent rules in that file (hardware pin safety, sequential HC-SR04 pinging, publishing physical sensor facts not attendance policy, contract parity, compile/bench evidence) are binding instructions for all coding agents (including OpenAI Codex).
3. Gemini/Antigravity-specific commands or tools are conditional on environment availability; use equivalent tools when available.
