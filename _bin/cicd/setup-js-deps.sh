#!/bin/bash
# Install dependencies and build the shared libraries for the checks that run directly on
# Node: lint, type-checking and the client Jest suites. Not used by the Docker images.
#
# Usage: ./_bin/cicd/setup-js-deps.sh [root] [mobile] [libs]     (default: all three)
#
#   root    the root node_modules
#   mobile  TherrMobile/node_modules, a separate install that the root one does not cover
#   libs    therr-js-utilities and therr-react, whose compiled lib/ output is gitignored and
#           which every consumer imports from
#
# Each part is skipped when it is already in place, so in CI the js_setup job does the work
# once and the jobs after it only restore the result. Run by hand, or in a job whose cache
# was evicted, the same script does whatever is missing.

set -e

source ./_bin/lib/colorize.sh

STAMP_NAME=".therr-setup-stamp"

# Identifies an install by what decides its contents. The stamp lives inside node_modules,
# so `npm ci`, which starts by deleting that directory, also discards it.
install_fingerprint()
{
  { node --version; cat "$1/package.json" "$1/package-lock.json"; } | git hash-object --stdin
}

install_packages()
{
  local DIR=$1
  local STAMP="$DIR/node_modules/$STAMP_NAME"
  local FINGERPRINT
  FINGERPRINT="$(install_fingerprint "$DIR")"

  if [ "$(cat "$STAMP" 2>/dev/null)" = "$FINGERPRINT" ]; then
    printMessageSuccess "Dependencies in $DIR are already installed"
    return 0
  fi

  printMessageNeutral "Installing dependencies in $DIR..."
  (cd "$DIR" && npm ci --legacy-peer-deps --ignore-scripts)
  echo "$FINGERPRINT" > "$STAMP"
  printMessageSuccess "Dependencies in $DIR installed"
}

# Identifies a library build by the content of everything that feeds it, uncommitted edits
# included: the libraries themselves, the shared build config and the installed packages.
libs_fingerprint()
{
  local INPUTS=(therr-public-library _bin/generate-declaration-barrels.js package-lock.json
    webpack.parts.js babel.config.json global-config.js tsconfig.base.json tsconfig.strict.json)

  {
    node --version
    git rev-parse HEAD
    git diff HEAD -- "${INPUTS[@]}"
    git ls-files --others --exclude-standard -z -- "${INPUTS[@]}" | xargs -0 -I '{}' git hash-object '{}'
  } | git hash-object --stdin
}

build_libs()
{
  local FINGERPRINT
  local LIB
  FINGERPRINT="$(libs_fingerprint)"

  # In this order: therr-react builds against the compiled therr-js-utilities.
  for LIB in therr-js-utilities therr-react; do
    local DIR="therr-public-library/$LIB"

    if [ "$(cat "$DIR/lib/$STAMP_NAME" 2>/dev/null)" = "$FINGERPRINT" ]; then
      printMessageSuccess "$LIB is already built"
      continue
    fi

    printMessageNeutral "Building $LIB..."
    (cd "$DIR" && npm run build) || {
      printMessageError "Failed to build $LIB"
      return 1
    }
    echo "$FINGERPRINT" > "$DIR/lib/$STAMP_NAME"
    printMessageSuccess "$LIB built"
  done
}

[ "$#" -gt 0 ] || set -- root mobile libs

for PART in "$@"; do
  case "$PART" in
    root) install_packages . ;;
    mobile) install_packages TherrMobile ;;
    libs) build_libs ;;
    *)
      printMessageError "Unknown part: $PART (expected root, mobile or libs)"
      exit 1
      ;;
  esac
done
