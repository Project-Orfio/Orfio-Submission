# 10 — AI Collaboration & Handoff Protocol

## What “AI agents communicate” means in this project
Agents do not have telepathy and cannot see another machine's private prompt, local edits, or unpushed branch. Their shared communication layer is **GitHub**.

### Shared coordination objects
- **Issue**: requirement, owner, acceptance criteria, blockers.
- **Draft PR**: “I am actively working here”; visible code progress.
- **Commit**: durable checkpoint.
- **Issue/PR comment**: handoff, blocker, contract warning, test evidence.
- **PR review**: acceptance/requested changes.
- **Merged main**: accepted project state.

## Agent start-of-task synchronization
When GitHub access exists, an agent should:
1. fetch remote refs;
2. inspect its Issue;
3. inspect open PRs in the same area;
4. check whether shared contracts changed;
5. create/use a dedicated task branch;
6. publish a Draft PR early for substantial work.

## Agent end-of-session handoff
An agent should update the PR/Issue with concise structured notes:
- branch + PR;
- what changed;
- files/components;
- checks/tests and results;
- shared contract/schema/env changes;
- blockers/known limitations;
- what the other developer should pull/review next.

Do not create a constantly edited `ACTIVE_WORK.md`; Issues/PRs already solve this without creating a merge-conflict hotspot.

## Cross-agent dependency notification
If Agent A changes an interface Agent B depends on, Agent A must:
- mark the PR `integration-sensitive` in body/comment;
- explain old→new shape;
- comment/link the dependent Issue/PR if known;
- not assume B has adapted until B syncs and verifies.

## Reviewer pattern
For important work:
- implementation agent produces the change;
- second developer/agent reviews the PR against acceptance criteria and contracts;
- software squash merges follow the standing authorization and exact-head review requirements in AGENTS.md.

## Stale-context rule
An agent must sync before continuing when `main` has changed an interface it consumes. Do not continue a long implementation against an obsolete contract.

## AI client neutrality & switching

### The AI client does not own the task
The Git branch, Issue, PR, commits, and repository files define task state. The AI client (Antigravity, OpenAI Codex, ChatGPT) does not.

This allows complete flexibility across developers and work sessions:
- **Codex today, Antigravity tomorrow**:
  1. Codex works on `feat/12-attendance-engine`, commits, and pushes.
  2. Later, Antigravity opens the *same* repository workspace, inspects the existing branch/Issue/PR, and continues `feat/12-attendance-engine`.
  3. No new branch is created merely because the AI client changed.
  4. The reverse direction (Antigravity → Codex) is equally valid.
- **Different developers using different clients**:
  - Ammar: OpenAI Codex → `feat/12-attendance-engine`
  - Omar: Antigravity → `feat/13-door-ui`
  Both work simultaneously without friction because each works on an independent branch/clone.
- **Physical working directory isolation**:
  - **Same computer**: Never point two coding agents simultaneously at the same working directory. If running parallel agents on one machine, use separate Git worktrees on separate branches.
  - **Separate computers**: Standard independent clones and branches provide complete isolation.

## New-conversation & cross-session continuity

A new AI conversation must not assume a task is new. When an agent starts or resumes a session:
1. Inspect the current branch: `git status --short --branch`, `git branch -a`.
2. Inspect recent commits: `git log -n 5 --oneline`.
3. Check open/linked GitHub Issues and PRs via `gh` or GitHub integration.
4. Check remote state: `git fetch origin`.
5. Review relevant acceptance criteria and component instructions.
6. Continue on the existing task branch when appropriate.
7. Never create duplicate Issues or branches just because the conversation restarted or context was cleared.

## Capability & tool routing across AI clients

Instructions in `GEMINI.md` specify high-level capabilities (Superpowers/planning, Modern Web Guidance, Impeccable, Context7/current docs, Chrome DevTools/browser verification, GitHub MCP/`gh`, repository skills/workflows).
- Agents running under Gemini/Antigravity use their configured MCP servers, plugins, and skills.
- Agents running under OpenAI Codex or other environments must treat these requirements functionally:
  - use equivalent tools, plugins, or CLIs when available (e.g. `gh` CLI for GitHub operations, live browser/DevTools for UI verification, current documentation search tools for library APIs);
  - apply the substantive principles (e.g. step-by-step planning, accessible HTML, university UI styling) even if specific branded plugins are not present;
  - never fake tool outputs if an integration is unavailable;
  - never fail a task simply because an optional vendor-specific plugin is not installed.

## AI limitations
Agents may still:
- misunderstand physical hardware;
- hallucinate APIs or component capabilities;
- miss work that is local/unpushed;
- produce individually green branches that conflict logically when combined;
- accidentally over-scope/refactor unless constrained;
- be wrong about current library APIs without docs.

Therefore contracts, tests, PR review, real hardware verification, Context7/current docs, and human ownership remain mandatory.
