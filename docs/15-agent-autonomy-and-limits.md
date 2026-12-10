# 15 — Agent Autonomy & Limits

## Desired autonomy
The goal is speed without letting an agent silently damage shared project state.

### Routine actions an implementation agent MAY perform
After the human assigns an implementation task:
- inspect repo/docs/current Issues/PRs;
- fetch remote state;
- create its own task branch;
- edit task-owned files;
- run safe local tests/checks;
- stage only task files;
- make logical Conventional Commits;
- push its feature branch;
- open/update a Draft PR;
- post Issue/PR comments containing handoff/test/blocker information;
- squash-merge verified, reviewed software under the standing authorization in AGENTS.md.

### Human-gated actions
- dependency/package changes;
- lockfile/manifest changes caused by intentional dependency changes;
- direct push to `main`;
- destructive Git/history operations;
- repository/org settings/permissions/rules/secrets;
- production/private credentials;
- destructive DB actions;
- hardware decisions involving safety/unknown mains circuits.

## Reality limits
AI cannot automatically know:
- another developer's uncommitted/unpushed work;
- another AI's private conversation;
- whether a previous session was performed in Antigravity or Codex (tasks are anchored in Git/GitHub, not client memory);
- whether physical hall hardware works without testing;
- whether a product/API/library still behaves as remembered.

Therefore:
- GitHub is the coordination surface;
- current docs are retrieved for fast-moving APIs;
- simulator/contracts reduce hardware dependency;
- real hardware still requires bench/hall tests;
- exact-head verification and required reviews control software merges.
