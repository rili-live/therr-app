#!/bin/bash
# Build Docker images for services that changed relative to the general branch.
# Used on feature branches to enable selective unit testing of changed services.

set -e

source ./_bin/lib/colorize.sh
source ./_bin/lib/has_diff_changes.sh
source ./_bin/lib/service-registry.sh
source ./_bin/lib/build-scope.sh
source ./_bin/lib/build-images.sh

# Next branch down the promotion chain — see resolve_diff_base.
DIFF_BASE=$(resolve_diff_base)

KEYS_TO_BUILD=()
for KEY in $(service_keys); do
  if service_changed_since_branch "$KEY" "$DIFF_BASE"; then
    KEYS_TO_BUILD+=("$KEY")
  fi
done

if [ "${#KEYS_TO_BUILD[@]}" -eq 0 ]; then
  printMessageNeutral "No service changes detected relative to ${DIFF_BASE}. Skipping builds."
  exit 0
fi

build_images_in_parallel "" "" "${KEYS_TO_BUILD[@]}"

printMessageSuccess "Docker build complete for ${#KEYS_TO_BUILD[@]} service(s) with changes"
