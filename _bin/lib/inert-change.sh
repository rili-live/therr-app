#!/bin/bash

# "Is this change inert for every build and check?"
#
# A path is inert when nothing CI runs reads it: no Dockerfile copies it, no bundle imports it,
# no migration, lint rule or test loads it. Today that is the agent memory (`context/`), the
# docs tree (`docs/`) and markdown anywhere. Verified 2026-12-13: no source file imports a .md,
# no Dockerfile COPYs docs/ or context/, the harness tests build their context/ fixtures in a
# temp dir, and scripts/mirrored-files lists no docs. Before adding a path here, prove the same
# for it, because a wrong entry lets a real change through untested.
#
# Deliberately NOT inert, though they look like docs:
#   .claude/**             the hooks are JS, unit-tested by `npm run test:harness`
#   TherrMobile/fastlane/  Play release notes; the EAS job prints and length-checks them
#   VERSIONS.txt           decides which image production runs

is_inert_path()
{
    case "$1" in
        context/*|docs/*|*.md) return 0 ;;
        *) return 1 ;;
    esac
}

# Reads a newline-separated path list on stdin. Succeeds only when the list is non-empty and
# every path is inert. An empty list is NOT inert: "nothing changed" is also what a broken diff
# looks like, so it must fail open and run the checks.
all_paths_inert()
{
    local SEEN=0
    local FILE
    # `|| [ -n "$FILE" ]`: `read` fails on a last line with no trailing newline, which would
    # silently drop that path and could judge "docs + code" inert.
    while IFS= read -r FILE || [ -n "$FILE" ]; do
        [ -n "$FILE" ] || continue
        SEEN=1
        is_inert_path "$FILE" || return 1
    done
    [ "$SEEN" = 1 ]
}
