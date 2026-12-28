# Claude Code Instructions - TherrMobile

## Overview

React Native 0.86.3 mobile app (iOS + Android) for the Therr social platform. React 19.2.3. Has its own `package.json` isolated from the monorepo root. Android namespace `app.therrmobile`; `applicationId` varies by niche (`app.therrmobile` on Therr, `com.therr.habits` on Friends with Habits). Native code in Kotlin. New Architecture (`newArchEnabled=true`) + Hermes.

## Directory Structure

```
TherrMobile/
├── main/
│   ├── App.tsx                    # Root component
│   ├── Layout.tsx                 # Navigation stack + brand context
│   ├── getStore.tsx               # Redux store setup
│   ├── interceptors.ts            # Axios request/response interceptors
│   ├── socket-io-middleware.ts    # WebSocket via socket.io
│   ├── components/                # Reusable UI (ButtonMenu, Input, Modals, etc.)
│   ├── routes/                    # Screen components (~30 route dirs)
│   │   ├── index.tsx              # Route config with AccessLevel guards
│   │   ├── Map/                   # Geo features (largest route, 25+ files)
│   │   ├── Areas/                 # Nearby, Bookmarked, Drafts
│   │   ├── Connect/               # User discovery
│   │   ├── DirectMessage/         # 1-on-1 messaging
│   │   ├── Groups/                # Community features
│   │   └── ...
│   ├── redux/                     # Mobile-only actions + reducers (extends therr-react)
│   ├── styles/themes/             # light (default), dark, retro
│   ├── locales/                   # i18n: en-us, es, fr-ca
│   ├── config/brandConfig.ts      # Brand variation selector (THERR, TEEM, HABITS)
│   ├── constants/                 # App constants (map, carousel, notifications)
│   └── utilities/                 # getConfig, pushNotifications, contacts
├── env-config.js                  # Dev/prod API URLs, feature flags, OAuth IDs
├── metro.config.js                # Module resolution (see gotchas below)
├── babel.config.js                # Module resolver + deprecated prop types shim
├── resolver/react-native/         # Proxy for deprecated ViewPropTypes etc.
├── patches/                       # patch-package patches (applied via postinstall)
├── android/                       # Native Android (Kotlin)
├── ios/                           # Native iOS
└── package.json
```

## Build & Dev Commands

```bash
# Install deps (always use --legacy-peer-deps)
npm install --legacy-peer-deps

# Start Metro bundler
npm start

# iOS
npm run ios                  # Build + run on simulator (Debug scheme)
npm run ios:clean            # Nuke Pods, DerivedData, reinstall pods
npm run ios:pod:install      # Just reinstall CocoaPods
npm run ios:bundle:release   # Check that the release JS bundles (Xcode makes its own for a Release build)

# Android
npm run android              # Build + run on emulator
npm run android:device       # Run on physical device (sets up adb reverse)
npm run android:emulator     # Launch Pixel_9 AVD
npm run android:clean        # Clean Gradle build dirs
npm run build:release        # AAB for Play Store
npm run build:release:apk    # APK for sideloading

# Testing & Linting
npm test                     # Jest (uses root node_modules jest)
npm run lint:fix             # ESLint auto-fix
npm run lint                 # Check for remaining errors
```

> **iOS is mid-rebuild.** The native iOS project has not been compiled against RN 0.86.3.
> Before touching `ios/**`, read `docs/IOS_BUILDOUT_PLAN.md` (tracking issue #3209) for the
> audit, the ticket order and the build log, and add any native fix you make to that log.
> To pick up the next ticket, run `/ios-buildout`.

## Environment Config

`env-config.js` holds dev/prod settings:
- **Dev**: API at `localhost:7770` (iOS) or `10.0.2.2:7770` (Android emulator)
- **Prod**: API at `api.therr.com`, WebSocket at `websocket-service.therr.com`
- **Feature flags**: `featureFlags` object toggles nav tabs, content types, social features
- **`.env` file**: Required for `GOOGLE_APIS_ANDROID_KEY` and `GOOGLE_APIS_IOS_KEY` (loaded via `react-native-dotenv`)

`main/utilities/getConfig.ts` selects dev or prod based on `__DEV__`.

## Module Resolution (Important Gotchas)

The module resolution is complex due to the monorepo. Understanding this prevents hard-to-debug runtime errors:

1. **Metro config** (`metro.config.js`):
   - `extraNodeModules` maps `therr-react` and `therr-js-utilities` to their compiled `lib/` dirs
   - React, react-native, Redux packages resolve to TherrMobile's local `node_modules` (not root) to prevent duplicate singletons
   - Root copies of react/react-native/redux are **blocklisted** via regex
   - **Axios singleton fix**: All axios imports forced to single CJS file (`axios/dist/browser/axios.cjs`) to avoid dual-singleton bug
   - **use-latest-callback fix**: Forced to root copy to avoid CJS/ESM mismatch

2. **Babel config** (`babel.config.js`):
   - `module-resolver` aliases `shared` -> `../node_modules`
   - Custom `resolvePath` redirects `react-native` imports to `resolver/react-native/` which provides deprecated prop type polyfills (for older libraries)
   - `react-native-reanimated/plugin` **must be last** in plugins array

3. **TypeScript paths** (`tsconfig.json`):
   - `therr-react/*`, `therr-js-utilities/*`, `therr-styles/*` -> compiled `lib/` dirs
   - `shared/*` -> root `node_modules/*`

4. **Patches** (`patches/`, applied via `postinstall`):
   - `react-native+0.86.3.patch`
   - `@react-native-community+slider+5.1.2.patch`
   - `react-native-actions-sheet+0.9.8.patch`
   - `react-native-tab-view+3.5.2.patch`
   - `react-native-nitro-modules+0.35.10.patch`
   - `react-native-screens+4.27.0.patch` (RTTI fix required for New Architecture)
   - `react-native-worklets+0.11.4.patch` (prefab headers race fix for Reanimated 4)
   - `react-native-date-picker+5.0.13.patch` (iOS only: drops a `modulesProvider` entry that RN
     rejects with a full-screen red box at every launch. It patches `package.json`, which
     patch-package skips by default, so regenerate with
     `npx patch-package react-native-date-picker --exclude '^$' --include '^package\.json$'`)

   Patch filenames pin an **exact** version. When you bump a patched package the
   patch stops applying — regenerate it rather than renaming the file. Run
   `/mobile-dep-guard` after any dependency change; it cross-checks every patch
   against the installed (or lockfile-resolved) version.

   `react-native+0.86.3.patch` carries **two** hunks. Besides the `StatusBarModule.kt`
   one described under § Edge-to-Edge, it restores `StyleSheet.absoluteFillObject`,
   which 0.86 removed from `Libraries/StyleSheet/StyleSheetExports.js`. Our own code no
   longer uses it, but several dependencies still spread it — react-native-paper's
   `Modal` (so every `<Dialog>`), `Menu`, `FABGroup`, `BottomNavigationBar`,
   `TouchableRipple`, `ActivityIndicator`; react-native-bootsplash;
   react-native-country-picker-modal. Spreading `undefined` is legal JS and yields `{}`,
   so those overlays silently lose `position: 'absolute'` and lay out in flow instead —
   a Paper dialog drops to the bottom of the screen and its scrim covers only part of it,
   with no error anywhere. Unlike the Kotlin hunk, this one is JS and **does** reach the
   bundle. Keep it until every consumer has stopped using the removed API.

   When regenerating, exclude Gradle's build cache or it lands in the patch:
   `npx patch-package react-native --exclude '(package-lock\.json|\.npmignore|yarn\.lock|/\.gradle/)'`

**When adding a new shared library dependency**: Add it to root `package.json`, then ensure Metro can find it via `extraNodeModules` or the Proxy fallback.

## Key Patterns

### Redux

Mobile extends `therr-react` reducers with local ones (location, ui):
```typescript
// main/redux/reducers/index.ts
import getCombinedReducers from 'therr-react/redux/reducers';
const localReducers = { location: locationReducer, ui: uiReducer };
export default getCombinedReducers(socketIO, localReducers);
```

### Navigation

React Navigation 6 with Stack Navigator. Routes defined in `main/routes/index.tsx` with `AccessLevels` guards. Fade transitions.
- React Navigation fires `focus` for a screen's own mount. A screen that loads on mount and again when the user returns uses `utilities/addScreenReturnListener`, not a bare `focus` listener, or it sends every request twice on each open.

### Theming

Three themes: light (default), dark, retro. Selected via `user.settings.mobileThemeName` in Redux. Uses `@callstack/react-theme-provider`.

### Push Notifications

Firebase Cloud Messaging + Notifee. Android channels defined in `main/constants/index.tsx` (default, contentDiscovery, rewardUpdates, reminders). FCM setup in `main/utilities/pushNotifications.ts`.

**iOS taps go through Firebase messaging, not Notifee.** On iOS every push from
push-notifications-service is an APNs alert (`createDataOnlyMessage` adds an `aps.alert` too),
so iOS draws it and JS never runs `setBackgroundMessageHandler` to show it. Notifee only handles
notifications that Notifee itself posted: for any other, its `UNUserNotificationCenter` delegate
passes the tap to React Native Firebase's. The routing in `Layout.tsx` `componentDidMount`:

| App state when tapped | Path |
|---|---|
| Background, or the tap on a push received in the foreground | `onNotificationOpenedApp` → `handleRemoteMessageTap` |
| Killed (the tap starts the app) | `getInitialNotification(getMessaging())` → `handleRemoteMessageTap` |

`handleRemoteMessageTap` reshapes the FCM message into a Notifee `PRESS` event for
`handleNotifeeNotificationEvent`. That event carries no `notification.id`, and every press-action
branch requires one, so iOS taps always route through `getRouteFromNotificationType` on
`data.type`. **A new notification type needs a case there, or its iOS tap opens nothing.**
`NativeModules.InitialIntent` is Android-only.

In the foreground iOS shows no banner and keeps the push in Notification Center
(`firebase.json` → `messaging_ios_foreground_presentation_options: ["badge", "list"]`, decided
in IOS-09). RNFB reads that file at **build** time, so a change needs a native rebuild.
`onMessage` still runs and updates in-app state. Android displays nothing in the foreground.

Test on the simulator with no Apple account, against a signed-in Debug build:
`xcrun simctl push booted com.therr.mobile.Therr ios/push-payloads/data-dm.apns`. The files
there copy what FCM delivers, including `gcm.message_id`: without that key RNFB treats the push
as not its own and nothing routes.

### Icon Fonts

`TherrIcon` (`main/components/TherrIcon.tsx`) is an IcoMoon set rendered by
react-native-vector-icons, which draws an icon as a bare `<Text>` — so the laid-out
box is the glyph's **advance width**, and an outline sitting in the wrong place inside
that advance cannot be recovered by centering the box.

TrueType requires a glyph's left side bearing (`hmtx`) to equal its bounding box's
`xMin` (`glyf`). When they disagree, FreeType — the rasterizer under both Android and
iOS — slides the outline by `lsb - xMin` so the ink meets the advertised bearing.
Commit `6e6d6882d` rebuilt TherrFont from IcoMoon to add one glyph (`cami-glyph`); the
rebuild recalculated every `xMin` but left every `lsb` at 0, dragging all 95 icons left
by their own bearing — 3px for `trophy`, 8px for `dots-horiz`, 11px for `idea` at 24dp
on a 2.625-density screen. Three separate commits tried to fix this in layout
(fixed-size wrappers, `includeFontPadding: false`, nudge transforms); none could have
worked.

Only the niche branches were affected, because `general` never took the rebuild.

`resources/fonts/fix-icon-font-bearings.py` restores `lsb == xMin`. It changes no
outline coordinates, so the result renders pixel-identically to the font `general`
ships. It is idempotent — **run it after any IcoMoon export of TherrFont**, and write
both checked-in copies (`resources/fonts/` and `android/app/src/main/assets/fonts/`).
`__tests__/assets/therrIconFont.test.ts` fails if a bad export is committed or the two
copies drift apart.

Font changes are native assets: they need a rebuild, not a Metro reload.

**Emoji vs icons on the Habits screens (#3449).** A habit's own emoji, chat reactions and
celebration animations stay emoji. A glyph that labels a number, a state or an empty list
(streak badge and ladder, freeze pips, unread badge, empty states) renders through
`components/Habits/HabitGlyph.tsx` — a FontAwesome 5 icon in a theme colour, hidden from
screen readers. The full rule is in that file's header.

Do **not** run it against `SSOFont.ttf` — those glyphs are fragments of layered
multi-color logos whose bearings are load-bearing.

### Sound Effects & Haptics

Celebratory feedback lives in `main/utilities/rewardFeedback.ts` (used by the
achievement reward-claim flow). Two rules govern it:

- **Sounds are synthesized, not bundled.** `react-native-audio-api` exposes a
  Web Audio graph; cues are built from oscillators + gain envelopes rather than
  shipped as mp3/m4a. Keeps bundle size flat and avoids per-platform codec
  differences. Add new cues as note/offset tables next to the existing ones.
- **Audio is required lazily inside a `try`/`catch`.** It is a JSI native module,
  so an unrebuilt native project (or Jest) must degrade to a silent no-op — never
  a crash. The `AudioContext` is cached, then closed on an idle timer so a rare
  cue does not hold an audio session open for the whole app session.

The iOS session is configured `ambient` + `mixWithOthers`, so effects honor the
ringer switch and never pause the user's music. Haptics go through
`react-native-haptic-feedback` with `ignoreAndroidSystemSettings: false`, which
honors the system haptics toggle. Both packages are mocked under
`__mocks__/` and wired up in `jest.config.js`.

### Brand Variation

Configured in `main/config/brandConfig.ts`. Consumed by interceptors (HTTP headers), socket middleware, and Layout. Feature flags in `env-config.js` control which tabs/features are visible.

```typescript
import { CURRENT_BRAND_VARIATION } from '../config/brandConfig';
import { BrandVariations } from 'therr-js-utilities/constants';

if (CURRENT_BRAND_VARIATION === BrandVariations.HABITS) {
    return <HabitsFeature />;
}
```

### General vs Niche Branch Files

**`general` branch** (shared by all apps): Components, shared screens, Redux, API services, conditional rendering.

**`niche/<TAG>-general` branch** (app-specific): `brandConfig.ts`, app icons/splash, nav guards, feature toggles, store metadata.

### Edge-to-Edge System Bars

Android targets API 36, which enforces edge-to-edge — system bars are always transparent and content draws behind them. Cross-platform behavior is unified via `react-native-edge-to-edge`:

- The Android theme `AppTheme` inherits from `Theme.EdgeToEdge` (see `android/app/src/main/res/values/styles.xml`), which applies `WindowCompat.setDecorFitsSystemWindows(false)` and backports the same behavior to older Android versions.
- The default system-bar style is set once at the app root via `<SystemBars style="auto" />` in `App.tsx`. Per-screen overrides go through `BaseStatusBar` (`main/components/BaseStatusBar.tsx`), which is a thin wrapper around `<SystemBars>` keyed off the active mobile theme.
- Do **not** import `StatusBar` from `react-native` to set bar styling. Use `<SystemBars>` from `react-native-edge-to-edge` (or `BaseStatusBar`) instead.
- `MainActivity.onCreate` calls `WindowCompat.setDecorFitsSystemWindows(window, false)` before `super.onCreate` so the window is edge-to-edge by the time `react-native-safe-area-context.getConstants()` runs. Without this, the BootTheme phase (which does not inherit `Theme.EdgeToEdge`) leaks zero bottom insets into `initialWindowMetrics` and bottom-anchored UI renders flush against the Android gesture handle.
- Top inset for the custom header comes from `getHeaderTopInset()` in `main/styles/index.ts`, which reads `initialWindowMetrics?.insets?.top` synchronously. The custom header in `Layout.tsx` and the global `ButtonMenu` (`components/ButtonMenu/index.tsx`) additionally subscribe to `SafeAreaInsetsContext` so the actual measured inset replaces the static fallback after the first layout pass — important on Android where `initialWindowMetrics` can resolve to null/zero on cold start.
- Bottom inset for the button menu comes from `bottomSafeAreaInset` in `main/styles/navigation/buttonMenu.ts`. Reuse it on any bottom-anchored surface (action sheets, footers). It carries a 16dp Android fallback for the cold-start case; surfaces that need pixel-perfect bottom padding should subscribe to `SafeAreaInsetsContext` and prefer the measured value when present.
- For `<SafeAreaView>` from `react-native-safe-area-context`: most authenticated screens use `edges={[]}` because the parent `Layout` already pads the header (top) and the global `ButtonMenu` pads the bottom. Only set explicit `edges` when a screen renders without that scaffolding (e.g., full-bleed pre-auth screens) or extends to the bottom edge with no `ButtonMenu`.
- Forms that need the keyboard to push content up should use `KeyboardAvoidingView` from `react-native-keyboard-controller` (not the built-in one from `react-native`). `KeyboardProvider` is mounted in `App.tsx`, and `android:windowSoftInputMode="adjustResize"` in `AndroidManifest.xml` is the correct mode under edge-to-edge.
- **Deprecated Android 15 APIs (Play Console pre-launch report):** Never call `Window.setStatusBarColor`/`getStatusBarColor`/`setNavigationBarColor`/`getNavigationBarColor`. They are deprecated no-ops under API 35+ and the Play Console flags any bytecode reference to them. Our native `EdgeToEdgeModule.kt` deliberately avoids the navigation-bar color getters/setters (it only toggles `setDecorFitsSystemWindows` + `isNavigationBarContrastEnforced`). React Native core's `StatusBarModule` still references the deprecated status-bar color getter/setter, so it is neutralized via `patches/react-native+0.86.3.patch` (`getTypedExportedConstants` no longer reads the getter; `setColor`'s `runGuarded` no longer references the setter). **If you bump the `react-native` version, regenerate that patch** — edit the installed `StatusBarModule.kt` and run `npx patch-package react-native`, then re-verify the Play Console report.

  > **Caveat, verified 2026-08-31 against a signed 0.86.3 release APK: that patch does not currently reach the build.** Gradle resolves `com.facebook.react:react-android` as a prebuilt AAR from Maven (there is no `react.buildFromSource` property and no `:ReactAndroid` task runs), so the patched Kotlin source is never compiled. Disassembling the release APK still shows `StatusBarModule$b` carrying the `ValueAnimator` + `setStatusBarColor` code the patch deletes. The APK also references the deprecated setters from `androidx.activity`, `com.google.android.material`, `com.swmansion.rnscreens.ScreenViewManager`, and RN's own `views/view` — so this patch alone was never going to clear the pre-launch report. Keep it (it is harmless and documents intent), but treat the Play Console finding as open and re-check it against a real APK rather than assuming the patch handles it.

## Common Debugging

- **"Cannot read property X of undefined" at startup**: Usually a module resolution issue. Check metro.config.js blocklist and extraNodeModules.
- **Two copies of React**: Metro is resolving React from root node_modules. Verify blockList patterns match.
- **Axios interceptors not firing**: Dual axios singleton issue. Verify `resolveRequest` in metro.config.js forces single CJS path.
- **Android emulator can't reach API**: Run `adb reverse tcp:7770 tcp:7770` (or use `npm run android:device`).
- **Deprecated prop types warning**: The `resolver/react-native/` proxy handles this. If a new library triggers it, the proxy may need updating.
- **Pod install fails**: `npm run ios:clean` nukes everything and reinstalls.
- **Pixel-art SVG renders blurry**: react-native-svg has no `shapeRendering="crispEdges"`. Snap each sprite pixel to whole device pixels (`PixelRatio`) and draw run-length paths, as `components/HabitCompanion/` does.

## Code Quality

Jest tests must unmount every `react-test-renderer` tree in `afterEach`. A screen left mounted
keeps react-native-paper `TextInput` timers alive, and they fire after the environment is torn
down: "import a file after the Jest environment has been torn down" fails `test_clients` even
with every test passing.

Run Jest with `NODE_ENV` unset and `GOOGLE_APIS_ANDROID_KEY` / `GOOGLE_APIS_IOS_KEY` set (exported or in `.env`, any
value). With `NODE_ENV=development` left over from database tests, about 20 suites fail with "Unable to locate attached
view in the native tree". Without the keys, suites that import a map or post screen fail to compile.

Before completing changes:
```bash
npm run lint:fix   # Auto-fix
npm run lint       # Verify zero errors
```

Type-checking here is a **baseline** gate, not a zero-error gate — the app carries a
backlog of errors inherited from the RN 0.83 upgrade. Run `npm run pr:tsc-baseline:mobile`
from the repo root; it fails only on error signatures absent from
`TherrMobile/.tsc-baseline`. That file is the authority on the count — read it rather
than trusting a number quoted in prose, which drifts every time errors are fixed. Never
run the baseline script with `--update` to clear a failure.

### The baseline reports one error that is not yours

`react-native-background-geolocation` is a licensed package. It is declared in
`TherrMobile/package.json` but will not install without credentials, so on most dev
machines it is simply absent from `node_modules` and the baseline check reports:

```
TherrMobile/main/components/Layout.tsx  TS2307  Cannot find module 'react-native-background-geolocation'
```

That is an artifact of the local install, not a regression, and it is **not** in the
baseline because CI installs the package successfully. Confirm it by checking whether the
package resolves — `ls TherrMobile/node_modules/react-native-background-geolocation` — and
whether `Layout.tsx` is even in your diff. If that is the only signature reported, treat
the check as passing and say so; do not add it to the baseline, and do not add an ambient
declaration to paper over it, which would also hide a genuinely missing dependency.

Five mobile-specific skills cover what lint and tsc cannot:

| Skill | When |
|---|---|
| `/mobile-crash-guard` | After changing anything under `main/**` — audits for runtime-only failure classes (native modules at import time, missing effect cleanup, unguarded nav params and API fields, safe-area/system-bar regressions) |
| `/mobile-dep-guard` | After adding, upgrading, or removing a dependency — checks the Metro/Babel/tsconfig/Jest/patch-package wiring matrix that silently breaks on device |
| `/mobile-release-preflight` | Before cutting an EAS or Gradle release build — brand/branch agreement, version bump, patch drift, deprecated Android 15 APIs, locale parity |
| `/ios-buildout` | To continue the iOS rebuild (#3209) — reads `docs/IOS_BUILDOUT_PLAN.md` and the live ticket state, checks whether this machine has Xcode or a device, picks the next unblocked ticket that fits, and keeps the plan and the issues true |
| `/niche-android-release` | To ship Friends with Habits to Play — checks the version is new, merges `niche/HABITS-general` → `-main`, watches whether CI's EAS build actually runs, and builds + `eas submit`s locally only when it doesn't (e.g. EAS quota spent) |

See root `CLAUDE.md` for full requirements.
