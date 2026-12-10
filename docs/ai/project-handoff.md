# Orfio — project handoff

Checkpoint after PR #52, November 29, 2026 (accepted main `6875199`). Confirm the current `origin/main`, GitHub Issues/PRs, and CI before relying on the checkpoint. Read AGENTS.md, GEMINI.md, docs/ai/core-context.md and the affected component instructions before editing.

## Accepted software foundation

- F-00–F-08 are accepted, including shared contracts, SQLite, Gate RFID firmware, the private aggregate dashboard and UR112 visualizer. Gate MQTT ingress and continuity handling are accepted in #30.
- `6d7872e` includes the squash merges of #37 (asynchronous Hall firmware with its actuator disabled), #38 (paired door HTTPS/SSE and bounded Gate deduplication), #40 (internal Hall service), and #42 (read-only reports).
- #46 adds the opt-in loopback lecturer listener to normal startup. It reads the same SQLite database used by Gate and dashboard, protects CSV with separate lecturer pairing, and leaves the Hall service without a physical transport. The labeled demo exercises the service using the existing simulator. See [lecturer setup](../22-lecturer-interface.md) and verify the final PR state on GitHub.
- #48 (`d63e685`) adds the bounded local-network preflight utility. Its software CI passed 185 tests; actual hotspot/router peer evidence remains #47.
- #52 (`6875199`) completes scoped lecturer lifecycle and independent entry/attendance policy controls with transactional audit and revision conflict protection. Post-merge CI passed (run 46275430521); 187 tests reported and synthetic Chrome rehearsal recorded 3 occupants, 1 credit. F-13 remains separate.
- #43 tracks integrated demonstration acceptance. QA snapshot `2bf0396` is evidence for the earlier six-head fixture. Its composite PR #44 was closed intentionally and must stay out of main.

## Remaining qualification

| Work | Current evidence and next gate |
| --- | --- |
| Gate direction #24 / #26 | Keep the diagnostic branch available at `b9abb23`. Default, configured and bare USB diagnostic builds passed. The first photographed board uses a CH340C-family USB bridge. The user is conducting manual bench work. RFID testing is waiting on soldered headers. Safely verify rails and ECHO levels, then collect one-sensor, two-sensor and labeled crossing evidence before accepting direction accuracy. |
| Hall physical output | Native tests and target builds passed with the actuator disabled. Require verified power, output protection, release/manual access and independent state feedback before any actuation. Command ACKs are historical and cannot establish current light state. No mains control. |
| Door and LAN deployment #33 | Software and Chrome two-tab handoff passed. Qualify Mosquitto deployment, retain exact topic ACLs, and verify normal TLS trust and hotspot peer access on both target tablets. See [network preflight](../18-network-and-personal-preferences.md) and [door setup](../20-live-door-feedback.md). |
| Demo #43 | Rehearse a known credit, an unidentified passage, blocked/no-credit entries, exits, and a private CSV. Keep occupancy separate. Use synthetic data and explicitly labeled Hall simulation until physical qualification. Device liveness, approved manual fallback, and IR #23 remain separate scope. |

## Workflow and recovery

- GitHub is the handoff surface. Use one owner and branch per task, record exact heads and evidence, and verify after integration. ChatGPT uses the original Orfio checkout via DevBridge for its owned branches; Codex uses the separate Orfio-Codex worktree. The user owns physical bench actions; do not access attached hardware without coordination. Never overlap working directories.
- The project owner authorizes agents to squash-merge verified, reviewed software under AGENTS.md. Confirm the exact PR head, required checks and reviews, mergeability, and scope. Preserve protections, all hardware gates, the dependency gate, and the ban on direct pushes to main and destructive operations.
- Resume on the existing branch after `git fetch origin`. If the branch is checked out elsewhere, preserve that checkout. Use the pinned Node.js and pnpm. The local pnpm 11.25.0 fallback is `$HOME/.local/share/devbridge-orfio/toolchain/node_modules/.bin/pnpm`. Do not log secrets or commit local certificates, databases or real student records.

## Active lanes and next milestones

- ChatGPT: F-23 #50 / draft #51, branch `feat/50-chatgpt-device-health`. Initial status validator and monitor, opt-in Gate MQTT subscription, tests for freshness and actual broker Will. Initial typecheck failed on MQTT payload typing; corrected and integrated #52 at `a1c44f0`. Check current CI and reviews before acceptance. Status producers, startup, door/dashboard integration and actual device testing are not yet complete. No Hall actuation.
- Codex: F-13 #53, policy proposal first. Existing unidentified confirmed passage is the preferred audited fallback; no invented RFID, fake entry or unconditional credit. Confirm the exact rules and schema/API impact before implementation.
- Next: complete F-23 producers and F-22 honest degraded UI, then integrated network and physical qualification (#24, #33, #43, #47); IR #23 only after verified remote, and F-19–21 assistant via validated commands. Preserve original feature registry and exclusions. P1 work may advance independently when prerequisites are ready.
- #26 stays unmerged until its physical acceptance gate. The first bare ESP32 has been flashed and real USB telemetry observed. Unsoldered RFID headers and missing measurement tools block further assembly; no claim of qualified RFID/direction/servo.

## DevBridge recovery

DevBridge v4 is installed locally, with managed-branch mode and fetch/switch/sync/merge-main tools. Use the existing tunnel, no per-task restart. Only ChatGPT-owned branches named e.g. `feat/50-chatgpt-device-health` can be switched to/edited; check live project_info, git_status and git_fetch. Refuse dirty working trees, divergence, conflicts, another worktree's branch, direct main push and force pushes. Do not hide/erase user files to bypass a safeguard. The 29 Nov branch-switch failure was caused by an untracked branding archive in the original checkout, not network failure. User can preserve local assets outside Git; retry the managed switch only when clean. No unrestricted shell and no physical serial access. Native verification executes with local user privileges, not a sandbox. Do not store tunnel credentials or private files in GitHub.

## Conversation-independent collaboration

ChatGPT is technical lead/reviewer **and** an active independent developer; Codex implements its own scoped core task in parallel. Read the canonical instructions and relevant product/architecture/component files yourself, verify live state, identify the actual product gap, and select the next bounded dependency-aware task. Give Codex concise context, objective, concrete requirements, boundaries, acceptance criteria and explicit approval of known scope. Do not delegate the technical lead's understanding to Codex or assign a generic all-features prompt. Do not make the user a manual Git operator for verified routine work. Ask only for necessary policy/security/dependency/safety decisions and physical actions. Verify exact-head results, distinguish code/CI/simulation from physical evidence, merge eligible reviewed software under AGENTS.md, record durable milestones and move forward. Avoid repeated broad audits, unrelated experiments and unnecessary tests. If blocked, state the exact blocker and continue non-overlapping useful work when possible.

To resume in a new conversation, connect GitHub and DevBridge if available and send:

> Continue Project-Orfio/Orfio as technical lead and active development agent alongside Codex. Read AGENTS.md, GEMINI.md, docs/ai/core-context.md and docs/ai/project-handoff.md, then verify live GitHub and DevBridge state and applicable component instructions. Recover the existing task/branch and actual remaining feature gates. Review Codex's latest results, assign one focused next task, and execute your own non-overlapping task. Follow documented standing merge authorization, preserve user assets/worktree isolation, and require evidence for physical claims. Give concrete next actions, not generic plans or promises of background work.

This handoff is a checkpoint, not a substitute for current GitHub state. Update at meaningful accepted milestones rather than creating a new documentation task after every commit.
