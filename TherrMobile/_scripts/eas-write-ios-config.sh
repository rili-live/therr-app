#!/usr/bin/env bash
#
# Writes the gitignored files an iOS build needs on an EAS runner. Does nothing on Android.
#
#   ios/GoogleService-Info.plist  from the EAS file variable GOOGLE_SERVICE_INFO_PLIST
#   .env                          with GOOGLE_APIS_IOS_KEY. AppDelegate reads it through
#                                 react-native-config, which reads only the file, never the
#                                 environment. Without it the map is blank, with no error.
#
# A missing value stops the build here: both mistakes would otherwise reach TestFlight.
set -euo pipefail

[ "${EAS_BUILD_PLATFORM:-}" = "ios" ] || exit 0

cd "$(dirname "${BASH_SOURCE[0]}")/.."

if [ -n "${GOOGLE_SERVICE_INFO_PLIST:-}" ]; then
    cp "$GOOGLE_SERVICE_INFO_PLIST" ios/GoogleService-Info.plist
fi
if [ ! -f ios/GoogleService-Info.plist ]; then
    echo "eas-write-ios-config: GOOGLE_SERVICE_INFO_PLIST is not set" >&2
    exit 1
fi

app_bundle_id="$(sed -nE 's/.*PRODUCT_BUNDLE_IDENTIFIER = (com\.therr\.[A-Za-z.]+);.*/\1/p' ios/Therr.xcodeproj/project.pbxproj | sort -u)"
if ! grep -qF "<string>${app_bundle_id}</string>" ios/GoogleService-Info.plist; then
    echo "eas-write-ios-config: the Firebase plist is not for ${app_bundle_id}" >&2
    exit 1
fi

if [ ! -f .env ]; then
    if [ -z "${GOOGLE_APIS_IOS_KEY:-}" ]; then
        echo "eas-write-ios-config: GOOGLE_APIS_IOS_KEY is not set" >&2
        exit 1
    fi
    printf 'GOOGLE_APIS_IOS_KEY=%s\nGOOGLE_APIS_ANDROID_KEY=%s\n' \
        "$GOOGLE_APIS_IOS_KEY" "${GOOGLE_APIS_ANDROID_KEY:-}" > .env
fi

echo "eas-write-ios-config: iOS config is in place for ${app_bundle_id}"
