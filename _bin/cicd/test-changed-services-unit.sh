#!/bin/bash
# Run unit tests for services that changed relative to the general branch.
# Used on feature branches for fast validation before merging to general.
# This script runs tests that don't require database connectivity.

set -e

source ./_bin/lib/colorize.sh
source ./_bin/lib/has_diff_changes.sh
source ./_bin/lib/service-registry.sh
source ./_bin/lib/build-scope.sh
source ./_bin/lib/build-images.sh
source ./_bin/lib/test-helpers.sh

# Next branch down the promotion chain. On `general` this is `stage`, not `general`
# itself — diffing a branch against itself always yields zero changed files.
DIFF_BASE=$(resolve_diff_base)

# =============================================================================
# Run Unit Tests for Each Service
# =============================================================================

printMessageNeutral "=========================================="
printMessageNeutral "Running Unit Tests for Changed Services"
printMessageNeutral "(comparing against ${DIFF_BASE} branch)"
printMessageNeutral "=========================================="

SERVICES_TESTED=0

for KEY in $(service_keys); do
  if service_has_test_stage "$KEY" && service_changed_since_branch "$KEY" "$DIFF_BASE"; then
    printMessageNeutral "=== $KEY ==="
    run_unit_tests "$KEY" "$(service_test_image "$KEY")"
    SERVICES_TESTED=$((SERVICES_TESTED + 1))
  fi
done

if [ $SERVICES_TESTED -eq 0 ]; then
  printMessageNeutral "No service changes detected relative to ${DIFF_BASE}. Skipping unit tests."
else
  printMessageSuccess "Unit tests complete for ${SERVICES_TESTED} service(s) with changes"
fi
