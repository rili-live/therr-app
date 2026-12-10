#!/bin/bash

# Commits the rows this stage run published to VERSIONS.txt on origin/stage.
#
# WHAT WENT WRONG WITH COMMITTING FROM THE CHECKOUT
#
# publish.sh used to commit VERSIONS.txt on top of the SHA the job was checked out at,
# then push. That only works while stage has not moved since, and the job runs for many
# minutes. On 2026-12-01 a second merge landed mid-publish, the push was rejected as
# non-fast-forward, and the images were in the registry with no row naming them. The next
# deploy refused all eight services. A CircleCI rerun hit the same thing: it starts from
# the original SHA while origin/stage already carries the first run's ledger commit.
#
# So the rows are applied to the ledger at the *tip* of the branch, the commit is made on
# top of that tip, and if the branch moves again before the push, it starts over.
#
# WHY A ROW NEVER MOVES BACKWARDS
#
# Two runs can finish out of order. If the later merge publishes first, reapplying this
# run's rows over it would point those services back at the older image. A row already
# naming a descendant of our SHA is therefore kept.
#
# WHY GIT PLUMBING RATHER THAN CHECKOUT + COMMIT
#
# Checking out the new tip would rewrite _bin/ underneath the script bash is currently
# reading. Building the commit from a temporary index touches neither the working tree
# nor HEAD.
#
# Requires versions-ledger.sh and colorize.sh to be sourced first.

# Each retry needs another push to land between our fetch and our push, so a handful is
# already far more than two overlapping merges can use up.
LEDGER_PUSH_ATTEMPTS="${LEDGER_PUSH_ATTEMPTS:-5}"

# Whether <candidate> is strictly newer than <sha>, i.e. a descendant of it.
# An unanswerable comparison (a commit this clone does not have) counts as "no": the row
# for an image we just pushed is written, and a wrong guess is refused by the deploy as
# `stale-build` rather than rolled out.
_ledger_sha_is_newer()
{
  local CANDIDATE=$1
  local SHA=$2

  [ -n "$CANDIDATE" ] && [ -n "$SHA" ] && [ "$CANDIDATE" != "$SHA" ] || return 1
  git merge-base --is-ancestor "$SHA" "$CANDIDATE" 2>/dev/null
}

# Fetches <branch> from origin and echoes its tip.
_ledger_fetch_tip()
{
  local BRANCH=$1
  local REF="refs/remotes/origin/$BRANCH"

  # CircleCI has handed these jobs shallow clones before, and in one of those the
  # ancestry check above answers "no" for commits that are in fact related.
  if [ "$(git rev-parse --is-shallow-repository)" = "true" ]; then
    git fetch --quiet --unshallow origin "+refs/heads/$BRANCH:$REF" >&2 || return 1
  else
    git fetch --quiet origin "+refs/heads/$BRANCH:$REF" >&2 || return 1
  fi

  git rev-parse --verify --quiet "$REF"
}

# Echoes a commit on top of <tip> that replaces VERSIONS.txt with <file>, or <tip> itself
# when the file is already identical there.
_ledger_commit_on()
{
  local TIP=$1
  local FILE=$2
  local MESSAGE=$3
  local INDEX_FILE=$4
  local BLOB TREE

  BLOB="$(git hash-object -w "$FILE")" || return 1
  GIT_INDEX_FILE="$INDEX_FILE" git read-tree "$TIP" || return 1
  GIT_INDEX_FILE="$INDEX_FILE" git update-index --add --cacheinfo "100644,$BLOB,VERSIONS.txt" || return 1
  TREE="$(GIT_INDEX_FILE="$INDEX_FILE" git write-tree)" || return 1

  if [ "$TREE" = "$(git rev-parse "$TIP^{tree}")" ]; then
    printf '%s\n' "$TIP"
    return 0
  fi

  git commit-tree "$TREE" -p "$TIP" -m "$MESSAGE"
}

# publish_ledger_rows <branch> <commit message> <key>...
#
# Takes the SHAs to record from the ledger currently loaded (what publish.sh has just
# ledger_set), and leaves the loaded ledger holding what was pushed.
publish_ledger_rows()
{
  local BRANCH=$1
  local MESSAGE=$2
  shift 2

  local KEYS=("$@")
  local SHAS=()
  local WATERMARK="$LEDGER_LAST_PUBLISHED"
  local KEY
  for KEY in "${KEYS[@]}"; do
    SHAS+=("$(ledger_get "$KEY")")
  done

  local WORK_DIR
  WORK_DIR="$(mktemp -d)" || return 1

  local RESULT=0
  _publish_ledger_rows_in "$WORK_DIR" || RESULT=$?
  rm -rf "$WORK_DIR"
  return $RESULT
}

# The retry loop. Split out only so that every exit path shares one cleanup; it reads
# BRANCH, MESSAGE, KEYS, SHAS and WATERMARK from publish_ledger_rows.
_publish_ledger_rows_in()
{
  local FILE="$1/VERSIONS.txt"
  local INDEX_FILE="$1/index"
  local ATTEMPT=1
  local TIP COMMIT INDEX RECORDED

  while [ "$ATTEMPT" -le "$LEDGER_PUSH_ATTEMPTS" ]; do
    if ! TIP="$(_ledger_fetch_tip "$BRANCH")" || [ -z "$TIP" ]; then
      printMessageError "Could not fetch origin/$BRANCH to record what was published."
      return 1
    fi

    # Never treated as an empty ledger: that would drop every other service's row.
    if ! git show "$TIP:VERSIONS.txt" > "$FILE"; then
      printMessageError "Could not read VERSIONS.txt at origin/$BRANCH (${TIP:0:7})."
      return 1
    fi
    ledger_load "$FILE"

    INDEX=0
    while [ "$INDEX" -lt "${#KEYS[@]}" ]; do
      RECORDED="$(ledger_get "${KEYS[$INDEX]}")"
      if _ledger_sha_is_newer "$RECORDED" "${SHAS[$INDEX]}"; then
        printMessageWarning "${KEYS[$INDEX]}: origin/$BRANCH already records ${RECORDED:0:7}, which is newer than ${SHAS[$INDEX]:0:7} — keeping it."
      else
        ledger_set "${KEYS[$INDEX]}" "${SHAS[$INDEX]}"
      fi
      INDEX=$((INDEX + 1))
    done

    if ! _ledger_sha_is_newer "$LEDGER_LAST_PUBLISHED" "$WATERMARK"; then
      LEDGER_LAST_PUBLISHED="$WATERMARK"
    fi

    ledger_write "$FILE"

    if ! COMMIT="$(_ledger_commit_on "$TIP" "$FILE" "$MESSAGE" "$INDEX_FILE")"; then
      printMessageError "Could not build the VERSIONS.txt commit on top of origin/$BRANCH (${TIP:0:7})."
      return 1
    fi

    if [ "$COMMIT" = "$TIP" ]; then
      printMessageNeutral "VERSIONS.txt on origin/$BRANCH already records these services — nothing to commit."
      return 0
    fi

    if git push --no-verify origin "$COMMIT:refs/heads/$BRANCH"; then
      echo "--- VERSIONS.txt ---"
      cat "$FILE"
      echo "--------------------"
      return 0
    fi

    printMessageWarning "Pushing VERSIONS.txt to $BRANCH failed (attempt $ATTEMPT of $LEDGER_PUSH_ATTEMPTS)."
    ATTEMPT=$((ATTEMPT + 1))
  done

  printMessageError "Images were published but VERSIONS.txt could not be pushed to $BRANCH."
  printMessageError "  The next deploy will refuse these services until it is: ${KEYS[*]}"
  printMessageError "  Re-running this job is safe."
  return 1
}
