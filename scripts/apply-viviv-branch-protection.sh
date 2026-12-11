#!/usr/bin/env bash
# Run as viviv (admin on viviv-io/*). Locks `main` to PR-only with 1 approving
# review; leaves `dev` unprotected for free agent pushes.
# Usage: GH_TOKEN=<viviv PAT with repo admin> ./scripts/apply-viviv-branch-protection.sh
set -euo pipefail

if [[ -z "${GH_TOKEN:-${GITHUB_TOKEN:-}}" ]]; then
  echo "Set GH_TOKEN to a viviv personal access token with admin on the target repos." >&2
  exit 1
fi
export GH_TOKEN="${GH_TOKEN:-$GITHUB_TOKEN}"

REPOS=(
  brand notebook umbra viviv-docs design-pass ozo-site viviv-docs-public
  maia-ui quark viviv-site push-mapper baton theory holo-arsenal toolbus
  deploy-pipeline studio-tools vox ozo starfield webew gpu-lab labs
)

BODY='{
  "required_status_checks": null,
  "enforce_admins": true,
  "required_pull_request_reviews": {
    "required_approving_review_count": 1,
    "dismiss_stale_reviews": true,
    "require_code_owner_reviews": false
  },
  "restrictions": null,
  "allow_force_pushes": false,
  "allow_deletions": false,
  "required_conversation_resolution": true
}'

ok=0
fail=0
for repo in "${REPOS[@]}"; do
  echo "==> Protecting main on viviv-io/$repo"
  if gh api --method PUT "repos/viviv-io/${repo}/branches/main/protection" \
      -H "Accept: application/vnd.github+json" \
      --input - <<<"$BODY"; then
    echo "==> Clearing any protection on dev (ignore errors if absent)"
    gh api --method DELETE "repos/viviv-io/${repo}/branches/dev/protection" >/dev/null 2>&1 || true
    main_p=$(gh api "repos/viviv-io/${repo}/branches/main" -q '.protected')
    if gh api "repos/viviv-io/${repo}/git/ref/heads/dev" >/dev/null 2>&1; then
      dev_p=$(gh api "repos/viviv-io/${repo}/branches/dev" -q '.protected')
    else
      # Create unprotected empty? no — just note missing
      # Ensure `dev` exists from default tip so agents have a landing branch
      default=$(gh api "repos/viviv-io/${repo}" -q '.default_branch')
      sha=$(gh api "repos/viviv-io/${repo}/git/ref/heads/${default}" -q '.object.sha')
      gh api --method POST "repos/viviv-io/${repo}/git/refs" \
        -f ref="refs/heads/dev" -f sha="$sha" >/dev/null 2>&1 || true
      dev_p=$(gh api "repos/viviv-io/${repo}/branches/dev" -q '.protected' 2>/dev/null || echo missing)
    fi
    echo "VERIFY viviv-io/$repo  main.protected=$main_p  dev.protected=$dev_p"
    if [[ "$main_p" == "true" && "$dev_p" == "false" ]]; then
      ok=$((ok + 1))
    else
      echo "VERIFY mismatch on viviv-io/$repo" >&2
      fail=$((fail + 1))
    fi
  else
    echo "FAIL viviv-io/$repo — need admin token; private repos also need GitHub Pro for branch protection." >&2
    fail=$((fail + 1))
  fi
done

echo "Done. protected_ok=$ok failed=$fail"
[[ "$fail" -eq 0 ]]
