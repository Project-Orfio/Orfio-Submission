# Project Orfio — Quick Start (Ammar + Omar)

Canonical repo: `https://github.com/Project-Orfio/Orfio`

## Same setup on both machines
Yes: both developers use the same repository files, architecture, Git workflow, dependencies, Antigravity or Codex workspace, and AI rules. Only Git identity, GitHub login, personal response language, and current Issue/branch differ. Either developer can use Antigravity or OpenAI Codex interchangeably.

## 1. GitHub access
- Both developers need write access to `Project-Orfio/Orfio`.
- Each developer's GitHub AI/MCP integration must also be authorized for the organization/repository.
- Humans keep merge authority; agents may prepare/push task branches and Draft PRs.

## 2. Clone to a stable folder
On **each** machine:
```bash
git clone https://github.com/Project-Orfio/Orfio.git C:\Projects\Orfio
cd C:\Projects\Orfio
```
Configure each person's own Git identity if needed:
```bash
git config user.name
git config user.email
```

## 3. Personal AI language (different on each machine)
Do **not** change the shared repo to switch language.
- Ammar: put the English-default snippet from `docs/18-network-and-personal-preferences.md` in his user-level `~/.gemini/GEMINI.md`.
- Omar: put the Arabic-default snippet there on his machine.
- Explicit language in a prompt always overrides the default.

## 4. Open Antigravity or OpenAI Codex
Open `C:\Projects\Orfio` itself as the workspace.
- **Under OpenAI Codex**: Codex automatically discovers `AGENTS.md` at root, which instructs it to load root `GEMINI.md`, `docs/ai/core-context.md`, and relevant component `AGENTS.md` / `GEMINI.md` files.
- **Under Gemini / Antigravity**: Antigravity loads `GEMINI.md` at root, which imports `AGENTS.md` and `docs/ai/core-context.md`.
- Both developers can use either tool and switch at any time on the same Git branch.

First prompt (works in both clients):
> Read root AGENTS.md, root GEMINI.md, architecture, feature registry, Git workflow, network/preferences doc, and open GitHub work. Do not change files. Summarize current state and recommend three safe independent tasks.

In Antigravity, verify loaded context with `/memory show` (or equivalent available context inspector).

## 5. Network for development/demo
Preferred: **phone hotspot**. Connect laptop(s), tablets, Gate ESP32, and Hall ESP32 to the same hotspot. Mobile data supplies cloud internet. Run the preflight in `docs/18-network-and-personal-preferences.md` once; some hotspot implementations may restrict peer-to-peer clients.

Fallback if peer traffic fails: old router as Orfio LAN + phone USB tether to the server laptop for internet. No upstream home-router LAN cable is required.

## 6. Daily Git start
```bash
git switch main
git fetch origin
git pull --ff-only origin main
```
Claim one concrete GitHub Issue each, then let the AI create a task branch.

## 7. Parallel work
Example:
- Ammar -> `feat/12-attendance-engine`
- Omar -> `feat/13-door-ui`

Agents may commit/push their own branch and maintain a Draft PR. They must inspect GitHub before work and avoid independently redesigning shared contracts.

## 8. Get teammate's accepted work
After their PR is merged:
```bash
git switch main
git pull --ff-only origin main
```
On an active dependent branch:
```bash
git fetch origin
git merge origin/main
```
Git is deliberate synchronization, not Google-Docs live file editing.

## 9. Hardware later
Software first uses `tools/device-simulator`. Real ESP32 nodes implement the same contract. Server/UI must not be rewritten just because hardware arrives.

## 10. Human merge gate
Agents: inspect -> branch -> code -> test -> commit -> push branch -> Draft PR -> handoff.
Humans: review -> approve -> merge.

See `docs/19-two-developer-daily-playbook.md` for the exact two-person routine.
