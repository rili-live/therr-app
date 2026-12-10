#!/bin/bash

# Builds service images, several at a time.
#
# Every registry service gets its published image, plus a `test` image when its
# Dockerfile has a `test` stage. The published image carries production dependencies
# only, so mocha, ts-node and the test sources exist nowhere but in the test image.
# Both targets go to BuildKit as one `bake`, so the `builder` stage they share runs once.
# Two separate `docker build` calls would rely on the layer cache for that, and on CircleCI
# the second call missed it and ran webpack again for every service.
#
# REQUIRES colorize.sh and service-registry.sh to be sourced, and the local images
# therrapp/service-dependencies and therrapp/service-runtime (both from the root
# Dockerfile) to exist.

# Local-only tag. It has no "-stage" variant and is never pushed, so a `docker run` of one
# that was not built in this job fails instead of quietly pulling something from Docker Hub.
service_test_image()
{
    printf 'therrapp/%s-test:latest' "$(service_image "$1")"
}

# client-web has no test stage: its Jest suites run in the test_clients job.
service_has_test_stage()
{
    grep -qE '^FROM .+ AS test$' "$(service_dockerfile "$1")"
}

# How many images to build at once: one per CPU the Docker daemon has, with at least 2 GB
# of memory for each, because a webpack build that runs out of memory is killed without a
# useful message. Asks the daemon rather than this machine, since on CircleCI the builds
# run on the remote Docker VM. THERR_BUILD_PARALLELISM overrides it; 1 builds in sequence.
build_parallelism()
{
    if [ -n "${THERR_BUILD_PARALLELISM:-}" ]; then
        echo "$THERR_BUILD_PARALLELISM"
        return 0
    fi

    docker info --format '{{.NCPU}} {{.MemTotal}}' 2>/dev/null \
        | awk '{ n = int($2 / 1900000000); if ($1 < n) n = $1; print (n < 1 ? 1 : n); found = 1 } END { if (!found) print 1 }'
}

# build_service_image <key> <tag>...
build_service_image()
{
    local KEY=$1
    shift

    local DOCKERFILE CONTEXT TAG
    local TAG_ARGS=()
    local TAGS_JSON=''
    DOCKERFILE="$(service_dockerfile "$KEY")" || return 1
    CONTEXT="$(service_context "$KEY")" || return 1
    for TAG in "$@"; do
        TAG_ARGS+=(-t "$TAG")
        TAGS_JSON="$TAGS_JSON${TAGS_JSON:+,}\"$TAG\""
    done

    if service_has_test_stage "$KEY"; then
        # bake resolves a relative dockerfile against the context, hence the absolute path.
        printf '{"target":{"test":{"context":"%s","dockerfile":"%s","target":"test","tags":["%s"]},"runner":{"context":"%s","dockerfile":"%s","target":"runner","tags":[%s]}}}' \
            "$CONTEXT" "$PWD/${DOCKERFILE#./}" "$(service_test_image "$KEY")" "$CONTEXT" "$PWD/${DOCKERFILE#./}" "$TAGS_JSON" \
            | docker buildx bake -f - test runner
        return
    fi

    docker build "${TAG_ARGS[@]}" -f "$DOCKERFILE" "$CONTEXT"
}

# build_images_in_parallel <tag-suffix> <sha> <key>...
#
# Tags each image therrapp/<image><tag-suffix>:latest, and :<sha> too when <sha> is not
# empty. Each build's log is printed in one piece when it finishes, because interleaved
# logs are unreadable. One failure does not stop the others: the run reports every broken
# service and then returns non-zero.
build_images_in_parallel()
{
    local SUFFIX=$1
    local SHA=$2
    shift 2

    [ "$#" -gt 0 ] || return 0

    local JOBS
    JOBS="$(build_parallelism)"
    printMessageNeutral "Building $# service image(s), up to $JOBS at a time: $*"

    # xargs rather than `wait -n`, which the bash 3.2 that ships with macOS does not have.
    if ! printf '%s\n' "$@" | xargs -P "$JOBS" -I '{}' bash ./_bin/lib/build-images.sh '{}' "$SUFFIX" "$SHA"; then
        printMessageError "At least one image failed to build — search this log for 'FAILED'."
        return 1
    fi
}

# One build, as run by xargs above: build-images.sh <key> <tag-suffix> <sha>
if [ "${BASH_SOURCE[0]}" = "$0" ]; then
    source ./_bin/lib/colorize.sh
    source ./_bin/lib/service-registry.sh

    KEY=$1
    IMAGE="$(service_image "$KEY")" || exit 1
    TAGS=("therrapp/$IMAGE$2:latest")
    [ -z "$3" ] || TAGS+=("therrapp/$IMAGE$2:$3")

    LOG="$(mktemp)"
    trap 'rm -f "$LOG"' EXIT
    STARTED=$SECONDS
    echo "Building $KEY -> ${TAGS[*]}"

    STATUS=0
    BUILDKIT_PROGRESS=plain build_service_image "$KEY" "${TAGS[@]}" > "$LOG" 2>&1 || STATUS=1

    echo "--- build log: $KEY ---"
    cat "$LOG"
    if [ "$STATUS" -ne 0 ]; then
        printMessageError "FAILED: $KEY after $((SECONDS - STARTED))s"
    else
        printMessageSuccess "Built $KEY in $((SECONDS - STARTED))s"
    fi
    exit "$STATUS"
fi
