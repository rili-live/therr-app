#!/bin/bash

set -e

source ./_bin/lib/colorize.sh
source ./_bin/lib/has_diff_changes.sh
source ./_bin/lib/rollout-waves.sh
source ./_bin/lib/service-registry.sh
source ./_bin/lib/versions-ledger.sh
source ./_bin/lib/deploy-plan.sh
source ./_bin/lib/render-manifest.sh

# Validate the wave plan and the service registry before anything touches the
# cluster, so a service that was added to k8s/prod without being placed in a wave —
# or without a registry row at all — fails here rather than by silently rejoining
# the all-at-once rollout, or by never deploying and never being mentioned.
assert_rollout_waves
assert_service_registry

# ---------------------------------------------------------------------------
# Phase timing
#
# "The deploy took ten minutes" is not an actionable observation without knowing
# which part of it did, and the log gave no way to tell: the wave plan, the image
# promotion and the migrations all printed progress but never elapsed time. Every
# phase below is timed and the totals are printed as a table at the end, so the
# next slow deploy is diagnosed by reading the job log rather than by guessing at
# the script.
#
# Reads the shell's own SECONDS counter, which is never reset here (wait_for_drain
# computes a deadline from it).
# ---------------------------------------------------------------------------
PHASE_LABELS=()
PHASE_SECONDS=()
PHASE_STARTED_AT=$SECONDS

phase_done()
{
  local ELAPSED=$((SECONDS - PHASE_STARTED_AT))
  PHASE_LABELS+=("$1")
  PHASE_SECONDS+=("$ELAPSED")
  PHASE_STARTED_AT=$SECONDS
  printMessageNeutral "[timing] $1: ${ELAPSED}s"
}

print_phase_timings()
{
  local TOTAL=${#PHASE_LABELS[@]}
  [ "$TOTAL" -gt 0 ] || return 0

  local INDEX=0
  local SUM=0

  printf '\n%-44s %s\n' "PHASE" "SECONDS"
  printf -- '-----------------------------------------------------\n'
  while [ "$INDEX" -lt "$TOTAL" ]; do
    printf '%-44s %s\n' "${PHASE_LABELS[$INDEX]}" "${PHASE_SECONDS[$INDEX]}"
    SUM=$((SUM + PHASE_SECONDS[INDEX]))
    INDEX=$((INDEX + 1))
  done
  printf -- '-----------------------------------------------------\n'
  printf '%-44s %s\n\n' "total (this script)" "$SUM"
}

# Printed on the way out however the script ends, so a deploy that fails midway
# still says how long it spent getting there.
trap print_phase_timings EXIT

CURRENT_BRANCH=${CICD_BRANCH:-$CIRCLE_BRANCH}
echo "Current branch is $CURRENT_BRANCH"

DESTINATION_BRANCH="main"
echo "Destination branch is $DESTINATION_BRANCH"

# Only deploy when the source branch is stage or main
if [[ ("$CURRENT_BRANCH" != "stage") && ("$CURRENT_BRANCH" != "main") ]]; then
  echo "Skipping post build stage."
  exit 0
fi

[[ "$CURRENT_BRANCH" = "stage" ]] && SUFFIX="-stage" || SUFFIX=""

# The stage revision this commit is promoting. Published images are checked against
# this rather than against HEAD^1, because HEAD^1 only describes the merge and says
# nothing about whether the images were built from the code inside it.
PROMOTED_TIP="$(promoted_tip)"
echo "Promoting stage tip $PROMOTED_TIP"

ledger_load VERSIONS.txt

# Where the plan is handed to run-migrations.sh, so migrations are gated on the
# version range each service actually moved through rather than on a git diff that
# assumes the previous deploy landed.
DEPLOY_PLAN_FILE="${DEPLOY_PLAN_FILE:-.deploy-plan.tsv}"

# `kubectl apply` returns as soon as the Deployment spec is patched, so a pod
# that never passes its startup probe would otherwise leave this job green while
# the rollout sat wedged. Every Deployment this run touches is verified with
# `kubectl rollout status` before the deploy moves on.
#
# Rollouts still go out in waves, but only three of them, and only to control
# version skew — everything internal, then the API gateway, then the browser
# bundle last. The seven-wave plan that predated the cluster move existed to keep
# at most one surge Pod per node pool; the new cluster's nodes absorb the whole
# surge footprint, so that constraint is gone. _bin/lib/rollout-waves.sh holds the
# plan and the reasoning.
#
# Deliberately longer than the manifests' progressDeadlineSeconds (300s) so the
# Deployment controller is the one to give up first. It marks the rollout
# Failed with a ProgressDeadlineExceeded reason that `rollout status` then
# prints, which beats the bare "timed out waiting for the condition" we would
# get from losing that race.
ROLLOUT_TIMEOUT="${DEPLOY_ROLLOUT_TIMEOUT:-360s}"
# How long to let a wave's superseded Pods finish terminating before the next
# wave surges. This was a capacity gate: `rollout status` returns as soon as the
# new ReplicaSet is complete, but the old Pod holds its memory reservation
# through terminationGracePeriodSeconds (30s, 45s for users-service), and on the
# old cluster starting the next wave before it was gone handed the scheduler an
# over-subscribed node.
#
# Defaults to 0 (skip the wait) now that there is headroom to spare — it bought
# nothing but ~30-45s per wave boundary. Set DEPLOY_DRAIN_TIMEOUT to a positive
# number of seconds to bring the gate back, e.g. while draining a node pool or
# after shrinking the cluster.
DRAIN_TIMEOUT="${DEPLOY_DRAIN_TIMEOUT:-0}"
# How many Deployments within one wave may be booting at once. Wave order is about
# version skew, not capacity, but capacity still bites inside a wave: main-pool is
# a single e2-small (940m allocatable, ~648m of it requested by kube-system — see
# k8s/prod/values/cert-manager-values.yaml), and every backend boot is CPU-bound
# (bundle parse + OpenTelemetry patching before app.listen) with a 350m limit.
# Surging all six backend services together starved them past their progress
# deadlines on 2026-10-07, 10-08 and three times on 10-10 — a different service
# each run — and the run that left users-service live ahead of its schema for four
# days was one of them. Batching the boots costs a minute or two per deploy.
# 0 removes the cap (every changed Deployment in a wave rolls at once).
MAX_CONCURRENT_ROLLOUTS="${DEPLOY_MAX_CONCURRENT_ROLLOUTS:-2}"

# Each Deployment's manifest is rendered with the image it should run before it is
# applied — see _bin/lib/render-manifest.sh for why the tag goes into the manifest
# rather than being `set image`d afterwards. Rendered files land here, keyed by
# Deployment name, and the wave walker below — not the order the service blocks
# happen to be written in — decides when each one is applied and starts rolling.
#
# Every registry service with a known tag is rendered, not only the ones behind: a
# service already on its published tag is rendered with that same tag, so applying
# its manifest reports `unchanged` instead of flipping it to `:latest`. A Deployment
# with no rendered file (redis, or a service whose tag could not be read from the
# cluster) is applied as written.
#
# Rendering happens at queue time, before any image is pushed and before any
# Deployment is touched: a manifest the renderer refuses stops the run with the
# cluster exactly as it was.
RENDERED_MANIFEST_DIR="$(mktemp -d)"

queue_image()
{
  local DEPLOYMENT=$1
  local IMAGE_NAME=$2
  local IMAGE_REF=$3

  render_deployment_manifest "$K8S_PROD_DIR/$DEPLOYMENT.yaml" "$IMAGE_NAME" "$IMAGE_REF" "$RENDERED_MANIFEST_DIR/$DEPLOYMENT.yaml"
  echo "Rendered $DEPLOYMENT with $IMAGE_REF"
}

# The manifest to apply for a Deployment: the rendered copy when there is one.
manifest_for()
{
  if [ -f "$RENDERED_MANIFEST_DIR/$1.yaml" ]; then
    echo "$RENDERED_MANIFEST_DIR/$1.yaml"
  else
    echo "$K8S_PROD_DIR/$1.yaml"
  fi
}

# ---------------------------------------------------------------------------
# Planning
#
# Nothing below touches the cluster. The plan is computed and printed in full, and
# a blocking verdict stops the run here — before any manifest is applied and before
# any image is promoted — so that a half-applied deploy is not a state this script
# can reach by way of an unpullable tag.
# ---------------------------------------------------------------------------

# The tag a Deployment is serving right now.
#
# Read before `kubectl apply` runs, not after. The manifests all pin `:latest`, and
# applying one unrendered resets the live image to exactly that — apply's three-way
# merge sets every manifest field whose live value differs, whatever the
# last-applied annotation says (this script used to assume otherwise, and left
# services on `:latest` between deploys). deploy_waves renders the intended tag into
# each manifest for that reason; the plan still snapshots the cluster first, so what
# it compares against is what was running, not what this run has since applied.
running_image_for()
{
  local DEPLOYMENT=$1
  local CONTAINER=$2

  kubectl get "deployment/$DEPLOYMENT" \
    -o jsonpath="{.spec.template.spec.containers[?(@.name==\"$CONTAINER\")].image}" \
    2>/dev/null || true
}

image_tag_of()
{
  case "$1" in
    *:*) printf '%s' "${1##*:}" ;;
    *) printf '' ;;
  esac
}

# Whether the Deployment's last rollout actually finished. The Pod template is what
# the plan compares against, and it moves to the new tag the moment apply runs —
# whether or not the Pod carrying that tag ever became Ready. rollout_is_complete
# (deploy-plan.sh) says which; this just feeds it the status fields.
#
# A Deployment kubectl cannot read reports as complete: there is nothing to restart,
# and the running-tag read for it has already come back empty and been handled.
deployment_rollout_complete()
{
  local FIELDS
  FIELDS="$(kubectl get "deployment/$1" \
    -o jsonpath='{.metadata.generation}|{.status.observedGeneration}|{.spec.replicas}|{.status.replicas}|{.status.updatedReplicas}|{.status.availableReplicas}' \
    2>/dev/null)" || return 0

  # Split on an explicit separator: jsonpath prints nothing for a status field the
  # controller has not set (availableReplicas at 0 is simply absent), and
  # whitespace splitting would collapse that gap and shift every later field.
  local GENERATION OBSERVED SPEC_REPLICAS STATUS_REPLICAS UPDATED AVAILABLE
  IFS='|' read -r GENERATION OBSERVED SPEC_REPLICAS STATUS_REPLICAS UPDATED AVAILABLE <<< "$FIELDS"

  rollout_is_complete "$GENERATION" "$OBSERVED" "$SPEC_REPLICAS" "$STATUS_REPLICAS" "$UPDATED" "$AVAILABLE"
}

# A Deployment's .metadata.generation, or nothing when it cannot be read (including
# before its first apply). Read either side of an apply — see apply_changed_spec.
deployment_generation()
{
  kubectl get "deployment/$1" -o jsonpath='{.metadata.generation}' 2>/dev/null || true
}

running_tag_for()
{
  image_tag_of "$(running_image_for "$1" "$2")"
}

# `docker manifest inspect` asks the registry without downloading layers, which is
# what makes a whole-plan existence check affordable. Not every Docker CLI build
# exposes it, so the fallback is a real pull — slower, but it answers the same
# question, and a probe that cannot run must not default to "exists": that is how
# the missing tag used to reach `docker pull` under `set -e` mid-loop.
DOCKER_MANIFEST_SUPPORTED=false
if docker manifest inspect --help >/dev/null 2>&1; then
  DOCKER_MANIFEST_SUPPORTED=true
fi

image_exists()
{
  if [ "$DOCKER_MANIFEST_SUPPORTED" = "true" ]; then
    docker manifest inspect "$1" >/dev/null 2>&1
  else
    docker pull "$1" >/dev/null 2>&1
  fi
}

# Promoting a stage image to its production repository is a retag: the same bytes
# under a different name. Doing it with `docker pull` + `docker tag` + `docker
# push` moved every layer of every rolling service through this container twice —
# down, then up — and all of it ran *before* the first Pod started rolling, so it
# was dead time on the deploy's wall clock with nothing else happening.
#
# `docker buildx imagetools create` does the same retag inside the registry: it
# copies the manifest and cross-repo-mounts the blobs, which Docker Hub supports
# because `therrapp/<svc>-stage` and `therrapp/<svc>` share a namespace. No layer
# crosses the network, and the multiple target tags are one call.
#
# Falls back to pull/tag/push when the buildx plugin is absent from the executor
# image, or when the registry refuses the mount — a change of base image should
# cost the old speed, not a failed deploy. `DEPLOY_REGISTRY_SIDE_RETAG=false`
# forces the old path without a code change, the same way the other overrides in
# this script work.
#
# One behavioural difference worth knowing: given a single-platform source,
# imagetools writes the target as a manifest list wrapping it rather than as a
# byte-identical copy, so the promoted tag's digest differs from the `-stage`
# tag's. Nothing here compares those digests — the plan resolves by tag, and
# containerd on GKE resolves a list to linux/amd64 like any multi-arch image —
# but a future check that does compare them needs to know.
DOCKER_IMAGETOOLS_SUPPORTED=false
if [ "${DEPLOY_REGISTRY_SIDE_RETAG:-true}" != "true" ]; then
  printMessageWarning "DEPLOY_REGISTRY_SIDE_RETAG is off — image promotion will pull and re-push layers."
elif docker buildx imagetools create --help >/dev/null 2>&1; then
  DOCKER_IMAGETOOLS_SUPPORTED=true
else
  printMessageWarning "docker buildx imagetools is unavailable — image promotion will pull and re-push layers."
fi

# promote_image <source> <target>...
promote_image()
{
  local SOURCE=$1
  shift

  local TARGET

  if [ "$DOCKER_IMAGETOOLS_SUPPORTED" = "true" ]; then
    local TAG_ARGS
    TAG_ARGS=()
    for TARGET in "$@"; do
      TAG_ARGS+=("--tag" "$TARGET")
    done

    if docker buildx imagetools create "${TAG_ARGS[@]}" "$SOURCE"; then
      return 0
    fi

    printMessageWarning "Registry-side retag of $SOURCE failed — falling back to pull/tag/push."
  fi

  docker pull "$SOURCE"
  for TARGET in "$@"; do
    docker tag "$SOURCE" "$TARGET"
    docker push "$TARGET"
  done
}

PLAN_KEYS=()
PLAN_DESIRED=()
PLAN_RUNNING=()
PLAN_RUNNING_IMAGES=()
PLAN_VERDICTS=()

BLOCKED=()

# Deployments whose template already holds the desired tag but whose last rollout
# never completed — the old Pod is still the one serving. Reported in the plan and
# restarted by deploy_waves, since apply will say `unchanged` for them.
WEDGED=()

# Services already on their desired tag, whose running image is no longer in the
# registry. Nothing to do for them this run — but the Pod cannot be rescheduled onto
# a node that has not cached the image, so a node replacement would strand the
# service. Reported every run rather than waiting for the reschedule to find it.
UNPULLABLE=()

for KEY in $(service_keys); do
  DEPLOYMENT="$(service_deployment "$KEY")"
  CONTAINER="$(service_container "$KEY")"
  IMAGE="$(service_image "$KEY")"
  SOURCES="$(service_sources "$KEY")"

  DESIRED="$(ledger_resolve "$KEY")"
  RUNNING_IMAGE="$(running_image_for "$DEPLOYMENT" "$CONTAINER")"
  RUNNING="$(image_tag_of "$RUNNING_IMAGE")"

  CHANGED_IN_MERGE=false
  # stdout only: the per-path "Found N files changed" lines would drown the plan
  # table, but a git failure on stderr still needs to be visible.
  if has_prev_diff_changes_any $SOURCES >/dev/null; then
    CHANGED_IN_MERGE=true
  fi

  IMAGE_EXISTS=false
  BUILD_STALE=false
  WOULD_ROLL_BACK=false

  if [ -n "$DESIRED" ]; then
    # "Did this service's code move on after the image we are about to deploy was
    # built?" If so the image under-represents the promotion, and deploying it
    # would leave the service stale with a green build — the exact failure this
    # rewrite exists to stop.
    if sources_changed_between "$DESIRED" "$PROMOTED_TIP" $SOURCES; then
      BUILD_STALE=true
    fi

    if image_exists "therrapp/$IMAGE-stage:$DESIRED"; then
      IMAGE_EXISTS=true
    fi

    # An accidental re-run of an older pipeline should not quietly downgrade
    # production, so a desired tag that is an ancestor of the running one is
    # reported rather than applied.
    if [ -n "$RUNNING" ] && [ "$RUNNING" != "$DESIRED" ] \
      && git merge-base --is-ancestor "$DESIRED" "$RUNNING" 2>/dev/null; then
      WOULD_ROLL_BACK=true
    fi
  fi

  VERDICT="$(plan_verdict "$DESIRED" "$RUNNING" "$IMAGE_EXISTS" "$BUILD_STALE" "$WOULD_ROLL_BACK" "$CHANGED_IN_MERGE")"

  PLAN_KEYS+=("$KEY")
  PLAN_DESIRED+=("$DESIRED")
  PLAN_RUNNING+=("$RUNNING")
  PLAN_RUNNING_IMAGES+=("$RUNNING_IMAGE")
  PLAN_VERDICTS+=("$VERDICT")

  if verdict_is_blocking "$VERDICT"; then
    BLOCKED+=("$KEY ($VERDICT): $(verdict_explanation "$VERDICT")")
  fi

  if [ "$VERDICT" = "up-to-date" ] && ! deployment_rollout_complete "$DEPLOYMENT"; then
    WEDGED+=("$DEPLOYMENT")
  fi

  # Probed against the image the Deployment actually holds, not against the -stage
  # tag the deploy path would pull: on main the two differ (the running one is the
  # retagged, un-suffixed copy), so the -stage tag's absence says nothing about
  # whether the running Pod could be recreated.
  #
  # Only when the probe is a cheap registry lookup. The `docker pull` fallback would
  # download a full image per up-to-date service purely to print a warning — and on a
  # convergent re-run, where every service is up-to-date, that is the whole set.
  if [ "$DOCKER_MANIFEST_SUPPORTED" = "true" ] && [ "$VERDICT" = "up-to-date" ] \
    && ! image_exists "$RUNNING_IMAGE"; then
    UNPULLABLE+=("$KEY is running $RUNNING_IMAGE, which the registry did not answer for")
  fi
done

print_plan()
{
  local TOTAL=${#PLAN_KEYS[@]}
  local INDEX=0

  printf '\n%-28s %-12s %-12s %s\n' "SERVICE" "RUNNING" "DESIRED" "VERDICT"
  printf -- '---------------------------------------------------------------------------\n'

  while [ "$INDEX" -lt "$TOTAL" ]; do
    printf '%-28s %-12s %-12s %s\n' \
      "${PLAN_KEYS[$INDEX]}" \
      "${PLAN_RUNNING[$INDEX]:0:10}" \
      "${PLAN_DESIRED[$INDEX]:0:10}" \
      "${PLAN_VERDICTS[$INDEX]}"
    INDEX=$((INDEX + 1))
  done

  printf -- '---------------------------------------------------------------------------\n'

  # Warnings are printed with their explanation so that pre-existing drift is
  # visible in the log every run, rather than only on the run that finally trips
  # over it.
  INDEX=0
  while [ "$INDEX" -lt "$TOTAL" ]; do
    if verdict_is_warning "${PLAN_VERDICTS[$INDEX]}"; then
      printMessageWarning "${PLAN_KEYS[$INDEX]}: $(verdict_explanation "${PLAN_VERDICTS[$INDEX]}")"
    fi
    INDEX=$((INDEX + 1))
  done

  if [ ${#UNPULLABLE[@]} -gt 0 ]; then
    local STRANDED
    for STRANDED in "${UNPULLABLE[@]}"; do
      printMessageWarning "$STRANDED — it may not reschedule onto a node without the image cached"
    done
  fi

  if [ ${#WEDGED[@]} -gt 0 ]; then
    local STUCK
    for STUCK in "${WEDGED[@]}"; do
      printMessageWarning "$STUCK holds its published tag but the last rollout never completed — it will be restarted and verified"
    done
  fi

  echo ""
}

print_plan
phase_done "plan (cluster reads + registry probes)"

# Written whether or not the deploy proceeds — a blocked run's plan is exactly what
# someone needs to read.
{
  INDEX=0
  while [ "$INDEX" -lt "${#PLAN_KEYS[@]}" ]; do
    printf '%s\t%s\t%s\t%s\n' \
      "${PLAN_KEYS[$INDEX]}" "${PLAN_RUNNING[$INDEX]}" "${PLAN_DESIRED[$INDEX]}" "${PLAN_VERDICTS[$INDEX]}"
    INDEX=$((INDEX + 1))
  done
} > "$DEPLOY_PLAN_FILE"

if [ ${#BLOCKED[@]} -gt 0 ]; then
  printMessageError "Refusing to deploy — the published images do not cover this promotion:"
  for PROBLEM in "${BLOCKED[@]}"; do
    printMessageError "  - $PROBLEM"
  done
  printMessageError ""
  printMessageError "Nothing has been applied to the cluster. The usual cause is a stage build that"
  printMessageError "did not finish before stage was merged to main: re-run the stage pipeline, let"
  printMessageError "it publish, merge the resulting VERSIONS.txt commit into main, and re-deploy."
  exit 1
fi

# ---------------------------------------------------------------------------
# Rollout
# ---------------------------------------------------------------------------

wait_for_rollouts()
{
  local DEPLOYMENT
  local FAILED
  FAILED=()

  for DEPLOYMENT in "$@"; do
    echo "Verifying rollout of $DEPLOYMENT (timeout $ROLLOUT_TIMEOUT)..."
    if kubectl rollout status "deployment/$DEPLOYMENT" --timeout="$ROLLOUT_TIMEOUT"; then
      printMessageSuccess "$DEPLOYMENT rolled out successfully."
    else
      printMessageError "$DEPLOYMENT failed to roll out."
      FAILED+=("$DEPLOYMENT")

      # Surface why, so the failure is actionable straight from the CI log
      # instead of requiring someone to open a shell against the cluster.
      echo "--- Recent events for $DEPLOYMENT ---"
      kubectl describe "deployment/$DEPLOYMENT" | tail -n 25 || true
      # Deployment-owned pods are always named "<deployment>-<rs>-<pod>", which is
      # a more dependable handle than reconstructing the label selector.
      kubectl get pods --no-headers | grep "^$DEPLOYMENT-" || true
      # Pod-level events. Both failure modes seen so far are reported against the
      # Pod, not the Deployment, so the describe above misses them: FailedScheduling
      # ("Insufficient memory"), and Failed image pulls — whose message carries the
      # registry's reason ("toomanyrequests" on 2026-09-20), which is the one line
      # that tells the rate-limit case apart from a tag that does not exist.
      kubectl get events --field-selector involvedObject.kind=Pod \
        --sort-by=.lastTimestamp --no-headers 2>/dev/null \
        | grep -E "pod/$DEPLOYMENT-" | grep -vE '[[:space:]]Normal[[:space:]]' | tail -n 10 || true
      echo "--- End events for $DEPLOYMENT ---"
    fi
  done

  if [ ${#FAILED[@]} -gt 0 ]; then
    printMessageError "Rollout failed for: ${FAILED[*]}"
    printMessageError "The previous pods are still serving (maxUnavailable: 0)."
    printMessageError "Roll back with: kubectl rollout undo deployment/<name>"
    return 1
  fi

  return 0
}

# Blocks until each Deployment's superseded Pods are actually gone. Best effort:
# a Pod stuck Terminating is worth a warning, not a failed deploy, since the
# rollout it belongs to has already been confirmed complete.
#
# A DRAIN_TIMEOUT of 0 (the default) skips the wait entirely.
wait_for_drain()
{
  if [ "$DRAIN_TIMEOUT" -le 0 ]; then
    return 0
  fi

  local DEADLINE=$((SECONDS + DRAIN_TIMEOUT))
  local PENDING

  while [ $SECONDS -lt $DEADLINE ]; do
    PENDING=""

    local DEPLOYMENT
    for DEPLOYMENT in "$@"; do
      # .status.replicas counts every non-terminated Pod the Deployment owns, so
      # it stays above .spec.replicas until the old Pod is fully gone.
      local CURRENT
      local DESIRED
      CURRENT="$(kubectl get "deployment/$DEPLOYMENT" -o jsonpath='{.status.replicas}' 2>/dev/null || echo "")"
      DESIRED="$(kubectl get "deployment/$DEPLOYMENT" -o jsonpath='{.spec.replicas}' 2>/dev/null || echo "")"

      if [ -n "$CURRENT" ] && [ -n "$DESIRED" ] && [ "$CURRENT" -gt "$DESIRED" ]; then
        PENDING="$PENDING $DEPLOYMENT"
      fi
    done

    if [ -z "$PENDING" ]; then
      return 0
    fi

    echo "Waiting for superseded pods to terminate:$PENDING"
    sleep 5
  done

  printMessageWarning "Superseded pods still terminating after ${DRAIN_TIMEOUT}s:$PENDING"
  printMessageWarning "Continuing — the next wave may contend for their memory."
  return 0
}

# Verifies the batch of Deployments the caller has started (its ROLLING array),
# then lets their superseded Pods drain. On failure, names everything that was
# never applied — the rest of this wave ($3...) and every later wave — and returns
# non-zero so deploy_waves stops.
#
#   $1  wave label, for messages
#   $2  index of the next wave in ROLLOUT_WAVES
#   $3… the members of this wave not yet applied
settle_rolling_batch()
{
  local WAVE_LABEL=$1
  local NEXT_WAVE_INDEX=$2
  shift 2

  printMessageNeutral "Rolling $WAVE_LABEL: ${ROLLING[*]}"

  if ! wait_for_rollouts "${ROLLING[@]}"; then
    printMessageError "Aborting deploy at $WAVE_LABEL."
    # Stopping here keeps the skew window closed in the safe direction: if the
    # backend never came up, the last thing we want is to hand browsers a new
    # bundle that calls it.
    local REMAINING
    REMAINING=("$@")
    local LATER
    for LATER in "${ROLLOUT_WAVES[@]:$NEXT_WAVE_INDEX}"; do
      REMAINING+=($LATER)
    done
    if [ ${#REMAINING[@]} -gt 0 ]; then
      printMessageError "Not deployed (still on the previous version): ${REMAINING[*]}"
    fi
    return 1
  fi

  wait_for_drain "${ROLLING[@]}"
}

# Walks the wave plan, rolling each wave to completion before starting the next.
# Within a wave, at most MAX_CONCURRENT_ROLLOUTS Deployments boot at once; an
# unchanged Deployment takes no slot.
#
# Both kinds of change are applied here: a manifest edit (probes, env, strategy,
# resources) rolls a Deployment just as an image bump does, so applying the
# Deployment manifests wave by wave — rather than in one directory-wide apply —
# is what keeps a manifest-only deploy ordered too.
deploy_waves()
{
  local WAVE_INDEX=0
  local WAVE

  for WAVE in "${ROLLOUT_WAVES[@]}"; do
    local WAVE_NAME="${ROLLOUT_WAVE_NAMES[$WAVE_INDEX]}"
    local WAVE_LABEL="wave $((WAVE_INDEX + 1))/${#ROLLOUT_WAVES[@]} ($WAVE_NAME)"
    WAVE_INDEX=$((WAVE_INDEX + 1))

    local ROLLING
    ROLLING=()
    local ROLLED_ANY=false
    local MEMBERS
    MEMBERS=($WAVE)
    local MEMBER_INDEX=0

    local DEPLOYMENT
    for DEPLOYMENT in "${MEMBERS[@]}"; do
      MEMBER_INDEX=$((MEMBER_INDEX + 1))
      local IS_ROLLING=false

      # The manifest pins `:latest`; the copy applied here has the image the service
      # should run rendered in (see queue_image), so one apply carries both the spec
      # and the version.
      #
      # `apply` prints "deployment.apps/<name> configured" when its patch was
      # non-empty and "unchanged" otherwise — but "configured" also covers a patch
      # the server found nothing to do with, so the generation either side decides
      # whether the spec actually moved (see apply_changed_spec). Together they
      # reconcile the manifest and tell us whether doing so started a rollout.
      local APPLY_OUTPUT GENERATION_BEFORE GENERATION_AFTER
      GENERATION_BEFORE="$(deployment_generation "$DEPLOYMENT")"
      APPLY_OUTPUT="$(kubectl apply -f "$(manifest_for "$DEPLOYMENT")")"
      echo "$APPLY_OUTPUT"
      GENERATION_AFTER="$(deployment_generation "$DEPLOYMENT")"
      # Matched per line, not against the whole blob: kubectl writes deprecation and
      # field-validation notices to stdout in some versions, and a suffix match on the
      # combined output then reads a rolling Deployment as "unchanged" — which skips
      # its `rollout status` verification and lets a wedged rollout report green.
      if printf '%s\n' "$APPLY_OUTPUT" | grep -q ' configured$' \
        && apply_changed_spec "$GENERATION_BEFORE" "$GENERATION_AFTER"; then
        IS_ROLLING=true
      elif ! deployment_rollout_complete "$DEPLOYMENT"; then
        # apply had nothing to change, but the previous rollout of this same
        # template is still stuck — its new Pod never became Ready, so the old one
        # is what is serving. Left alone it stays that way and this deploy reports
        # green over it. A restart gives the template a fresh ReplicaSet (and a
        # fresh attempt at the image pull, which is what wedged it on 2026-09-20),
        # and the rollout is then verified like any other.
        printMessageWarning "$DEPLOYMENT: manifest unchanged but its last rollout never completed — restarting it"
        kubectl rollout restart "deployment/$DEPLOYMENT"
        IS_ROLLING=true
      fi

      if [ "$IS_ROLLING" = "true" ]; then
        ROLLING+=("$DEPLOYMENT")
        ROLLED_ANY=true
      fi

      if [ "$MAX_CONCURRENT_ROLLOUTS" -gt 0 ] && [ ${#ROLLING[@]} -ge "$MAX_CONCURRENT_ROLLOUTS" ]; then
        settle_rolling_batch "$WAVE_LABEL" "$WAVE_INDEX" "${MEMBERS[@]:$MEMBER_INDEX}" || return 1
        ROLLING=()
      fi
    done

    if [ ${#ROLLING[@]} -gt 0 ]; then
      settle_rolling_batch "$WAVE_LABEL" "$WAVE_INDEX" || return 1
    fi

    if [ "$ROLLED_ANY" != "true" ]; then
      echo "Skipping $WAVE_LABEL — nothing changed."
      phase_done "$WAVE_LABEL — skipped"
    else
      phase_done "$WAVE_LABEL"
    fi
  done

  return 0
}

# Docker Hub pull credentials, refreshed on every deploy.
#
# Every Deployment in k8s/prod pulls through this Secret (assert_service_registry
# checks that). Without it the nodes pull anonymously, and Docker Hub caps anonymous
# pulls per source IP — every node shares one Cloud NAT egress — so a deploy that
# surges all six backend services at once can get some of them through and leave
# the rest in ImagePullBackOff on tags that exist. That happened on 2026-09-20.
#
# Sourced from the same DOCKERHUB_USER / DOCKERHUB_PASSWORD this job already logs in
# with. DOCKERHUB_PULL_TOKEN, when set, is used instead of the password so the
# cluster can hold a read-only access token rather than CI's write credential.
#
# Written once the plan has been accepted, ahead of every manifest that references
# it, so no Deployment is ever applied against a Secret that is not there yet.
if [ -z "${DOCKERHUB_USER:-}" ] || [ -z "${DOCKERHUB_PULL_TOKEN:-${DOCKERHUB_PASSWORD:-}}" ]; then
  printMessageError "DOCKERHUB_USER and DOCKERHUB_PASSWORD (or DOCKERHUB_PULL_TOKEN) must be set:"
  printMessageError "  the Deployments pull through the '$DOCKERHUB_PULL_SECRET_NAME' Secret, and this job is what writes it."
  exit 1
fi

kubectl create secret docker-registry "$DOCKERHUB_PULL_SECRET_NAME" \
  --namespace default \
  --docker-server=https://index.docker.io/v1/ \
  --docker-username="$DOCKERHUB_USER" \
  --docker-password="${DOCKERHUB_PULL_TOKEN:-$DOCKERHUB_PASSWORD}" \
  --dry-run=client -o yaml | kubectl apply -f -

# Kubectl Apply — everything except the Deployments.
#
# Services, Ingresses, PDBs, Certificates and the ServiceAccount cause no pod
# churn, so they are reconciled up front in one shot. The Deployment manifests
# are deliberately excluded and applied inside deploy_waves instead.
NON_DEPLOYMENT_MANIFESTS=()
for MANIFEST in "$K8S_PROD_DIR"/*.yaml; do
  case "$MANIFEST" in
    *-deployment.yaml) continue ;;
  esac

  # Directory-mode apply silently skips a file holding no objects, but naming
  # one explicitly with -f is an error, and k8s/prod has a fully commented-out
  # manifest (internal-ingress-service.yaml).
  if grep -qE '^[[:space:]]*[^#[:space:]]' "$MANIFEST"; then
    NON_DEPLOYMENT_MANIFESTS+=("-f" "$MANIFEST")
  fi
done

kubectl apply "${NON_DEPLOYMENT_MANIFESTS[@]}"
phase_done "apply non-Deployment manifests"

# Promote and queue every service whose running tag differs from its published tag.
#
# The old script gated this on `git diff HEAD^1`, which meant a service missed by
# one deploy stayed missed by every deploy after it: the range that would have
# named it had already scrolled past. Driving it from the running-vs-desired
# comparison instead makes the deploy convergent — whatever the cluster is behind
# on gets picked up here, regardless of which merge introduced it.
#
# NOTE: stage and main docker tags are essentially the same. The Docker container is
# interchangable and implements env variables injected by Kubernetes.
INDEX=0
while [ "$INDEX" -lt "${#PLAN_KEYS[@]}" ]; do
  KEY="${PLAN_KEYS[$INDEX]}"
  VERDICT="${PLAN_VERDICTS[$INDEX]}"
  DESIRED="${PLAN_DESIRED[$INDEX]}"
  RUNNING="${PLAN_RUNNING[$INDEX]}"
  RUNNING_IMAGE="${PLAN_RUNNING_IMAGES[$INDEX]}"
  INDEX=$((INDEX + 1))

  IMAGE="$(service_image "$KEY")"

  if [ "$VERDICT" != "deploy" ]; then
    echo "Skipping $KEY deployment ($VERDICT)"
    # Still rendered, with the image it is running, so that applying its manifest
    # (for a probe or env change, say) keeps it on that image. A service whose
    # Deployment could not be read, or that was found on `:latest`, has no known
    # tag to hold it at and is applied as written.
    if [ -n "$RUNNING" ] && [ "$RUNNING" != "latest" ]; then
      queue_image "$(service_deployment "$KEY")" "$IMAGE" "$RUNNING_IMAGE"
    fi
    continue
  fi

  # Rendered before the image is promoted, so a manifest that cannot take the tag
  # stops the run before anything has been pushed.
  queue_image "$(service_deployment "$KEY")" "$IMAGE" "therrapp/$IMAGE$SUFFIX:$DESIRED"

  # Only main needs the promotion: it rolls the un-suffixed repo, so those tags
  # have to exist. On stage the cluster pulls `-stage:<sha>` directly, and the
  # plan above has already proved that tag is in the registry — the `docker pull`
  # that used to run here as well was downloading an image nothing then used.
  if [[ "$CURRENT_BRANCH" == "main" ]]; then
    promote_image "therrapp/$IMAGE-stage:$DESIRED" \
      "therrapp/$IMAGE:$DESIRED" \
      "therrapp/$IMAGE:latest"
  fi
done

echo "Manifests rendered for every service; image bumps queued for those behind their published version"
phase_done "promote images to the production repository"

# Roll the queued images out wave by wave, failing the deploy if any pod never
# reached Ready. Runs before migrations so we never migrate the schema underneath a
# rollout that is already wedged.
#
# The failure is trapped rather than left to `set -e`, because ending the job here
# is what caused the 2026-09-20 outage. deploy_waves failed on an unrelated
# ImagePullBackOff in the messages/websocket/maps wave; `set -e` ended the job on
# the spot; and users-service — which had already rolled onto the savings build in
# an earlier wave — was left serving new code against a pre-savings schema. Every
# Friends with Habits check-in 500'd on `column "savedAmount" of relation
# "habit_checkins" does not exist` until a human ran the migrations by hand, two
# days later.
#
# So the ordering intent is kept exactly — a service that did not reach its desired
# tag is not migrated underneath, and MIGRATE_ONLY_SERVICES below is what enforces
# that — while the services that *did* roll still get the schema their code expects.
# The deploy still fails; it just no longer leaves production inconsistent on its
# way out.
WAVES_OK=true
if ! deploy_waves; then
  WAVES_OK=false
fi

# The migratable services that actually reached their desired tag. Checked against
# the cluster rather than assumed from the wave that carried them: a service can be
# in a wave that reported success and still be short of its tag, and that is exactly
# the case where migrating underneath it would be wrong.
MIGRATABLE_ROLLED=()
INDEX=0
while [ "$INDEX" -lt "${#PLAN_KEYS[@]}" ]; do
  KEY="${PLAN_KEYS[$INDEX]}"
  VERDICT="${PLAN_VERDICTS[$INDEX]}"
  DESIRED="${PLAN_DESIRED[$INDEX]}"
  INDEX=$((INDEX + 1))

  [ "$VERDICT" = "deploy" ] || continue
  is_migratable_service "$KEY" || continue

  if [ "$(running_tag_for "$(service_deployment "$KEY")" "$(service_container "$KEY")")" = "$DESIRED" ]; then
    MIGRATABLE_ROLLED+=("$KEY")
  else
    printMessageWarning "$KEY is not on its intended version — its migrations are deferred."
  fi
done

# Run any pending database migrations for services this deploy actually moved.
# Reuses the freshly rolled-out pods (which already have the Cloud SQL proxy + DB
# secrets). Additive/expand-contract migrations only. Set
# RUN_MIGRATIONS_ON_DEPLOY=false to skip. See run-migrations.sh.
#
# This also verifies every migratable service's schema is caught up with the code it
# is running, whichever deploy left the work behind — so it fails the job when a
# service is ahead of its schema, rather than leaving that to be discovered by users.
MIGRATIONS_OK=true
if ! DEPLOY_PLAN_FILE="$DEPLOY_PLAN_FILE" MIGRATE_ONLY_SERVICES="${MIGRATABLE_ROLLED[*]}" \
  ./_bin/cicd/run-migrations.sh; then
  MIGRATIONS_OK=false
fi
phase_done "database migrations"

if [ "$WAVES_OK" != "true" ]; then
  printMessageError "Deploy failed during rollout. Services that did roll have been migrated;"
  printMessageError "those that did not are still on their previous version and were left alone."
  exit 1
fi

if [ "$MIGRATIONS_OK" != "true" ]; then
  printMessageError "Rollout succeeded but migrations did not — see above."
  exit 1
fi

# Confirm the cluster ended up where the plan said it would. `rollout status`
# already proved the pods came up; this proves they came up on the intended tag,
# which is the half that used to go unchecked — and it closes the loop on the
# failure this rewrite is about, because a service still short of its desired tag
# after a "successful" deploy now fails the job instead of waiting to be noticed.
DRIFTED=()
INDEX=0
while [ "$INDEX" -lt "${#PLAN_KEYS[@]}" ]; do
  KEY="${PLAN_KEYS[$INDEX]}"
  VERDICT="${PLAN_VERDICTS[$INDEX]}"
  DESIRED="${PLAN_DESIRED[$INDEX]}"
  INDEX=$((INDEX + 1))

  [ "$VERDICT" = "deploy" ] || continue

  FINAL="$(running_tag_for "$(service_deployment "$KEY")" "$(service_container "$KEY")")"
  if [ "$FINAL" != "$DESIRED" ]; then
    DRIFTED+=("$KEY (running ${FINAL:-none}, expected $DESIRED)")
  fi
done

if [ ${#DRIFTED[@]} -gt 0 ]; then
  printMessageError "Deploy finished but these services are not on their published version:"
  for PROBLEM in "${DRIFTED[@]}"; do
    printMessageError "  - $PROBLEM"
  done
  exit 1
fi

phase_done "verify final tags"

printMessageSuccess "All services are running their published version."

# VERSIONS.txt is deliberately NOT rewritten here.
#
# This job used to truncate it and push the empty file to main, which is what made
# stage and main disagree about a file neither is edited by hand — every back-merge
# then carried a conflict whose wrong resolution silently re-pointed the next deploy
# at an arbitrary SHA. The ledger has one writer (publish.sh, on stage) and main only
# reads it. Re-running this job is idempotent without the truncation, because the
# plan above compares against the cluster rather than against a file it just cleared.
