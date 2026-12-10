# Project Orfio — Universal Agent Rules

This file is model-agnostic. OpenAI Codex natively discovers this file as its repository entry point. Gemini/Antigravity imports it from `GEMINI.md`. All coding agents must follow these shared instructions.

## Mandatory shared instruction loading

Before planning, reviewing, implementing, debugging, or modifying Project Orfio, all coding agents — including OpenAI Codex — must:
1. Read the root `GEMINI.md` in full.
2. Read `docs/ai/core-context.md` and `docs/ai/project-handoff.md` (verify live GitHub state before relying on the checkpoint).
3. Determine which project component(s) the task affects.
4. Before modifying a component, read the nearest applicable component-specific `GEMINI.md` (and component `AGENTS.md` bridge if present).
5. Treat model-independent project rules found in those files as binding project instructions in addition to `AGENTS.md`.

Gemini/Antigravity-specific syntax, commands, or tool names must only be executed when supported by the current agent environment. If an exact capability is unavailable, use the closest safe equivalent when appropriate and never pretend an unavailable tool was used.

## Capability and tool routing (provider-neutral)

Root `GEMINI.md` defines detailed skill/plugin/tool routing. All agents — including OpenAI Codex — must interpret these as functional capability requirements rather than tool names exclusive to one provider:
- **Superpowers / planning workflows**: Use structured step-by-step planning and verification before touching code on complex tasks.
- **Modern Web Guidance**: Use modern accessible HTML/CSS/platform standards; avoid obsolete patterns.
- **Impeccable**: Follow `PRODUCT.md` and `DESIGN.md` for university-grade UI typography, hierarchy, and tablet usability.
- **Context7 / current documentation**: For fast-moving SDKs and libraries, query up-to-date documentation rather than relying on stale training weights.
- **Chrome DevTools / browser / runtime verification**: Perform browser/runtime checks for UI and responsive tablet layouts where practical.
- **GitHub MCP / GitHub integration / `gh`**: Interact with Issues, PRs, and reviews using available GitHub integrations, MCP tools, or the authenticated `gh` CLI.
- **Repository-local skills/workflows**: Leverage scripts, skills, and workflows under `.agents/` when supported.

Rules:
- If the same named plugin/skill/capability is installed and available in the current environment (e.g. Codex or Antigravity), use it when relevant.
- If the agent environment has an equivalent capability under a different integration or tool name, use the equivalent.
- If a capability is unavailable, do not fake its use.
- Do not fail normal project work merely because an optional provider-specific plugin is unavailable.
- For current framework/library APIs, prefer current documentation tooling when available rather than guessing from stale model memory.
- For GitHub work, prefer an available GitHub integration/plugin/MCP; otherwise use `gh` or safe Git commands where applicable.
- Runtime UI work should use available browser/devtools verification when practical.
- Preserve existing dependency/security/approval rules regardless of which AI client is being used.

## Canonical project
- Organization: `Project-Orfio`
- Repository: `Project-Orfio/Orfio`
- Main branch: `main`
- Current active development team: 2 developers (`Ammar`, `Omar`), expanding later to the full project team.
- GitHub Issues/PRs/commits are the coordination channel between humans and AI agents.
- Network transport is not hard-coded to one access point: phone hotspot is the preferred combined LAN+internet mode; the old router is an optional local-only fallback.


## Language behavior
- Conversational response language is a **per-developer preference**, not a repository architecture rule.
- Explicit user request wins for the current interaction. Otherwise use the developer's global/local AI preference.
- Shared code, identifiers, schemas, topic names, commit messages, Issue/PR titles, and canonical technical docs stay English to prevent bilingual contract drift.
- Arabic explanations/comments may be used when requested, but never duplicate or fork machine-readable contracts by language.

## Team reality
Do not hard-code ownership to exactly two people. Today, two technical developers can own most software/firmware work; later team members may take QA, hardware, docs, testing, bounded features, and review. Every task still has exactly one primary owner/branch.

## Non-negotiable domain invariants
1. **Attendance and occupancy are different state.**
2. RFID is tap/near-tap identification, not walk-by pocket detection.
3. RFID scan alone never proves physical entry.
4. Physical S1→S2 or S2→S1 passage can exist without known identity.
5. P0 exit does not require RFID; it changes occupancy. Exact exit identity is optional future scope.
6. `entryPolicy` and `attendancePolicy` remain separate.
7. Door tablet is the primary feedback surface.
8. Server is authoritative for lecture state, student mapping, attendance credit, persisted occupancy, policy, audit, and reports.
9. Gate firmware reports physical/device facts and does not decide course attendance policy.
10. Hall firmware executes validated structured actuator commands; natural-language AI never talks directly to GPIO.
11. Core operation must not require cloud internet; optional cloud AI may degrade gracefully.

## Architecture boundaries
- `apps/web`: browser/tablet UI; no direct SQLite/MQTT/GPIO access.
- `apps/server`: HTTP/realtime orchestration, device gateway, policy/services, reports.
- `packages/contracts`: runtime schemas/types/constants shared between software components; no I/O/business side effects.
- `packages/core`: pure domain behavior/state transitions; no network/database/UI/hardware dependencies.
- `packages/db`: SQLite schema/migrations/repositories.
- `packages/device-protocol`: optional generated/portable protocol artifacts if needed later; do not create until justified.
- `tools/device-simulator`: same device contract as firmware.
- `firmware/gate-node`: RFID + S1/S2 sensor acquisition/direction + transport.
- `firmware/hall-node`: verified actuators/IR + transport/acks.
- `apps/server/modules/assistant` or equivalent: optional voice/tool layer that calls existing server commands, never hardware directly.

## Feature-priority semantics
P0/P1/P2 are **priority/risk labels**, not strict chronological locks.
- An explicitly requested P1/P2 feature may be developed early.
- The agent must identify prerequisites and keep unfinished/optional features behind clean interfaces/feature flags or unavailable UI states.
- Optional work must not destabilize working core flows.
- See `docs/13-feature-registry.md`.

## Integration-sensitive Contract Change Gate
High-contention shared surfaces:
- `packages/contracts/**`
- DB schema/migrations
- MQTT topic names/payloads
- public HTTP/realtime shapes
- policy/status enums
- environment variable names
- hardware pin/power/protocol assumptions shared across modules

When changing one:
1. inspect overlapping Issues/PRs;
2. keep change minimal and explicit;
3. update the source-of-truth doc;
4. update/verify all known consumers in the same PR when practical;
5. flag the PR/handoff as `integration-sensitive`;
6. notify dependent work through the linked Issue/PR comment;
7. prefer merging the contract change before dependent branches diverge further.

## Parallel-work rules
- One task = one primary owner = one branch.
- Different humans/agents may work at the same time.
- Prefer non-overlapping module ownership.
- Never have two agents intentionally modify the same high-contention interface independently.
- Never “clean up” another task's files while touching your own scope.
- Preserve uncommitted changes you did not create.
- Sync from `main` when an upstream contract you consume changes.
- Passing tests on isolated branches does not prove combined integration; verify again after integration.

## Branch naming
Short-lived branches from current `main`:
- `feat/<issue>-<slug>`
- `fix/<issue>-<slug>`
- `firmware/<issue>-<slug>`
- `docs/<issue>-<slug>`
- `test/<issue>-<slug>`
- `refactor/<issue>-<slug>`

Examples:
- `feat/12-door-status-ui`
- `feat/13-attendance-engine`
- `firmware/21-gate-sensors`

No long-lived `develop`, personal-main, or frontend/backend integration branches. `main` is the accepted shared state.

## Commit rules
Use atomic Conventional Commits:
- `feat:` `fix:` `test:` `docs:` `refactor:` `build:` `chore:`
Describe behavior and reason. Avoid meaningless messages like “AI changes” or “updates”.

## Pull request rules
Every non-trivial feature/fix should use a PR:
- link Issue (`Closes #N` when appropriate);
- scope/behavior summary;
- checks/test results;
- screenshots for UI;
- firmware compile/bench evidence for hardware work;
- contract/schema/env/hardware-interface changes called out;
- known limitations and follow-up.

With two active developers, the normal pattern is simple: one implements, the other reviews. Use **Squash and merge** for verified, reviewed software. The project owner grants agents standing authorization to squash-merge software PRs after reviewing the exact head and confirming that required checks and reviews pass, branch protections permit the merge, and blocking findings are resolved. Honor narrower task instructions and hardware acceptance gates. Never bypass protections or push directly to main.

## AI-to-AI communication rule
AI agents on separate machines cannot directly read each other's private chats, local uncommitted files, or unpushed branches. They communicate indirectly through shared GitHub state:
- Issue assignment/body/comments = task ownership/requirements;
- Draft PR = work-in-progress visibility;
- commits = durable implementation checkpoints;
- PR comments/reviews = decisions, blockers, requested changes;
- merged `main` = accepted shared state.

An agent must never claim another agent “knows” something unless that information is in GitHub/committed docs or explicitly supplied by the user.

## AI client neutrality & session continuity

### The AI client does not own the task
The Git branch, Issue, PR, commits, and repository files define task state. The AI client (Antigravity, OpenAI Codex, ChatGPT) does not.
- Ammar may use Codex today and Antigravity tomorrow on the same branch.
- Omar may use Antigravity or Codex independently.
- Ammar and Omar may use different AI clients simultaneously on separate branches.
- Switching AI clients in the middle of a feature does **not** require creating a new branch or duplicate Issue. Continue on the existing branch.

### New-conversation continuity
A new AI conversation must not assume a task is new. When asked to continue work:
1. Inspect the current branch (`git status`, `git branch -a`).
2. Review recent commits (`git log -n 5`).
3. Check linked/open GitHub Issues and PRs via `gh` or GitHub integration.
4. Check remote state (`git fetch origin`).
5. Review relevant acceptance criteria and component instructions.
6. Continue on the existing task branch; never create duplicate Issues or branches just because the conversation context restarted.

### Working directory isolation
- **Same physical computer**: Never run two coding agents against the same working directory simultaneously. Use separate Git worktrees on separate branches.
- **Separate computers**: Standard independent clones and task branches provide complete isolation.

## Data/privacy
Only synthetic/demo students belong in the repository. Never commit real student records, private IDs/photos, API keys, tokens, Wi-Fi credentials, `.env`, or local DB files.
