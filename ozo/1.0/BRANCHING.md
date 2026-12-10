# Ozo 1.0 — branching & versioning

No Git Flow. Keep it light.

## Branches

- `main` — stable. Promote only when the stream is solid.
- `dev` — day-to-day integration. Feature work lands here first.
- Short-lived `cursor/<topic>-xxxx` (or another agent prefix) — branch off `dev`.

## Pull requests

- Prefer PRs into `dev` for active work.
- Promote `dev` → `main` when stable.
- After merge: delete the feature branch immediately (local + remote).

## Soft cap

- ≤5 open feature branches.
- Prune merged leftovers before opening new ones.
- Never delete `main` or `dev`. Leave unmerged branches with open PRs or unique commits alone (list them instead).

## Version

- Version lives in `ozo/1.0/package.json` (currently `0.3.0`+ toward real `1.0`).
- Frozen product `ozo` keeps shipping the current stream build; labs `ozo/1.0` is pre-1.0.
- Bump `0.3.x` for small steps; `0.4+` for larger milestones.
- Never claim `1.0` until ready.

## Viviv-wide

Other Viviv projects should mirror this pattern (`main` stable, `dev` integration, ≤5 feature branches, delete on merge, `0.x` toward `1.0`). Ozo 1.0 is the proving-ground reference; siblings (e.g. Webu) adopt the same layout.
