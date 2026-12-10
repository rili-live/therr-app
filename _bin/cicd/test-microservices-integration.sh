#!/bin/bash
# Run integration tests for all microservices built in this job
# This script requires database connectivity via Docker network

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
  echo "Skipping integration tests - not on stage or main branch."
  exit 0
fi

# Test what build.sh built in this job, which is exactly what publish.sh is about to push.
# These scripts used to ask their own question (`git diff HEAD^1`) instead, so a service
# rebuilt because the ledger was behind was published without its tests having run.
if ! manifest_exists; then
  printMessageError "No build manifest at $BUILD_MANIFEST_FILE — build.sh must run earlier in this job."
  exit 1
fi

KEYS_TO_TEST=()
for KEY in $THERR_MIGRATABLE_SERVICES; do
  if manifest_has "$KEY"; then
    KEYS_TO_TEST+=("$KEY")
  fi
done

if [ "${#KEYS_TO_TEST[@]}" -eq 0 ]; then
  printMessageNeutral "No service with a database was built. Skipping integration tests."
  exit 0
fi

# =============================================================================
# Test Infrastructure Setup
# =============================================================================
printMessageSuccess "Setting up test infrastructure..."
./_bin/cicd/setup-test-db.sh

# Ensure cleanup on exit
cleanup() {
  printMessageWarning "Cleaning up test infrastructure..."
  ./_bin/cicd/teardown-test-db.sh
}
trap cleanup EXIT

# =============================================================================
# Run Integration Tests for Each Service
# =============================================================================

printMessageNeutral "=========================================="
printMessageNeutral "Running Integration Tests for Microservices"
printMessageNeutral "=========================================="

for KEY in "${KEYS_TO_TEST[@]}"; do
  printMessageNeutral "=== $KEY ==="
  # users-service -> USERS_SERVICE and therr_dev_users, as setup-test-db.sh names them.
  ENV_PREFIX="$(printf '%s' "$KEY" | tr 'a-z-' 'A-Z_')"
  DB_NAME="therr_dev_${KEY%-service}"

  # Migrations run in the image that will be published, not the test image: production
  # runs them inside the live pod, so this is what proves the slim image can.
  run_migrations "$ENV_PREFIX" "$DB_NAME" "$(manifest_tag_latest "$KEY")"
  run_integration_tests "$KEY" "$(service_test_image "$KEY")" "$DB_NAME" "${ENV_PREFIX}_DATABASE"
done

printMessageSuccess "Integration tests complete for all services with changes"
