# Ozo 1.0 — agent policy

Ozo 1.0 is built by **Grok (viviv), Cursor and, since 13 Dec 2026, Claude** on viviv's go-ahead.

- Cursor may use its own internal sub-agents / workers for parallel work.
- Claude may audit and build here. Work from a worktree, push to `dev`, and say what changed in the commit. Check for open work first so two agents never edit the same module.
- No Copilot agents and no other external agents may touch labs `ozo/1.0`. viviv wants to be able to see every step.
- Do **not** delete harness code or close labs PR #2.

Harness, gap analysis, stress testing, and architecture decisions still go through the Cursor Project on the call.

## Code standards

Before labs changes: read [`../../CODE_STANDARDS.md`](../../CODE_STANDARDS.md) (binding; same weight as CONVENTIONS).

Branching & versioning: see [`BRANCHING.md`](BRANCHING.md).
