# Verify and hand off an Orfio task

1. Review complete relevant diff and run `git diff --check`.
2. Run relevant tests/typecheck/lint/build/firmware compile.
3. Check no secrets, `.env`, local DB, or unrelated files are staged.
4. Create logical Conventional Commit(s) if needed.
5. Push only the task branch.
6. Create/update Draft PR or mark ready when genuinely ready.
7. Post structured handoff: behavior, files, checks, contract changes, limitations, blockers, next action.
8. Apply AGENTS.md for verified software squash merges. Honor all review, branch-protection, task-specific and hardware gates.
