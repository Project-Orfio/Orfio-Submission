# Sync and start an Orfio task

Given a requested task:
1. Read root `GEMINI.md`, `AGENTS.md`, and nearest component instructions.
2. Inspect `git status --short --branch`.
3. Fetch `origin`; update local `main` with fast-forward only when safe.
4. Inspect the linked GitHub Issue and overlapping open PRs.
5. Identify integration-sensitive files/contracts.
6. Create/switch to a dedicated branch using the Issue number.
7. State acceptance criteria and a concise plan.
8. Execute only the assigned scope.
9. For substantial work, publish/update a Draft PR early.
