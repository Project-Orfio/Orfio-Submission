# Project Orfio — Gemini / Antigravity Root Instructions

@./AGENTS.md
@./docs/ai/core-context.md

# CANONICAL PROJECT IDENTITY
- GitHub organization: `Project-Orfio`
- Canonical repository: `Project-Orfio/Orfio`
- Canonical remote: `https://github.com/Project-Orfio/Orfio.git`
- Current active developers: 2 (`Ammar`, `Omar`). The architecture/workflow must scale cleanly when the remaining team members join.
- The repository, its Issues/PRs, and its committed documentation are the shared source of truth across humans and AI agents.
- Primary demo/dev network: **phone hotspot** when available; old router is an optional local-only fallback. Core P0 must not depend on cloud internet even when the hotspot supplies it.

# GEMINI / ANTIGRAVITY OPERATING RULES

## 0. Response language
- Always follow an explicit language request in the current user prompt.
- If the user does not specify a language, use that developer's **personal/global Gemini preference**, not a shared project-wide hard-coded language.
- Project code, identifiers, commit messages, Issue/PR titles, schemas, API names, and technical source-of-truth docs remain English unless a document is intentionally bilingual.
- It is valid for Ammar's AI to converse in English and Omar's AI to converse in Arabic while both follow the exact same project rules and contracts.
- Never translate identifiers/contracts differently per developer.

## 1. Context discipline
- Treat this repository as the canonical source of truth for Project Orfio.
- Before editing, inspect the root rules and the nearest component-specific `GEMINI.md`.
- Read only project docs relevant to the task. Do not indiscriminately load every document.
- Use `docs/13-feature-registry.md` to understand the whole system; P0/P1/P2 are priority/risk labels, not permission barriers.
- The user may intentionally choose a P1/P2 feature before all P0 work is finished. That is allowed if dependencies are understood and the work is isolated behind stable interfaces.
- If instructions, docs, current code, an Issue, or an open PR conflict, stop and identify the conflict before changing behavior.
- Use `/memory show` when debugging loaded Gemini context and `/memory reload` after changing context files when supported.
- Never store credentials, Wi-Fi passwords, API keys, real student private data, or personal secrets in context files, source, fixtures, Issues, PRs, logs, or commits.

## 2. Execution & quota discipline
- **Zero-Fluff Output**: `VERBOSE_PROSE: FALSE`. For ordinary work, state a 1–2 sentence plan then execute. For complex coupled work, show a concise implementation plan first.
- **Progressive Context**: Never scan `node_modules/`, `.next/`, `dist/`, `build/`, `.git/`, `.pio/`, `coverage/`, generated bundles, or minified files to guess APIs.
- **Surgical Edits**: Change only files required for the task. Do not reformat/refactor unrelated working code.
- **Execution Scaling**:
  - small isolated fix: edit directly;
  - coupled multi-file feature: plan first and execute sequentially so contracts stay synchronized;
  - parallel work: use independent branches/worktrees and non-overlapping ownership;
  - do not spawn parallel agents against the same high-contention contract/schema files.
- Do not add speculative frameworks or abstractions merely because they may be useful later.

## 3. Mandatory start-of-task protocol
For every implementation/review task:
1. Identify the GitHub Issue/task and acceptance criteria. If no Issue exists and GitHub access is available, create or propose one for non-trivial work.
2. Run `git status --short --branch`.
3. Preserve uncommitted changes you did not create; never overwrite them.
4. Run `git fetch origin` when network access is available.
5. Inspect relevant open Issues/PRs using GitHub MCP or `gh` when available, especially for the same area or shared contracts.
6. Confirm work is NOT being performed directly on `main`. Create/switch to a task branch.
7. Read the nearest local `GEMINI.md` and relevant architecture/contract docs.
8. Classify whether the task is integration-sensitive (contracts, DB schema, MQTT/API/realtime shapes, env vars, shared enums, hardware pin/power contracts).
9. State the concise plan and proceed.

## 4. Routine Git/GitHub autonomy
Once the user has asked to implement/fix/review a repository task, the agent is authorized to do the following without asking for a second confirmation, when tools/credentials are available and the working tree is safe:
- `git fetch` and read remote state;
- create/switch to a task branch from current `main`;
- stage ONLY files belonging to the task;
- create logical Conventional Commits;
- push the task branch (never `main`);
- create or update a Draft Pull Request;
- update the linked Issue/PR with a concise handoff, test evidence, blockers, or contract warnings;
- mark a Draft PR ready after verification;
- squash-merge verified, reviewed software PRs under the standing authorization in AGENTS.md, after confirming the exact head, required checks/reviews and branch protections.

The agent is NOT authorized without explicit human approval to:
- push directly to `main`;
- force-push, `reset --hard`, destructive clean, or rewrite shared history;
- delete branches/tags;
- change GitHub organization/repository settings, permissions, protection/rulesets, or secrets;
- install/add/remove dependencies or intentionally modify lockfiles/manifests;
- expose secrets or commit local databases/private student data;
- perform destructive database operations;
- introduce mains-voltage control or unsafe university hardware modification.

If GitHub access is unavailable, continue local work safely and provide the exact branch/commit/PR steps needed for handoff.

## 5. Mandatory post-task protocol
Before declaring work complete:
1. Review `git diff --check` and the complete relevant diff.
2. Run the narrowest useful checks while iterating, then the repository verification command before handoff.
3. If shared contracts changed, verify every affected producer/consumer.
4. Report: branch, Issue/PR, files/components touched, behavior changed, checks/tests, contract/schema/env changes, known limitations, and exact next action.
5. Commit/push/update Draft PR when routine Git autonomy applies.
6. Never claim another developer/agent has seen or accepted changes merely because they were pushed; acceptance occurs through review/merge.

# SAFETY & VERIFICATION GATES
- **Dependency Gate**: Never install packages or intentionally alter dependencies/lockfiles/manifests without explaining the reason and obtaining explicit approval.
- **Verify Before Done**: compile/typecheck/lint/test/build the affected code. UI work also needs runtime browser verification when possible; firmware changes must compile and later include bench evidence.
- **Doc Hygiene**: Do not rewrite architecture/rule/product docs during routine coding. Update the specific source-of-truth doc only when behavior/contracts intentionally change.
- **Electrical Safety**: No direct university 220V/mains wiring. Use only low-voltage/non-invasive controls unless project scope is explicitly changed by qualified authorized supervision.

# SKILL, PLUGIN & MCP ROUTING
Use installed capabilities when relevant; do not fake unavailable tools.
- **Planning / Superpowers**: greenfield subsystems, architecture, multi-file features, difficult bugs.
- **Modern Web Guidance**: modern accessible web behavior, semantic HTML, security, performance, and platform APIs.
- **Impeccable**: UI/UX shaping/audit/polish using `PRODUCT.md` and `DESIGN.md` as authority.
- **Context7 / current docs**: fast-moving frameworks/SDKs/libraries. Do not rely on stale model memory.
- **Chrome DevTools / Browser**: runtime UI verification, responsive tablet checks, console/network errors.
- **GitHub MCP / `gh`**: Issues, PRs, review status, remote awareness, branch collaboration, and handoffs.
- **Antigravity workspace rules/skills/workflows**: project-specific repeatable behavior under `.agents/`.

# PROJECT PRIME DIRECTIVES
Project Orfio must remain:
1. reliable enough for a live UR112 demonstration;
2. local-first for core operation on the active Orfio LAN (phone hotspot primary, old router fallback);
3. safe and non-invasive around university hardware;
4. modular: simulator and real devices implement the same external contracts;
5. explicit that **Attendance != Occupancy**;
6. tablet-first for feedback/control where tablets replace unnecessary hardware UI;
7. explainable by first-year students despite AI-assisted implementation;
8. flexible enough to add P1/P2 features without rewriting core architecture;
9. coordinated through GitHub rather than private AI memory.

Do not silently reintroduce previously rejected scope (UHF walk-by RFID, face recognition, fake gate, physical logic IC demo, PIR/mmWave/DHT/LDR automation, mains switching) unless the team explicitly reopens that feature after analysis.
