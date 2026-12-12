# STATUS

## Policy (2026-12-11)

- Agents push directly to `dev` (may be broken).
- `main` is viviv-only via check-in PRs.
- Path locks: commits touching `.github/agent-protected-paths.txt` need `Agent-Id` + `Worktree` trailers.
- Open non-check-in PRs older than 48h get `stale-agent-stack`.

## Landed

- Agent path-lock + stale-PR workflows installed on this branch.
- `0.3.2` version bump on `dev` / `patch/0.3.2-stop-teardown` (package.json, Tauri, Cargo, demo-shell title, BRANCHING.md).
- Global stop tears down the five audio holders and re-hosts the same engines silent.

## Open / blocked

- Per-track and per-scene stop for `0.3.2-stop-teardown` — not in the global-stop slice.
- Server-side `main` branch protection requires viviv admin token (and GitHub Pro for private personal repos). Run `scripts/apply-viviv-branch-protection.sh`.
