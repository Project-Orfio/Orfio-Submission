# 14 — Antigravity + GitHub Setup Guide

## A. GitHub organization/repository
Canonical repo: `Project-Orfio/Orfio`.

### Recommended organization/repo setup
- Both active developers are members/collaborators with write access.
- `main` is default.
- Prefer Squash Merge.
- If available, protect `main`: PR required, no force push/delete, CI required once CI exists.
- With only two active devs, each normally reviews the other's integration-sensitive PR.
- Later, optionally create an org team such as `core-devs` and use CODEOWNERS.

### GitHub AI connector access
Each developer's AI/GitHub integration must itself have access to the **organization repository**, not only the developer's personal account. If the tool sees only personal repositories, authorize/install the GitHub integration for `Project-Orfio` and grant access to `Orfio`.

## B. Each Windows machine
The base setup is the same for Ammar and Omar. Personal Git identity, GitHub login, response-language preference, and assigned task/branch differ. See `docs/18-network-and-personal-preferences.md`.

Choose a stable folder, e.g.:
```text
C:\Projects\Orfio
```

Clone:
```bash
git clone https://github.com/Project-Orfio/Orfio.git C:\Projects\Orfio
cd C:\Projects\Orfio
```

Check identity:
```bash
git config user.name
git config user.email
```
Set them if missing.

Do not use `C:\Users\...\.gemini\...\scratch\...` as the permanent canonical clone.

## C. Open in Antigravity or OpenAI Codex
1. Open your chosen AI environment (Antigravity or OpenAI Codex).
2. Open **the repository root** `C:\Projects\Orfio` as the workspace.
3. Confirm root `AGENTS.md`, `GEMINI.md`, `.agents/`, and `docs/` are visible:
   - **OpenAI Codex**: natively loads `AGENTS.md`, which explicitly bridges to root `GEMINI.md`, `docs/ai/core-context.md`, and component rules.
   - **Antigravity**: natively loads `GEMINI.md`, which imports `AGENTS.md` and `docs/ai/core-context.md`.
4. Ask the agent: `Show the active Project Orfio rules and summarize the repository architecture without changing files.`
5. If using Gemini memory commands, verify context with `/memory show` when available.

## D. Workspace rules/skills/workflows
Project-scoped Antigravity assets live under `.agents/` and are committed to Git, so both machines receive the same behavior after pulling.

Useful checks:
- Ask: `What Orfio workspace skills are available?`
- Use the start/finish workflows if available in your Antigravity version.
- Root rules remain the canonical project policy even if a specific Antigravity feature is unavailable.

## E. GitHub MCP / integration
In each developer's Antigravity installation, connect a GitHub MCP/integration capable of reading/writing Issues/PRs for `Project-Orfio/Orfio`, or use authenticated GitHub CLI (`gh`) as fallback.

Verify with a harmless read request:
`List open Issues and Pull Requests in Project-Orfio/Orfio.`

If it cannot see the org repo, fix GitHub organization authorization before relying on automatic PR/Issue coordination.

## F. Daily start
```bash
git switch main
git fetch origin
git pull --ff-only origin main
```
Then ask the AI to inspect the chosen Issue and create a dedicated branch.

## G. Daily finish
Agent should:
- run checks;
- commit scoped work;
- push task branch;
- create/update Draft PR;
- post handoff notes.
Verified software squash merges may be agent-managed under AGENTS.md.

## H. Two developers at the same time
Developer A can work `feat/12-server-core`; Developer B can work `feat/13-door-ui` simultaneously.
Each AI uses GitHub to see the other's Draft PR and does not edit the same high-contention contract independently.

## I. After teammate merge
Your local workspace does not auto-update by itself. Pull the merged `main`:
```bash
git switch main
git pull --ff-only origin main
```
For an active feature branch that depends on the new change:
```bash
git switch <your-branch>
git fetch origin
git merge origin/main
```

## J. Network mode
Phone hotspot is the preferred combined Orfio LAN + internet path after passing the peer-traffic preflight. Old router + phone USB tether is the fallback. See `docs/18-network-and-personal-preferences.md`.
