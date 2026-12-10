# 09 — Team Git/GitHub Workflow

## Canonical remote
`https://github.com/Project-Orfio/Orfio.git`

Git is not Google Docs. Each developer has a local clone. Shared visibility happens through GitHub after commits/pushes; accepted shared state happens after PR review/merge to `main`.

## Current two-developer model
The normal loop is:
- Developer A owns Issue/branch/implementation.
- Developer B reviews the PR.
- Next task can reverse roles.
- Both can work simultaneously on different Issues/branches.

When more teammates join, the exact same model scales: one owner per task, reviewers as appropriate.

## One-time local setup
```bash
git clone https://github.com/Project-Orfio/Orfio.git
cd Orfio
git status
```
Use a stable folder such as `C:\Projects\Orfio`, not a temporary `.gemini/.../scratch` location.

Configure identity if needed:
```bash
git config user.name "Your Name"
git config user.email "your-github-email"
```

## Every new task
### 1. Issue / ownership
Use a GitHub Issue for non-trivial work. Assign one primary owner. Put acceptance criteria and dependencies in the Issue.

### 2. Synchronize accepted state
```bash
git switch main
git fetch origin
git pull --ff-only origin main
```

### 3. Create a branch
```bash
git switch -c feat/12-door-status-ui
```

### 4. Work + checkpoint
Commit logical checkpoints. The AI may do this automatically for its authorized task.

```bash
git add <only-task-files>
git commit -m "feat: implement door status state rendering"
git push -u origin feat/12-door-status-ui
```

### 5. Draft PR early
For work that lasts more than a short session, open a Draft PR early. This is the strongest simple signal to the other developer/AI that this area is active.

### 6. Staying current
Before final review or after a dependency/contract PR merges:
```bash
git fetch origin
git merge origin/main
```
Resolve conflicts intentionally and rerun checks.

Default team policy avoids rebasing already-shared branches, reducing force-push mistakes for a student team.

### 7. Review + merge
- PR targets `main`.
- CI/checks green.
- other active developer reviews integration-sensitive work.
- The project owner authorizes agents to squash-merge reviewed software on the exact verified head when GitHub protections, required checks and required reviews permit it. Respect task-specific and hardware gates.
- preferred merge method: **Squash and merge**.

### 8. Refresh local accepted state
```bash
git switch main
git pull --ff-only origin main
```

## Night/morning example
Friend works at night and pushes a Draft PR. Your workspace does **not** automatically change.
- You can see/review their PR immediately on GitHub.
- If it merges to `main`, you get it next time you pull `main`.
- If your active branch depends on it, fetch/merge updated `main` into your branch.

## What the AI may automate
For an implementation task, an agent may fetch, branch, commit, push its feature branch, open/update Draft PR, and post handoff comments when credentials/tools are available.
Follow AGENTS.md for squash-merge eligibility. Direct pushes to main, force pushes, branch deletion, settings changes, and adding dependencies retain their respective gates.

## Same-time parallel work
Good parallel split examples:
- server/core vs web UI;
- simulator vs UI;
- gate firmware vs hall firmware;
- tests/docs vs implementation.

Bad parallel split:
- both independently editing shared contract enums/topics;
- both creating migrations for the same schema change;
- two agents in the same working directory/branch.

## Shared contract handshake
For integration-sensitive change:
1. create/claim Issue;
2. open focused contract PR;
3. notify dependent PRs/Issues;
4. merge accepted contract change first when practical;
5. dependent branches fetch/merge `main` and continue.

## Multiple AI agents on one machine
Use different branches **and Git worktrees**:
```bash
git worktree add ../orfio-door -b feat/12-door-ui main
git worktree add ../orfio-server -b feat/13-server-core main
```
Open each worktree as a different Antigravity or Codex workspace/session.
Never point simultaneous editing agents at the same working directory.
Task state lives in Git/GitHub: switching between Antigravity and Codex on a task branch is fully supported and does not require creating a new branch.

## GitHub settings recommended
If available for the repository/plan:
- protect `main`;
- require PR before merge;
- require status checks when CI exists;
- block force pushes/deletion;
- with two active developers, consider requiring one review for integration-sensitive work.

Do not make rules so strict that both students are locked out during an urgent demo fix; keep a documented human fallback.
