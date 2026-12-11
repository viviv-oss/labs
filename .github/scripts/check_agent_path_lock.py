#!/usr/bin/env python3
"""Fail commits that touch protected paths without Agent-Id + Worktree trailers."""
from __future__ import annotations

import fnmatch
import re
import subprocess
import sys
from pathlib import Path

AGENT_RE = re.compile(r"(?im)^Agent-Id:\s*\S+")
WORKTREE_RE = re.compile(r"(?im)^Worktree:\s*\S+")


def git(*args: str) -> str:
    return subprocess.check_output(["git", *args], text=True).rstrip("\n")


def load_patterns(root: Path) -> list[str]:
    lock = root / ".github" / "agent-protected-paths.txt"
    if not lock.is_file():
        print("No .github/agent-protected-paths.txt — nothing to enforce.")
        return []
    patterns: list[str] = []
    for line in lock.read_text().splitlines():
        s = line.strip()
        if not s or s.startswith("#"):
            continue
        patterns.append(s)
    return patterns


def is_protected(path: str, patterns: list[str]) -> bool:
    for p in patterns:
        if fnmatch.fnmatch(path, p):
            return True
        # Also allow directory prefixes written without **
        if p.endswith("/") and path.startswith(p):
            return True
    return False


def has_trailers(msg: str) -> bool:
    return bool(AGENT_RE.search(msg) and WORKTREE_RE.search(msg))


def main() -> int:
    root = Path(git("rev-parse", "--show-toplevel"))
    patterns = load_patterns(root)
    if not patterns:
        if (root / ".github" / "agent-protected-paths.txt").is_file():
            print("Protected-path list empty — nothing to enforce.")
        return 0

    before = sys.argv[1] if len(sys.argv) > 1 else ""
    after = sys.argv[2] if len(sys.argv) > 2 else "HEAD"

    if not before or set(before) <= {"0"}:
        commits = git("rev-list", "-n", "50", after).splitlines()
    else:
        commits = git("rev-list", "--reverse", f"{before}..{after}").splitlines()

    failed = 0
    for sha in commits:
        if not sha:
            continue
        msg = git("log", "-1", "--format=%B", sha)
        files = git("diff-tree", "--no-commit-id", "--name-only", "-r", sha).splitlines()
        touched = [f for f in files if is_protected(f, patterns)]
        if not touched:
            continue
        if has_trailers(msg):
            print(f"OK {sha} protected paths with trailers: {' '.join(touched)}")
            continue
        print(
            f"::error title=Agent path lock::Commit {sha} touches protected paths "
            f"({', '.join(touched)}) but is missing Agent-Id and/or Worktree trailers."
        )
        print("Required trailers (exact keys):")
        print("  Agent-Id: <agent-or-session-id>")
        print("  Worktree: <worktree-name-or-path>")
        failed = 1

    if failed:
        return 1
    print("Agent path-lock check passed.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
