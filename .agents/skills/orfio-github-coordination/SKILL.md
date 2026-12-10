---
name: orfio-github-coordination
description: Coordinate Project Orfio work safely through GitHub Issues, branches, Draft PRs, reviews, contract handoffs, and team synchronization. Use when starting, handing off, reviewing, or integrating repository work.
---

# Orfio GitHub Coordination

Canonical repository: `Project-Orfio/Orfio`.

## Start
- inspect local git status and fetch origin;
- read the linked Issue;
- inspect overlapping PRs/Issues;
- identify shared contracts;
- work on a dedicated task branch, never `main`.

## During work
- keep scope narrow;
- open/update a Draft PR for substantial work;
- if a shared interface changes, post a clear old→new handoff and notify dependent work.

## Finish
- verify;
- commit task-only changes;
- push task branch;
- update PR/Issue with checks and limitations;
- squash-merge eligible software under AGENTS.md after exact-head review and required checks. Never bypass protections, force-push or delete shared refs.
