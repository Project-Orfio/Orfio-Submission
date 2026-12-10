# 19 — Two-Developer Daily Playbook (Ammar + Omar)

The setup is almost identical on both machines. Differences are only:
- each person uses their own GitHub account/credentials;
- each person sets their own Git name/email;
- each person may choose OpenAI Codex or Antigravity/Gemini independently and switch at will;
- Ammar defaults AI responses to English; Omar defaults to Arabic;
- each owns a different Issue/branch at a given time.

### AI client switching during a task
The Git branch, Issue, and PR anchor task state, not the AI client. If either developer switches from Antigravity to Codex (or vice versa):
1. keep the current branch; do not create a new branch or duplicate Issue;
2. the incoming agent reads `AGENTS.md` / `GEMINI.md`, inspects `git status` and recent commits, and continues the task.

## Start of a work session
Both developers:
```bash
git switch main
git fetch origin
git pull --ff-only origin main
```
Then ask the AI to inspect open Issues/PRs and the chosen task.

## Example parallel day
Ammar:
- claims Issue #12 `attendance engine`;
- works on `feat/12-attendance-engine`;
- pushes commits/Draft PR.

Omar:
- claims Issue #13 `door tablet UI`;
- works on `feat/13-door-ui`;
- pushes commits/Draft PR.

They do not need to wait for each other unless one task changes a shared contract required by the other.

## If Ammar changes a shared contract
1. Ammar marks PR `integration-sensitive` and explains the contract delta.
2. Omar pauses only the dependent part of his work.
3. Contract PR is reviewed/merged.
4. Omar syncs:
```bash
git fetch origin
git merge origin/main
```
5. Omar continues against the accepted contract.

## End of session
Each agent should:
- verify changes;
- commit;
- push its task branch;
- create/update Draft PR;
- write handoff notes.

Verified software squash merges may be agent-managed under AGENTS.md.

## When the other person worked while you were offline
Their pushed branch/PR is visible immediately on GitHub. Their merged code reaches your local workspace only after you pull/merge. There is no silent live overwrite.

## If both want to work on unrelated P1 work early
Allowed. Example:
- Ammar prototypes voice tool-calling against a mocked `HallCommandService`;
- Omar builds IR command storage UI against a mocked hall adapter.

Both remain isolated behind existing interfaces until hardware/dependencies are ready. Priority labels do not prohibit this work.
