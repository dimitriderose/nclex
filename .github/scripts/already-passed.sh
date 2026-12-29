#!/usr/bin/env bash
# Usage: already-passed.sh <check-name> <path>...
# Says whether a check already passed on identical content. The workflow uploads an
# artifact named after the content when a check passes. Artifacts are used instead of
# the Actions cache because main cannot read caches saved by pull request runs.
set -euo pipefail

check=$1
shift

# The workflows and scripts are part of the key, so a CI change runs everything again.
specs=()
for path in "$@" .github/workflows .github/scripts; do
  specs+=("HEAD:$path")
done
# Assigned on its own, not inside a pipeline, so that a bad path stops the script.
ids=$(git rev-parse "${specs[@]}")
key=$(sha256sum <<<"$ids" | cut -d' ' -f1)
marker="passed-$check-$key"

# Only runs of this repository's own branches count: a fork's pull request could
# upload a marker without running the checks.
filter='[.artifacts[]
  | select(.expired == false
      and .workflow_run.repository_id != null
      and .workflow_run.head_repository_id == .workflow_run.repository_id)
  ][0].workflow_run.id // empty'

skip=false
if [[ ${GITHUB_RUN_ATTEMPT:-1} -gt 1 ]]; then
  echo "This is a re-run, so the $check checks run even if they passed before."
elif ! run=$(gh api "repos/$GITHUB_REPOSITORY/actions/artifacts?name=$marker&per_page=100" --jq "$filter"); then
  echo "::warning::Could not look up earlier runs, so the $check checks will run."
elif [[ -n $run ]]; then
  skip=true
  echo "Skipped the $check checks: identical content passed in https://github.com/$GITHUB_REPOSITORY/actions/runs/$run" \
    >>"${GITHUB_STEP_SUMMARY:-/dev/stdout}"
fi

printf 'marker=%s\nskip=%s\n' "$marker" "$skip" >>"${GITHUB_OUTPUT:-/dev/stdout}"
