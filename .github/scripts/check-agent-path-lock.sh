#!/usr/bin/env bash
# Fail if any commit in BEFORE..AFTER touches a protected path without
# both Agent-Id and Worktree trailers in the commit message.
set -euo pipefail
ROOT="$(git rev-parse --show-toplevel)"
exec python3 "$ROOT/.github/scripts/check_agent_path_lock.py" "$@"
