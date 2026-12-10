#!/bin/bash
# Run unit tests for all microservices built in this job
# This script runs tests that don't require database connectivity

set -e

source ./_bin/lib/colorize.sh
source ./_bin/lib/service-registry.sh
source ./_bin/lib/build-manifest.sh
source ./_bin/lib/build-images.sh
source ./_bin/lib/test-helpers.sh

CURRENT_BRANCH=${CICD_BRANCH:-$CIRCLE_BRANCH}
echo "Current branch is $CURRENT_BRANCH"

# Only run tests when the source branch is stage or main
if [[ ("$CURRENT_BRANCH" != "stage") && ("$CURRENT_BRANCH" != "main") ]]; then
  echo "Skipping unit tests - not on stage or main branch."
  exit 0
fi

# Test what build.sh built in this job, which is exactly what publish.sh is about to push.
# These scripts used to ask their own question (`git diff HEAD^1`) instead, so a service
# rebuilt because the ledger was behind was published without its tests having run.
if ! manifest_exists; then
  printMessageError "No build manifest at $BUILD_MANIFEST_FILE — build.sh must run earlier in this job."
  exit 1
fi

# =============================================================================
# Run Unit Tests for Each Service
# =============================================================================

printMessageNeutral "=========================================="
printMessageNeutral "Running Unit Tests for Microservices"
printMessageNeutral "=========================================="

for KEY in $(service_keys); do
  if manifest_has "$KEY" && service_has_test_stage "$KEY"; then
    printMessageNeutral "=== $KEY ==="
    run_unit_tests "$KEY" "$(service_test_image "$KEY")"
  fi
done

printMessageSuccess "Unit tests complete for all services with changes"
