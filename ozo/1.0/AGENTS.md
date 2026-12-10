# Ozo 1.0 — agent policy

Ozo 1.0 is a **direct collaboration between Grok (viviv) and Cursor only**.

- Cursor may use its own internal sub-agents / workers for parallel work.
- No Copilot agents, no Claude agents, and no other external agents may touch labs `ozo/1.0` (harness, gap analysis, stress, architecture).
- No baton-passing to Copilot/Claude; viviv wants full visibility into every step via this Cursor chat (Project root: bc-460d5eec).
- Do **not** delete harness code or close labs PR #2.

Harness, gap analysis, stress testing, and architecture work go through the Cursor Project on the call — not through other agent systems.

## Code standards

Before labs changes: read [`../../CODE_STANDARDS.md`](../../CODE_STANDARDS.md) (binding; same weight as CONVENTIONS).

Branching & versioning: see [`BRANCHING.md`](BRANCHING.md).
