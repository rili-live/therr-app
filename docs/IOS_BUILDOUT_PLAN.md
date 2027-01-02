# iOS Buildout Plan

Started 2026-11-17. Tracking issue: **#3209**. The tickets are its sub-issues, IOS-01 to IOS-20.
To continue the work in any session, run **`/ios-buildout`**. It picks the next ticket this
machine can do, in plan order, and keeps this file and the issues in step.

This is the plan for bringing the iOS app back after the RN 0.83 → 0.86.3 upgrade and the
months of Android-only work that followed it. It is the reference future sessions read
before touching `TherrMobile/ios/**`. Update it as tickets land:

- tick the status table
- add each native fix to the build log (§ Build log)
- record decisions where marked

## Order of work

1. **Therr first, on `general`.** `niche/HABITS-general` inherits everything from `general`,
   so every native fix made for Therr reaches Habits on the next merge down.
2. **Then Friends with Habits, on `niche/HABITS-general`.** Habits needs its own bundle
   identity, plus the `general`-side server and web changes that point at it.
3. **Developer account, signing and App Store last.** The membership was renewed on 2027-01-02,
   so this phase is open. IOS-17 comes first (App IDs, APNs key, App Store Connect key), then
   IOS-18. IOS-08, the real-APNs half of IOS-09, IOS-15 and IOS-16 also wait on IOS-17.
   **The Therr update is published first, then Friends with Habits** (§ Decisions, 2027-01-02). The
   account steps for both can be done together.

## Where iOS stands (audit, 2026-11-17)

Nothing below was compiled. The audit read the files on `origin/general` and
`origin/niche/HABITS-general`, and the RN 0.86.3 sources. Treat each finding as "very likely",
to be confirmed by IOS-05.

Correction (2026-12-09): the audit missed one earlier build. On 2026-10-09 a Therr Debug build
on RN 0.86.3 did compile and launch on a simulator under Xcode 26.3, using local workarounds
that were never committed. They are in § Build log, and IOS-05 should start from them.

Correction (2026-12-09, IOS-03): `RNFBAppCheck` was already in `general`'s `Podfile.lock`; only its
checksums were wrong. See § Build log.

| Area | Finding | Ticket |
|---|---|---|
| Build verification | No CI job compiles the mobile app. `TherrMobile/ios/` was last changed by a merge on 2026-09-16. The iOS half of the 0.86.3 upgrade has never been built from committed code (see the correction above) | IOS-05, IOS-10 |
| Pods | `Podfile.lock` is at RN 0.86.3 but is missing `RNFBAppCheck`, although `@react-native-firebase/app-check` is a dependency. The niche's lockfile has it, so the branches disagree. The Podfile maps `Therr_Debug`/`Therr_Release` configs that do not exist, and forces `ONLY_ACTIVE_ARCH=NO` on every pod | IOS-03 |
| Ruby toolchain | `Gemfile` pins `cocoapods < 1.15`, but the lockfile was written by 1.15.2. The 0.86.3 template's constraints differ (and add Ruby 3.4 gems) | IOS-01 |
| AppDelegate | Subclasses `RCTAppDelegate`, which is deprecated in 0.86.3. BootSplash is initialized in `createRootViewWithBridge`, which the new-arch `RCTRootViewFactory` path never calls. It only calls `customizeRootView` | IOS-04 |
| Entitlements | The **Debug** configuration has no `CODE_SIGN_ENTITLEMENTS`. `TherrDebug.entitlements` is unused, so Debug builds have no push, no Sign in with Apple and no universal links | IOS-07 |
| Google sign-in | iOS passes the iOS OAuth client as `webClientId` and never sets `iosClientId`. The dev iOS client's reversed-id URL scheme is not in Info.plist (only prod's is) | IOS-07 |
| Brand switching | `_bin/switch-brand.sh` copies the iOS plist to `ios/TherrMobile/`, which does not exist. Xcode reads `ios/GoogleService-Info.plist`. There is no iOS example in `_bin/firebase/` | IOS-02 |
| npm scripts | `ios` has a stray comma and an unneeded bundle step. `ios:clean` deletes a path that exists on one machine. `build:release:ipa` does not archive | IOS-02 |
| Dev networking | `env-config.js` dev uses `localhost` for iOS. That is fine on the simulator, but a phone cannot reach it, and there is no host override | IOS-08 |
| Orientation | iOS allows all four orientations; Android is `portrait` | IOS-06 |
| Android-only native modules | `EdgeToEdge` and `InitialIntent` (general), `HabitsWidget` and `InstallReferrer` (niche), and Play Billing via react-native-iap (niche) are all gated on `Platform.OS === 'android'`. iOS needs either no entry point or its own implementation | IOS-06, IOS-09, IOS-13, IOS-14, IOS-16 |
| App Check | `appCheck.ts` returns no token on iOS. iOS phone sign-in therefore always gets the gateway's strict SMS lane (US/CA, small budget) | IOS-15 |
| Habits identity | The niche branch changes the Android `applicationId` but not `PRODUCT_BUNDLE_IDENTIFIER` (`com.therr.mobile.Therr`), the display name or the associated domains. An iOS Habits build today *is* the Therr app | IOS-11 |
| Push routing | `iosApnsTopic` for HABITS is deliberately Therr's bundle id. The guard test reads `general`'s pbxproj, so it can never see a niche bundle id | IOS-12 |
| Universal links | Fixed 2026-12-16: Therr's hosts serve Therr's app id, and habits.therr.com (404 before) serves the Habits one, for only the links that app opens. A new Habits deep link in `Layout.tsx` also needs a rule in `therr-client-web/src/utilities/wellKnownAssets.ts` | IOS-12 |
| Signing | Release is pinned to manual profiles "Therr App Distribution 5-3-22 / 4-5-24". `eas.json` has no iOS profiles | IOS-18 |
| Versions | Therr iOS is `1.71.0 (213)`; Android is `3.18.0 (462)`. Habits iOS has never had a version | IOS-11, IOS-18 |
| Info.plist hygiene | Privacy-manifest reason keys sit in Info.plist, where they do nothing. 26 `LSApplicationQueriesSchemes`. Background `location` is declared, and Habits has no background location | IOS-19 |
| Apple account | Renewed 2027-01-02. The Therr listing `id1569988763` survived the lapse and is public again, at version 1.69.2 from 2024-11-02. `com.therr.habits` has no listing yet | IOS-17, IOS-20 |

### Facts worth not re-deriving

- RN 0.86.3 requires **iOS 15.1** (`min_ios_version_supported`) and **Xcode ≥ 16.1**. App Store
  uploads need the current SDK (Xcode 26.x).
- RN 0.86.3 installs `React-Core-prebuilt` and `ReactNativeDependencies`, so no `RCT-Folly` pod is
  built from source. The old Xcode 26 patch to `folly/lang/New.h` is gone from the Podfile; it is
  needed again only if someone switches RN back to building its dependencies from source.
- `react-native-edge-to-edge` ships no iOS pod, so its absence from `Podfile.lock` is correct.
- New architecture is on (`RCTNewArchEnabled` in Info.plist). The bridge path is legacy; do not
  add code that depends on `RCTBridge`.
- `use_frameworks! :linkage => :static` is required for Firebase's Swift pods. Keep it.
- `AppDelegate` reads `GOOGLE_APIS_IOS_KEY` through **react-native-config** (`RNCConfig`), not
  react-native-dotenv. An empty key gives a blank map with no error.
- The `react-native+0.86.3.patch` JS hunk (`StyleSheet.absoluteFillObject`) applies to iOS too.
  Its Kotlin hunk does not.
- An iOS simulator can display pushes without an Apple account: drag a `.apns` file onto it,
  or run `xcrun simctl push <device> <bundle-id> payload.apns`. Real APNs delivery needs the
  APNs key in Firebase (IOS-17).
- A free personal signing team cannot sign Push, Sign in with Apple or Associated Domains.
  On-device Debug with real entitlements needs the paid membership.

## Phases and tickets

Status: ☐ open · ◐ in progress · ☑ done. Branch: G = `general`, H = `niche/HABITS-general`.

**Needs** is what a session must have to do the ticket:
- `any`: works anywhere, including a Linux cloud session
- `mac`: Xcode and a simulator
- `device`: a physical iPhone, plus the Mac
- `account`: Apple Developer access, held by a person
- `human`: a console step only a person can do (Firebase, Google Cloud, App Store Connect)
- `decision`: the user must choose first. The recommendation is in § Decisions.

"Any to write; mac to verify" means the code can be written anywhere, but its acceptance boxes
can only be ticked after a Mac build.

**After** lists the tickets that must be closed first. `/ios-buildout` reads these two columns
to pick the next ticket, so keep them current when a ticket's scope changes.

### Phase 0: dev environment

| ID | Issue | Branch | Status | Needs | After | Summary |
|---|---|---|---|---|---|---|
| IOS-01 | #3210 | G | ☑ | mac (Gemfile/docs: any) | — | Mac toolchain (Xcode, Ruby/CocoaPods), Gemfile aligned to the 0.86.3 template, iOS section in `SECRETS_AND_LOCAL_BOOTSTRAP.md` |
| IOS-02 | #3211 | G | ☑ | any | — | Fix `switch-brand.sh` iOS plist path, add an iOS vault example, tidy the `ios*` npm scripts, add `ios:<brand>` aliases. |

### Phase 1: Therr on the simulator

| ID | Issue | Branch | Status | Needs | After | Summary |
|---|---|---|---|---|---|---|
| IOS-03 | #3212 | G | ☑ | mac | IOS-01 | Regenerate Pods with the pinned CocoaPods, clean up Podfile and pbxproj (Flipper, configs, `ONLY_ACTIVE_ARCH`, Folly patch). The Xcode 26 RNFB settings are left to IOS-05, which can prove them with a build |
| IOS-04 | #3213 | G | ☑ | mac | IOS-01 | `RCTReactNativeFactory` AppDelegate; BootSplash moved to `customizeRootView`. Universal links confirmed in IOS-07 |
| IOS-05 | #3214 | G | ☑ | mac | IOS-01, IOS-03, IOS-04 | First green Debug simulator build; record every fix in § Build log |
| IOS-06 | #3215 | G | ☑ | mac | IOS-05 | Simulator smoke test on iPhone 17 and iPhone SE. Results in § Simulator smoke test; the one failure, #3409, was fixed and passed its simulator re-test 2026-12-23 |
| IOS-07 | #3216 | G | ☑ | mac + human (Google and Apple sign-in) | IOS-05 | Debug entitlements; explicit Google web and iOS clients; links that start the app. Google and Apple sign-in completed on the simulator against the local API, and Google against prod with a Release build (2026-12-14) |

### Phase 1b: device and push

| ID | Issue | Branch | Status | Needs | After | Summary |
|---|---|---|---|---|---|---|
| IOS-08 | #3217 | G | ☐ | device + account | IOS-07, IOS-17 | Physical iPhone against the local stack (host override, signing per developer, hardware checks). Needs the paid team: a free personal team cannot sign the Debug entitlements |
| IOS-09 | #3218 | G | ◐ | mac; real APNs: device + account | IOS-07 (real APNs: IOS-17) | Push end to end. Simulator half done 2026-12-15: taps route from background and killed states, and a push that arrives in the foreground is kept in Notification Center and routes from there. Only real APNs is left, and it waits on IOS-17 |

### Phase 1c: keep it from rotting

| ID | Issue | Branch | Status | Needs | After | Summary |
|---|---|---|---|---|---|---|
| IOS-10 | #3219 | G | ☑ | any + decision | IOS-05 | GitHub Actions compiles the app for the simulator when its native inputs change (`.github/workflows/ios-compile.yml`). Shown to pass, and to fail on a deliberate compile error, on 2026-12-15. A run takes 20 to 30 minutes. When GitHub is short of Macs it cancels the job after 15 minutes in the queue with no steps run: re-run it |

### Phase 2: Friends with Habits on iOS

| ID | Issue | Branch | Status | Needs | After | Summary |
|---|---|---|---|---|---|---|
| IOS-11 | #3220 | H | ☑ | mac + human (Firebase, Google Cloud) + decision | IOS-05, general merged into niche | `com.therr.habits` 1.0.0 (1), installed beside Therr. Google sign-in works with its own client, and its push token is stored for `habits`/`ios` (simulator, 2026-12-16) |
| IOS-12 | #3221 | G | ◐ | push half: any + decision; check: device | IOS-11; push half: a Habits iOS build with testers | Done 2026-12-16, safe to deploy at any time: users-service accepts Apple sign-in from `com.therr.habits`, and habits.therr.com serves its own association file. **On hold (user, 2026-12-16):** the Habits APNs topic, its brand → bundle-id manifest (**decision**) and the guard test |
| IOS-13 | #3222 | H | ☑ | mac | IOS-11 | Habits simulator build and smoke test; Android-only features show no dead entry points on iOS. Built and walked 2026-12-22 (§ Habits simulator smoke test) |

### Phase 2b: iOS parity features

| ID | Issue | Branch | Status | Needs | After | Summary |
|---|---|---|---|---|---|---|
| IOS-14 | #3223 | H + G | ☑ | mac | IOS-13 | Free tier only on iOS (§ Decisions). App `6d9d0e652` and `6c88daa93`, server `f28d42e82`. Seen on the iPhone SE simulator 2026-12-22 with the server reporting a store: no price or offer in Settings, the side menu, the weekly recap or the limit screens. StoreKit has no ticket yet |
| IOS-15 | #3224 | G (+H) | ☐ | account + mac | IOS-17 (Habits half: IOS-11) | App Attest for App Check, so iOS phone sign-in leaves the strict lane |
| IOS-16 | #3225 | H | ☐ | mac | IOS-13, IOS-17 | WidgetKit widget (post-launch; create the App Group with the App ID in IOS-17) |

### Phase 3: Apple Developer, signing, App Store

| ID | Issue | Branch | Status | Needs | After | Summary |
|---|---|---|---|---|---|---|
| IOS-17 | #3226 | n/a | ◐ | account (human) | — | Membership renewed 2027-01-02. Left: record the renewal date, App IDs and capabilities, the APNs key on both iOS apps in the one Firebase project (`therr-app`), App Store Connect API key |
| IOS-18 | #3227 | G (+H) | ◐ | any to write; account to run + decision | IOS-17 | Written 2027-01-02 for Therr, not yet run: automatic signing, the EAS iOS profile, the runner config script. Left: EAS variable `GOOGLE_SERVICE_INFO_PLIST`, Apple credentials on EAS, a signed upload, iOS checks in `/mobile-release-preflight`, the same for Habits |
| IOS-19 | #3228 | G + H | ◐ | any to edit; mac to validate | IOS-05 (Habits half: IOS-13) | App Review readiness: privacy manifest, Info.plist, background modes, account deletion, export compliance |
| IOS-20 | #3229 | G + H | ☐ | account (human) | IOS-18, IOS-19 | App Store Connect records and listings, TestFlight beta, iOS badges on the web, email the waitlist (#3049) |

### Dependencies

```
IOS-01 ─┬─> IOS-03 ─┐
IOS-02 ─┘           ├─> IOS-05 ─┬─> IOS-06
         IOS-04 ────┘           ├─> IOS-07 ─> IOS-08 ─> IOS-09 (real APNs needs IOS-17)
                                ├─> IOS-10
                                └─> merge general → niche ─> IOS-11 ─> IOS-13 ─> IOS-14
                                                              └─ IOS-12 (ships with IOS-11)
IOS-17 ─> IOS-08, IOS-15, IOS-18 ─> IOS-19 ─> IOS-20
```

## Branch rules that bite here

- Every native fix to `TherrMobile/ios/**` that is not brand identity lands on **`general`**,
  then merges down. Fixing it only on the niche branch means Therr never gets it, and the next
  merge conflicts.
- Brand identity lands on **`niche/HABITS-general` only**: bundle id, display name, entitlements
  domains, the `GoogleService-Info.plist` choice, usage-string copy, icons, iOS version numbers.
  After every `general` → niche merge, run `/split-branch-prs verify-brand`. That merge is a
  silent fast-forward that can un-brand the app.
- **`Podfile.lock` conflicts between the branches are expected** (Habits drops background-geolocation and
  adds react-native-iap/Nitro). Resolve them by re-running `pod install` on the branch, never by
  picking a side.
- The **push-service change for Habits iOS (IOS-12) is backend and lands on `general`**, timed to
  ship when Habits iOS builds reach testers. Switching `iosApnsTopic` early drops every data-only
  push to anyone still running Habits JS in the Therr binary. The Apple sign-in and link-file half
  of IOS-12 does not have to wait.

## Local iOS quickstart (verified end to end from a clean clone, 2026-12-09)

```bash
# once per machine: Xcode 26.x, Node 24.12 (.nvmrc), rbenv
# details: SECRETS_AND_LOCAL_BOOTSTRAP.md § iOS (TherrMobile): Mac setup
# from the repo root, first time and after shared-library changes: Metro bundles the compiled lib/ output
npm install --legacy-peer-deps
for lib in therr-js-utilities therr-styles therr-react; do npm --prefix therr-public-library/$lib run build; done
cd TherrMobile
rbenv install -s "$(cat .ruby-version)"          # Ruby 3.3.7
bundle install                                   # CocoaPods 1.15.2 from Gemfile.lock
npm install --legacy-peer-deps                   # public registry only, no credentials needed
                                                 # re-run after every general <-> niche switch, before pod install
# put the plist in ../_bin/firebase/therr/ first (see ../_bin/firebase/README.md)
../_bin/switch-brand.sh therr                    # copies it to ios/ and checks its BUNDLE_ID
echo "GOOGLE_APIS_IOS_KEY=..." >> .env           # read by react-native-config in AppDelegate
npm run ios:pod:install                          # bundle exec pod install; never a bare `pod`
npm start                                        # terminal 1
npm run ios                                      # terminal 2 (Therr_Debug scheme)
```

Uninstalling the app does not sign you out on iOS: the Keychain keeps the session. Use a new
simulator (`xcrun simctl create`) to see the signed-out screens.

Debug builds carry the push, Sign in with Apple and Associated Domains entitlements. The simulator
does not need an account for them. A physical iPhone needs the paid team (IOS-17): a free personal
team cannot sign them.

## Build log

Record every native fix needed to build or run on iOS here: date, pod or file, error, fix, ticket.
This log is what makes the Habits build (IOS-13) and the next RN upgrade quick.

| Date | Component | Error | Fix | Ticket |
|---|---|---|---|---|
| 2026-10-09 | RNFBApp (Xcode 26.3) | `include of non-modular header inside framework module` | Fixed 2026-12-09 in the Podfile `post_install`: `CLANG_ALLOW_NON_MODULAR_INCLUDES_IN_FRAMEWORK_MODULES = YES` on the RNFB pods. The two `*_ENABLE_EXPLICIT_MODULES=NO` flags used in October are not needed | IOS-05 |
| 2026-10-09 | RNFBMessaging, RNFBCrashlytics (Xcode 26.3) | `declaration of 'RCTConvert' must be imported from module 'RNFBApp…'` | Fixed 2026-12-09 in the Podfile `post_install`: `CLANG_ENABLE_MODULES = NO` on every RNFB pod except RNFBApp | IOS-05 |
| 2026-10-09 | react-native-date-picker 5.0.13 | Red box at launch: `Module provider RNDatePickerManager does not conform to RCTModuleProvider` | Fixed 2026-12-09 with `patches/react-native-date-picker+5.0.13.patch`, which drops the invalid `modulesProvider` entry. RN was already skipping it and finding the module through `RCT_EXPORT_MODULE`. The modal picker still opens on the simulator | IOS-05 |
| 2026-12-09 | Toolchain | none | Recorded for reference: Xcode 26.3 (17C529), Ruby 3.3.7, Bundler 2.5.22, CocoaPods 1.15.2, xcodeproj 1.25.1 | IOS-01 |
| 2026-12-09 | Gemfile | `cocoapods < 1.15` contradicted `Podfile.lock` (1.15.2) | Adopted the 0.86.3 template Gemfile and regenerated `Gemfile.lock`. `xcodeproj < 1.26.0` is what holds CocoaPods at 1.15.2. `bundle install` passes on Ruby 3.3.7 and 3.4.1 from the same lockfile | IOS-01 |
| 2026-12-09 | `project.pbxproj`, `main.jsbundle` | Not hit; found by reading. The app target listed the gitignored `ios/main.jsbundle` as a resource, so a clean checkout could not build without first running `ios:bundle`, even for Debug | Removed the reference along with the `ios:bundle` script. Debug loads from Metro; in Release the "Bundle React Native code and images" phase writes the bundle. Debug confirmed in IOS-05; confirm Release at the first archive (IOS-18) | IOS-02 |
| 2026-12-09 | `Podfile.lock` | About 100 local pods changed checksum with no version change | The old lockfile was written by a bare `pod` on Ruby 2.7.6. Its JSON writer prints an empty array across three lines, and CocoaPods hashes that text. Regenerated through `bundle exec` on Ruby 3.3.7; a clean clone at another path then gives no diff. Expect the same one-time churn on `niche/HABITS-general` | IOS-03 |
| 2026-12-09 | `node_modules` left over from the niche branch | None printed. `react-native-background-geolocation` was missing and `ios/Pods` held `NitroIap`, so `pod install` would have dropped `RNBackgroundGeolocation` from `general`'s lockfile | Run `npm install --legacy-peer-deps` after switching branches, before `pod install` | IOS-03 |
| 2026-12-09 | Podfile, `project.pbxproj` | Not hit; dead settings | Removed the Folly patch, the `Therr_Debug`/`Therr_Release` configuration mappings (those are schemes, not configurations), the forced `ONLY_ACTIVE_ARCH = NO` (pods now build one architecture in Debug, all in Release), and the Flipper, SonarKit, `FirebaseInstanceID` and `FirebaseCoreDiagnostics` entries. Built and launched in IOS-05 | IOS-03 |
| 2026-12-09 | react-native-maps 1.27.2 (Google) | Crash when the map mounts: `NSRangeException: minZoom was greater than maxZoom`. The crash report blames `setCameraTargetBounds:`, which is a misread symbol | On the new architecture an omitted `maxZoomLevel` reaches iOS as `0`. `ClusteredMapView` now always passes one on iOS. Any other `MapView` given `minZoomLevel` needs the same | IOS-05 |
| 2026-12-09 | `AppDelegate.mm` | None printed; the splash never appeared | BootSplash starts from `customizeRootView`, the only root-view hook the new architecture calls. Keep `RCTReactNativeFactory`'s delegate in a strong property: the factory holds it weakly | IOS-04 |
| 2026-12-09 | react-native-paper `Surface` | None printed; an empty panel showed below dialogs | On iOS Paper puts `maxHeight` on an inner layer, so a percentage is taken twice. Give dialogs a pixel `maxHeight` (`BaseModal`) | IOS-06 |
| 2026-12-09 | RN `Image` (new architecture) | None printed; spinners stayed on loaded images | For a cached image iOS delivers `onLoadEnd` **before** `onLoadStart`. Never switch a loading state back on in `onLoadStart` (`BaseImage`) | IOS-06 |
| 2026-12-09 | react-native-youtube-iframe 1.4.2 | `Error 153: Video player configuration error` | Upgraded to 2.4.1, which loads the player from an https page, so YouTube gets a referrer. JavaScript only, no pod change | IOS-06 |
| 2026-12-10 | Debug entitlements | None printed; Debug was signed with no entitlements | Debug now signs `TherrDebug.entitlements`, and both files list `www.therr.com`. Without a team Xcode signs simulator builds as `FAKETEAMID`, which is not the team in the live association file. Links were confirmed with `DEVELOPMENT_TEAM=22AN4MZ6H5` added to the `xcodebuild` command; never commit it to Debug | IOS-07 |
| 2026-12-10 | Google sign-in 16.1.2 | None printed | Without `iosClientId` the library uses the client in `GoogleService-Info.plist`, so dev was signing in with the prod client all along. `env-config.js` now names both: `googleOAuth2IosClientId` signs in, `googleOAuth2WebClientId` is the token's audience. A brand with its own iOS client changes only the first, plus its URL scheme in `Info.plist` | IOS-07 |
| 2026-12-14 | Google sign-in on the simulator | None printed; after scanning Google's QR code and choosing a passkey, the phone hangs | Not an app fault: a cross-device passkey needs Bluetooth, which the simulator lacks. On Google's page choose **Try another way** → password. Apple sign-in needs an Apple Account signed in under the simulator's Settings | IOS-07 |
| 2026-12-14 | Release configuration, simulator | None; recorded because it was in doubt | `run-ios --mode Release` builds and launches on a simulator although Release is pinned to manual distribution profiles: simulator builds need no profile. It talks to prod (`__DEV__` is false) and keeps the Debug build's Keychain session, so sign out first | IOS-07 |
| 2026-12-14 | Push in the foreground (RNFB 21.14) | None printed; SpringBoard logged `shouldPresentAlert: NO` and did not keep the push | With no `firebase.json`, RNFB's foreground presentation options default to none, so a push that arrives while the app is open is never shown and never reaches Notification Center. `TherrMobile/firebase.json` now sets `["badge", "list"]`: no banner, kept in Notification Center. RNFB writes it into Info.plist at build time, so rebuild after changing it | IOS-09 |
| 2026-12-14 | `xcrun simctl push` | None printed; a tap opened the app and routed nowhere | A payload without `gcm.message_id` is not FCM's to RNFB, so `onNotificationOpenedApp` and `getInitialNotification` never see it. `TherrMobile/ios/push-payloads/` copies what FCM delivers. The simulator also gets a real APNs token (80 bytes) and an FCM token with no Apple account | IOS-09 |
| 2026-12-14 | Driving the Simulator from computer use | None; background clicks and drags did not reach the simulated screen | Use accessibility presses (the banner, the Simulator's Home button), and `Device > Lock` to see Notification Center without a swipe | IOS-09 |
| 2026-12-15 | `Podfile.lock`: AppAuth, GoogleSignIn, GTMAppAuth | None printed; `pod install` on a clean machine changed three checksums with no version change | Their maintainers marked them deprecated on CocoaPods, which edits the published podspec. A Mac that cached the old one keeps writing the old checksum. Refreshed with `npm run ios:pod:update`; do that when a checksum flips back and forth between machines. The newest versions are deprecated too, so later releases of Google sign-in may not come through CocoaPods | IOS-10 |
| 2026-12-16 | CocoaPods registry | None | It became read-only on 2026-12-02, so pods are frozen at the versions published by then. Existing versions still install. Google sign-in and Firebase now release through Swift Package Manager only: #3526 | IOS-10 |
| 2026-12-16 | Habits app identity | None | The bundle id, version and localized permission texts (`ios/Therr/{en,es,fr}.lproj/InfoPlist.strings`) were added with the `xcodeproj` gem (`bundle exec ruby`), which rewrites `project.pbxproj` with no unrelated changes. `PRODUCT_NAME` stays `Therr`: it names the binary and the Swift module, and users never see it | IOS-11 |
| 2026-12-22 | Habits Debug build | None | Built first time after `npm install` and `pod install` on the niche branch, with no native fix and no lockfile change | IOS-13 |
| 2026-12-22 | Local backend: `users-service` container | None in the app; a proof photo was saved as hidden from the pact | The container's webpack watcher had been killed on 2026-12-10 while the service kept serving that build. If the app and the backend disagree, compare the date of `build/server.js` first. `npm run build:dev` in the service rebuilds it and nodemon restarts it | IOS-13 |
| 2026-12-22 | Both apps, Debug build | None | Therr without LogRocket, Habits also without background fetch: `ios: null` in `react-native.config.js`, then `pod install`. A library left out this way must not be imported on iOS if it touches its native half at import | IOS-19 |
| 2027-01-02 | Therr Release, device archive | None | First Release archive for a real iPhone on RN 0.86.3: `xcodebuild archive`, unsigned, Xcode 26.3, iOS 26.2 SDK. No native fix needed. LogRocket is absent from the app | IOS-18 |
| 2027-01-02 | EAS iOS images | Not hit; from Expo's docs | `latest` is Xcode 27. Apps built with it launch on iOS 27 only if they use the UIKit scene life cycle, which `AppDelegate.mm` does not. The profile is pinned to an Xcode 26 image. Apple requires the iOS 27 SDK from April 2027, so the scene change has to land before then | IOS-18 |
| 2027-01-02 | react-native-config on EAS | Not hit; found by reading | It reads `GOOGLE_APIS_IOS_KEY` only from a `.env` file, never from the environment, so an EAS build would have shipped a blank map. `_scripts/eas-write-ios-config.sh` writes the file | IOS-18 |

## Simulator smoke test (IOS-06, 2026-12-09)

Therr Debug on iPhone 17 (Dynamic Island) and iPhone SE (3rd gen), iOS 26.2, against the local
stack. Fixes are in `25a494a24` and `a3392749e` unless noted. IOS-13 repeats this list for Habits (next section).

| Area | Result | Notes |
|---|---|---|
| Safe areas | pass | Header, button menu, landing screens and side menu on both phones |
| Status bar | pass | Light, dark and retro |
| Keyboard | pass after fixes | Action sheets opened behind the keyboard. Login and register hid the next field and the button. DM and thought reply were fine |
| Dialogs and overlays | pass after fixes | Launch prompts stacked; the EULA opened at launch and again after every sign-in, but not when creating; empty panel under dialogs; disclosure text was black on dark and retro |
| Map | pass | Tiles, clusters, user location and "Search this area" |
| Permissions | pass after fixes | The prompts all work: location while using, then always; camera, photos, contacts, notifications. After a denial nothing led to Settings, and choosing an existing photo asked for the camera (#3409). Re-tested 2026-12-23: with camera, contacts or location denied, a message opens Settings, and an existing photo needs only the photo library. The re-test found one more: adding a moment with location denied led nowhere, or opened the editor with the map's fallback position. Fixed the same day. The simulator opens Settings on its main page, not the app's own; check that on a real iPhone (IOS-08) |
| Media | pass after fixes | Photo library and cropper work; YouTube previews needed the upgrade above. The `UserMedia` webview is not imported anywhere, so there was nothing to test |
| Sound and haptics | pass | Every `rewardFeedback.ts` entry point runs without a crash. Real output is IOS-08 |
| Android-only modules | pass | No-ops |
| Orientation | pass | Stays portrait when the phone is turned (`411e5e85d`). Tried on the iPhone 17 only |
| VoiceOver | partly checked | Landing and the create forms were one unreachable element; fixed. Twice the whole screen also vanished from the accessibility tree after a dialog, until the next launch or screen. Cause unknown; check with real VoiceOver in IOS-08 |

No red box or error on cold start → login → map → feed → DM → settings. The notices left are
library deprecations, listed in `LogBox.ignoreLogs` in `App.tsx`.

Not covered: syncing contacts after allowing it, the
event form past its group-role check, and iPad.

## Habits simulator smoke test (IOS-13, 2026-12-22)

Habits Debug (`com.therr.habits`) on iPhone 17 and iPhone SE (3rd gen), iOS 26.2, against the
local stack, signed in as two seed users who share a pact. The side menu (`ef06cb494`)
and onboarding (`6ddd291ed`) fixes are on `general`. The rest are on `niche/HABITS-general`: `6d9d0e652`, `a97b358fb`, `b3b99bcff` and
`48c9ee49b`.

| Area | Result | Notes |
|---|---|---|
| Check-in, streak, pact | pass | Create from a template, invite, accept, check in on both sides, streak and celebrations. After the backend rebuild (§ Build log), check-in and the proof photo were repeated; create, invite and accept were not |
| Proof photo | pass | Library, cropper, upload, content check, shared with the pact. The partner's pact chat shows the "Photo proof" label but not the picture, because `IMAGE_KIT_URL_PRIVATE` is not set in the local `.env`; production sets it. Choosing a library photo no longer asks for the camera (#3409, re-tested 2026-12-23) |
| Billing | pass after fixes | iOS has no store, so the paywall, the free-limit screen and the upgrade nudge no longer offer a purchase. Free tier only for now (IOS-14) |
| Widget, install referrer, App Check | pass | No entry point; no-ops in code |
| Splash | pass | The logo keeps its size and place from launch screen to app |
| Safe areas, status bar | pass | Both phones; light on both, dark on the SE. Retro not tried |
| Keyboard | pass after fixes | Save and Cancel were behind the keyboard on the note form, and Next on the username step |
| Dashboard | pass after fixes | An empty strip stayed above the first card after a celebration |
| Permissions | pass | Notifications, camera, photos and contacts ask with the Habits name and text. With the camera or contacts denied, a message opens Settings (2026-12-23) |
| Orientation | pass | Stays portrait on the SE |
| Onboarding | pass after fixes | Username, picture, invite, first habit, day 1 check-in. Usernames were autocorrected, and "Share a Link" was a thin strip. Phone verification skipped: it sends a real SMS |
| Account deletion | pass | Settings → Manage Account. The user row and habit data are gone, and the app returns to the landing screen. In the dialog a divider crosses the text and two icons show as "?" (their names are not in the icon font); not iOS-only, not fixed |
| Companion, journal, feed, friends, settings | pass | |
| VoiceOver | partly checked | The side menu was one unlabelled element, and the buttons inside habit and pact cards were unreachable; both fixed. For IOS-08 with real VoiceOver: the accessibility tree is sometimes empty after navigating, although the views' own flags are correct; links inside a sentence (Settings, "Manage Account") did nothing when activated; and most buttons are not announced as buttons, because `BaseButton` sets no `accessibilityRole` |

The local backend holds live SES and Twilio credentials: sign-up, password reset, invites and
account deletion send real mail. Block the address in `main."blacklistedEmails"` first.

Not covered: claiming a pact from a link, which needs universal links. `ClaimPactLanding` is a web screen;
the app claims in `Layout.tsx`. Habits has no local reminders to test: they are server pushes, so
they belong to IOS-09.

## App Review audit (IOS-19, 2026-12-22)

What each line of the ticket's checklist came to, checked against the built apps.

| Item | Therr (`general`) | Habits (`niche/HABITS-general`) |
|---|---|---|
| Privacy keys in Info.plist | Removed; they did nothing there | Same |
| `PrivacyInfo.xcprivacy` | `NSPrivacyTracking` = false added. `pod install` merges the pods' reasons into this file, so don't trim them by hand | Same |
| Background modes | `location` stays: "background location" in Settings uses it. Explain it in the review notes | Push notifications only. Background fetch is left out of the iOS app (`react-native.config.js`); nothing used it |
| Usage strings | Rewritten to say why, and localized (`ios/Therr/{en,es,fr}.lproj`) | Already done in IOS-11 |
| Apple Music | Removed, with the `MediaLibrary` permission handler that needed it | Same |
| Microphone | Stays and says it isn't used: `react-native-audio-api` links the recording API, and Apple rejects an upload that links it with no string | Same |
| Motion | Stays: background location uses it | Stays and says it isn't used: Reanimated links CoreMotion |
| Location | The map now waits for permission before showing the person's dot. Turning the dot on was itself the request, so the system prompt covered our disclosure | Strings stay, Always included, and say it isn't used. `react-native-geolocation-service` throws at import without its native half, and it links the Always request |
| Session recording | Off on iOS (§ Decisions) | Same |
| Terms before posting (1.2) | Signing up records acceptance. An account the server creates for someone invited by email starts without it (102 such accounts had signed in to production by 2026-12-23), and only the map's create buttons asked. Now the app asks once at launch or after sign-in (`EulaPromptModal` in `Layout.tsx`), and declining signs out. Checked on the iPhone 17 simulator 2026-12-23: shown after a fresh sign-in, tapping outside does not close it, Agree saves and it is not asked again after a relaunch. Not seen: the message when saving fails (unit test only). Still open: signing up with Google or Apple from the Login screen records acceptance without showing the terms | Same code, and the only check Habits has: it has no map. Same checks passed in the Habits app 2026-12-23, plus the prompt for a saved session at launch, and Log Out, which returns to sign-in. The text names Therr, not Friends with Habits |
| Query schemes | 26 → 18, the map apps `react-native-map-link` looks for | None: Habits has no maps |
| Account deletion | Deletes the account and its data, reachable in Settings (checked in IOS-13). Uploaded photos go too, except ones a surviving space or group still uses (#3603). In production this needs the buckets' 2-year retention policy removed first (`WORK_IN_PROGRESS.md` § Account deletion removes uploaded photos) | Same |
| Sign in with Apple | On sign-in and sign-up | Same screens, not gated by brand |
| Paid features | IOS-14 | IOS-14 |
| iPad | Stays, unchanged. The live 1.69.2 listing supports iPad, so Apple won't accept dropping it | iPhone only (§ Decisions) |
| Export compliance | `ITSAppUsesNonExemptEncryption` = false | Same |
| Archive → Validate | Not run: it needs a signed archive (IOS-17, then IOS-18) | Same |

### What Apple changed since 1.69.2 (checked 2027-01-02)

Read on Apple's own pages except where noted.

| Rule | Date | Where we stand |
|---|---|---|
| New age-rating answers, "Shared Location" and "Dating and Relationships", for **every** app. Dating makes an app 18+ | **2027-01-12** | To do in App Store Connect for Therr, before any build |
| Built with Xcode 26 and the iOS 26 SDK | since 2026-04-28 | Xcode 26.3: fine |
| Built with the iOS 27 SDK, targeting iOS 15 or later | April 2027, no day given | Target is 15.1. Needs Xcode 27 and the scene life cycle by then (§ Build log) |
| Guideline 1.2 rewritten: filter content before it is posted, report it, block users, publish contact details, and act on reports | 2026-10-16 | Gaps below |
| Age checks in some US states (Texas, California; more to come). Apple says App Review does not check this; the duty is the developer's | varies | Open: a legal question first, then the Declared Age Range API |
| EU trader status | since 2025-02-17 | Account step |

**Guideline 1.2 gaps.** All three were written on `claude/message-reports` on 2027-01-02. The server part
must be in production before Therr is submitted; it has not been deployed, and the buttons have not been
seen on a device.
- **Reporting:** a direct message (long press, then the flag) and a group message (the flag by the time).
  Rows go to `main."messageReports"` with a copy of the text.
- **Someone is told:** users-service emails the admin addresses once per new report of a person, a
  message, a group or a post. The email holds ids, not text. There is no review screen; read the row in
  the database. Apple expects action within 24 hours.
- **Filter:** objectionable words in direct, group and pact chat messages are stored as asterisks (pact chat:
  #4013, in users-service). The list is English first. Elsewhere it marks posts and thoughts as mature and refuses group names, and
  Sightengine checks images in posts.
- **Still open, for Friends with Habits:** check-in notes shown in pact chat are not masked (#4014).

## Friends with Habits: App Store setup

For the account holder. Steps 1 to 7 can be done now; the rest need a build. Never paste a key or a
password into a chat or an issue.

1. **Agreements.** App Store Connect → Business: accept the latest agreement and declare EU trader
   status. An app record cannot be created before the agreement is signed.
2. **App ID.** developer.apple.com → Identifiers → + → App IDs → App. Explicit bundle id
   `com.therr.habits`, description "Friends with Habits". Turn on App Attest, App Groups
   (`group.com.therr.habits`), Associated Domains, Push Notifications and Sign in with Apple.
3. **Push key.** Keys → + → Apple Push Notifications service. Download the `.p8` (offered once) and
   keep it with its Key ID in the password manager. Firebase → project `therr-app` → Cloud Messaging:
   upload it for **both** iOS apps.
4. **Upload key.** App Store Connect → Users and Access → Integrations → App Store Connect API: a team
   key with the App Manager role. Keep the `.p8`, Key ID and Issuer ID in the password manager.
5. **App record.** Apps → + → New App: iOS, name `Friends with Habits: Partners` (29 of 30
   characters), English (U.S.), bundle id `com.therr.habits`, SKU `friends-with-habits-ios`, Full Access.
   The bundle id cannot change after the first upload. Note the app's Apple ID number.
6. **App information.** Subtitle `Share a streak with a friend` (28 of 30). Category Health & Fitness,
   then Productivity. Privacy policy `https://habits.therr.com/privacy-policy`. Regulated medical
   device: no. Not made for kids.
7. **Price.** Free, no in-app purchases. Choose the countries.
8. **Age rating.** User-generated content: yes. Messaging and chat: yes. Shared location: no. Dating and
   relationships: no. Health or wellness topics: yes. Advertising: no. Answer the rest as the app is.
9. **App privacy.** A draft from the code comes before this step (IOS-20). Nothing is used for tracking.
10. **Listing.** Description, keywords, support URL and screenshots. The Play text cannot be pasted in:
    it names Google Play, sells the Founder Pass and offers Plus for inviting friends, none of which
    exist on iOS. `habits.therr.com` also has no support page yet (404), and Apple wants one with contact details.
11. **Review details.** A demo account that does not expire, already in a pact with a second account,
    plus notes: free tier only, how to report and block, how to delete the account.
12. **TestFlight.** Install the first build from an internal group and check it on an iPhone, including
    push. External testers need Apple's beta review first.
13. **Submit** with manual release, so the web badges and the waitlist email go out when it is live.

## Decisions

Record each decision with its date and the reason, as the tickets resolve them.

| Decision | Choice | Date | Ticket |
|---|---|---|---|
| Habits iOS bundle id | `com.therr.habits`, the same as the Android `applicationId`. Not `com.therr.mobile.habits`, the wrong APNs topic from the 2026-08-07 bug. Its Firebase iOS app is in the shared `therr-app` project, next to the Android one | 2026-12-16 | IOS-11 |
| Habits name under the icon | `Habits`. iOS cuts off "Friends with Habits"; the store listing keeps the full name | 2026-12-16 | IOS-11 |
| Google's sign-in page for Habits | Open. It says "Therr" with Therr's logo, because Google shows one name per Cloud project and both apps share `therr-app`. Rename it to cover both, or give Habits its own project | | IOS-20 |
| Google Maps in the Habits iOS app | Removed separately, not in IOS-11: it touches shared map screens and the live Android app. The backlog item stays | 2026-12-16 | IOS-11 |
| APNs-topic guard for niche bundle ids | (recommended committed manifest) | | IOS-12 |
| iOS orientation | Portrait only, matching Android: the layouts were only ever tuned for portrait. `UIRequiresFullScreen` is set as well, because the app also targets iPad and Apple rejects a portrait-only iPad app without it | 2026-12-09 | IOS-06 |
| iOS CI compile gate | GitHub Actions, unsigned simulator Debug build, only when native inputs change (`.github/workflows/ios-compile.yml`). Chosen over a CircleCI macOS job because the repo is public, so GitHub's macOS runners are free, and its path filters keep a Mac from starting on other changes | 2026-12-15 | IOS-10 |
| Paid features on iOS | Free tier only to start: no price, offer or purchase link on iOS. StoreKit comes later, if paid conversion on Android justifies it | 2026-12-22 | IOS-14 |
| iOS push in the foreground | No banner; kept in Notification Center (`firebase.json`: `badge`, `list`). A banner over the open app is noise, for example a DM banner inside that thread, while dropping the push entirely loses it. Android still shows nothing in the foreground | 2026-12-14 | IOS-09 |
| Build/submit pipeline | EAS. Android already ships through it, it can manage the Apple certificates, and it can build on a Mac when the cloud quota runs out | 2027-01-02 | IOS-18 |
| Therr iOS marketing version | Match Android, starting at 3.18.18, so support and analytics can compare the two. The build number stays separate and only goes up: 214 is next | 2027-01-02 | IOS-18 |
| Session recording on iOS | Off. LogRocket recorded release builds with no consent and no visible indicator, which guideline 2.5.14 requires. Its pod is left out of the iOS app; Android still records | 2026-12-22 | IOS-19 |
| Habits on iPad | iPhone only. iPad owners can still run it in a phone-sized window. iPad can be added later, but Apple does not allow removing it once released | 2026-12-22 | IOS-19 |
| Apple Developer membership | Renewed 2027-01-02 for team `22AN4MZ6H5`, to ship Friends with Habits. It had lapsed by 2026-12-14. Next renewal date: not recorded yet | 2027-01-02 | IOS-17 |
| Which app goes to the App Store first | Therr: an update to the live listing, numbered above 1.69.2. Friends with Habits follows as 1.0.0 once Therr is published. Therr's listing is already public on a 2024 build, and its review will show what Apple objects to today | 2027-01-02 | IOS-20 |

## Related

- `TherrMobile/CLAUDE.md`: module resolution, patches, edge-to-edge, push
- `docs/MULTI_BRAND_ARCHITECTURE.md`, `docs/NICHE_APP_SETUP_STEPS.md`
- `docs/APP_CHECK.md`: read before IOS-15
- `docs/SECRETS_AND_LOCAL_BOOTSTRAP.md`: gains an iOS section in IOS-01
- `docs/WORK_IN_PROGRESS.md` § iOS buildout (#3209) and § iOS demand tracking (#3049)
- Skills: `/ios-buildout` to continue the plan, `/mobile-dep-guard` after any pod or npm change, `/mobile-crash-guard` after `main/**`
  changes, `/split-branch-prs` for every general → niche hop, `/push-notification-guard` for IOS-09/12
