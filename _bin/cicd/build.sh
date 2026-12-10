#!/bin/bash

set -e

source ./_bin/lib/colorize.sh
source ./_bin/lib/has_diff_changes.sh
source ./_bin/lib/service-registry.sh
source ./_bin/lib/versions-ledger.sh
source ./_bin/lib/build-scope.sh
source ./_bin/lib/build-manifest.sh
source ./_bin/lib/build-images.sh

# The registry is upstream of build, publish and deploy alike, so a drift between
# it and k8s/prod is caught here rather than three jobs later at the cluster.
assert_service_registry

CURRENT_BRANCH=${CICD_BRANCH:-$CIRCLE_BRANCH}
echo "Current branch is $CURRENT_BRANCH"

# CircleCI injects GIT_SHA from the pipeline revision; fall back to the checkout so
# that running this by hand tags images with a real SHA instead of an empty string.
GIT_SHA="${GIT_SHA:-$(git rev-parse HEAD)}"
echo "Building at $GIT_SHA"

# Only build the docker images when the source branch is stage or main
if [[ ("$CURRENT_BRANCH" != "stage") && ("$CURRENT_BRANCH" != "main") ]]; then
  echo "Skipping post build stage."
  exit 0
fi

[[ "$CURRENT_BRANCH" = "stage" ]] && SUFFIX="-stage" || SUFFIX=""

# The per-service source list in the registry already includes the libraries and
# global-config.js that feed each image, so the HAS_ANY_LIBRARY_CHANGES /
# HAS_UTILITIES_LIBRARY_CHANGES / HAS_GLOBAL_CONFIG_FILE_CHANGES flags this file used
# to carry — and had to keep in sync with two other files — are gone.

# What each service last published, so the build scope is "changed since that image"
# rather than "changed in this merge" — see build-scope.sh for why the difference
# decides whether a failed run strands a service forever.
ledger_load VERSIONS.txt

# Reset before the loop, not inside it: publish.sh reads the file's existence as
# "build.sh reached its loop in this job", so an empty manifest has to mean "built
# nothing" rather than "never ran".
manifest_reset

KEYS_TO_BUILD=()
for KEY in $(service_keys); do
  if service_needs_build "$KEY"; then
    KEYS_TO_BUILD+=("$KEY")
  else
    echo "Skipping $KEY build (No Changes)"
  fi
done

if [ "${#KEYS_TO_BUILD[@]}" -gt 0 ]; then
  build_images_in_parallel "$SUFFIX" "$GIT_SHA" "${KEYS_TO_BUILD[@]}"

  # Recorded only once every build has succeeded, and from this one process: parallel
  # builds appending to the manifest themselves could interleave.
  for KEY in "${KEYS_TO_BUILD[@]}"; do
    IMAGE="$(service_image "$KEY")"
    LATEST_TAG="therrapp/$IMAGE$SUFFIX:latest"
    SHA_TAG="therrapp/$IMAGE$SUFFIX:$GIT_SHA"

    # Both tags, because publish.sh pushes both. Verified here rather than trusted:
    # docker build's exit status does not by itself promise a loaded image.
    assert_image_exists "$SHA_TAG" "just built for $KEY"
    assert_image_exists "$LATEST_TAG" "just built for $KEY"

    manifest_add "$KEY" "$LATEST_TAG" "$SHA_TAG"
  done
fi

echo "Docker build complete for all services with changes"
echo "--- $BUILD_MANIFEST_FILE ---"
cat "$BUILD_MANIFEST_FILE"
echo "----------------------------"
