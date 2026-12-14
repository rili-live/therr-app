#!/bin/bash

# End the current CircleCI job green when everything this branch would promote is inert
# (docs and agent memory only; see _bin/lib/inert-change.sh). Otherwise do nothing.
#
# WHICH RANGE, AND WHY NOT THE OBVIOUS ONES
#
# - Not `[skip ci]`. CircleCI reads it from the head commit only, so a memory commit pushed on
#   top of code skips that code's checks too. On `stage` it also skips the publish, and the next
#   deploy refuses as `stale-build`.
# - Not "since the last pipeline" (`pipeline.git.base_revision`). Push failing code (red), then a
#   memory commit, and HEAD reads green, which opens a hole in `stage`'s required status checks.
# - Instead, everything not yet on the next branch down the promotion chain (resolve_diff_base:
#   feature → general → stage → main). This halts only when the WHOLE pending delta is inert,
#   so any unpromoted code anywhere on the branch keeps every check running.
# - On `main`, nothing is further down the chain. A stage → main merge commit's own delta
#   (HEAD^1..HEAD) is used. A non-merge commit on main runs everything.
#
# A halted job reports success, so required status checks are satisfied rather than left
# pending (skipping a whole workflow would leave them pending and block merges).
#
# FAILS OPEN. Any error, missing ref or empty diff runs the job. A wrong "inert" verdict ships
# code unchecked, and a wrong "run" costs only CI minutes.
#
# Set THERR_NEVER_HALT=1 (a CircleCI project env var) to switch this off without a merge.

set -u

source ./_bin/lib/colorize.sh
source ./_bin/lib/inert-change.sh

run_job() {
    printMessageWarning "Running this job: $1"
    exit 0
}

[ "${THERR_NEVER_HALT:-}" = "1" ] && run_job "THERR_NEVER_HALT=1."

BRANCH=${CIRCLE_BRANCH:-${CICD_BRANCH:-$(git rev-parse --abbrev-ref HEAD 2>/dev/null)}}
[ -n "$BRANCH" ] || run_job "could not tell which branch this is."

if [ "$BRANCH" = "main" ]; then
    git rev-parse --verify --quiet HEAD^2 >/dev/null || run_job "HEAD on main is not a merge commit."
    BASE=$(git rev-parse --verify --quiet HEAD^1) || run_job "HEAD^1 is not available (shallow clone?)."
    RANGE_DESC="the merge's own delta (HEAD^1..HEAD)"
else
    # has_diff_changes.sh owns the promotion chain; source it only for that.
    # shellcheck disable=SC1091
    source ./_bin/lib/has_diff_changes.sh || run_job "could not load has_diff_changes.sh."
    set +e
    NEXT=$(resolve_diff_base)
    git fetch --quiet origin "$NEXT" 2>/dev/null || run_job "could not fetch origin/$NEXT."
    BASE=$(git merge-base HEAD "origin/$NEXT" 2>/dev/null) || run_job "no merge-base with origin/$NEXT (shallow clone?)."
    RANGE_DESC="everything not yet on $NEXT"
fi

CHANGED=$(git diff --name-only "$BASE" HEAD 2>/dev/null) || run_job "git diff $BASE..HEAD failed."

if printf '%s\n' "$CHANGED" | all_paths_inert; then
    printMessageSuccess "Only docs/memory in $RANGE_DESC (${BASE:0:7}..HEAD):"
    printf '  %s\n' $CHANGED
    printMessageSuccess "Ending this job green without running it."
    circleci-agent step halt
    exit 0
fi

COUNT=$(printf '%s\n' "$CHANGED" | grep -c . || true)
run_job "$COUNT path(s) in $RANGE_DESC, not all docs/memory."
