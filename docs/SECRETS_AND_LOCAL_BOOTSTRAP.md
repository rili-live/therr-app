# Secrets and Local Bootstrap

This document catalogs every gitignored file, environment variable, and
external credential a developer needs to build, run, and ship this monorepo.
Use it for onboarding, machine setup, secret rotation, and disaster recovery.

The motivating risk: most of these files are ignored by git for good reason
(secrets must not enter the repo), but the absence of a documented recovery
procedure means a single laptop loss or a corrupted file can block builds
indefinitely while the developer reconstructs each piece from scratch.

---

## Canonical secret store

This repo's authoritative store of bootstrap secrets is whatever the
developer/team uses for password management (e.g., 1Password, Bitwarden,
Vault). Update this section to name yours and its access process.

For each secret listed below, the canonical store should hold:
- The current value (or the file content, encrypted)
- The fingerprint / hash of any binary file (to detect drift)
- The date of last rotation
- A pointer to the upstream regeneration procedure (which Firebase project,
  which AWS IAM user, etc.)

A new developer joining the team should be able to clone the repo and, with
read access to the secret store, populate every gitignored file in this
document and have a working build.

---

## Mobile (TherrMobile) secrets

### `TherrMobile/android/app/google-services.json`

**What it is:** Firebase configuration for the Android client. Defines the
Firebase project and a `client[]` entry for the build's `applicationId`. Read
by Gradle's `com.google.gms.google-services` plugin at build time.

**Source of truth:** Per-brand vault at `_bin/firebase/<brand>/google-services.json`
(also gitignored). The active build file at
`TherrMobile/android/app/google-services.json` is **populated by
`_bin/switch-brand.sh <brand>`** — it is treated as a build artifact, not a
hand-edited file. Editing it directly will be overwritten by the next
`switch-brand.sh` run. See `_bin/firebase/README.md` for the vault convention.

**Current contents (as of 2026-05-10):**
- Project: `therr-app` (single Firebase project shared by all brand variants)
- Active file contains exactly one `client[]` entry — the brand currently
  selected by the most recent `switch-brand.sh` invocation:
  - `app.therrmobile` (Therr — default brand)
  - `com.therr.habits` (Friends with Habits)
  - Future TEEM `package_name` will be added when registered in Firebase.

**Why gitignored:** Contains an OAuth client ID and API key. Even though both
are scoped (the OAuth client is restricted to the registered SHA-1
fingerprints, and the API key has Android-app restrictions), keeping them out
of the repo reduces the blast radius of an accidental public repo flip.

**Regenerate from upstream if lost:**
1. Sign in to https://console.firebase.google.com/project/therr-app/settings/general
2. Under "Your apps", for **each** registered Android app, click "Download
   google-services.json".
3. Save each download to `_bin/firebase/<brand>/google-services.json` —
   `therr/` for `app.therrmobile`, `habits/` for `com.therr.habits`. No
   manual merging required; each file holds exactly one `client[]` entry.
4. Run `./_bin/switch-brand.sh <brand>` to copy the matching file into
   `TherrMobile/android/app/google-services.json` and validate it. The
   script will fail loudly if the JSON's `package_name` doesn't match the
   brand's expected `applicationId`.
5. Verify by building (`cd TherrMobile && npm run android:<brand>`) — should
   succeed without the "No matching client found" Gradle error.

**Sanity-check templates:** Each brand has a committed sanitized template
next to its vault entry, with secrets scrubbed:
- `_bin/firebase/therr/google-services.example.json` — one `client[]` entry,
  `package_name == app.therrmobile`.
- `_bin/firebase/habits/google-services.example.json` — one `client[]` entry,
  `package_name == com.therr.habits`.

Diff your real `_bin/firebase/<brand>/google-services.json` against the
matching template to confirm shape; if your file has extra or different
`client[]` entries, re-export the matching Android app from Firebase
Console. `TherrMobile/android/app/google-services.example.json` is kept as
a pointer that lists the per-brand template paths above.

**See also:** `docs/MULTI_BRAND_ARCHITECTURE.md` for the brand-flag-driven
build behavior; `_bin/firebase/README.md` for the vault layout and
populating procedure; `TherrMobile/CLAUDE.md` for module-resolution gotchas.

---

### `TherrMobile/ios/GoogleService-Info.plist`

**What it is:** iOS equivalent of `google-services.json`. The Xcode project copies
it into the app bundle (`project.pbxproj` → "GoogleService-Info.plist in
Resources"), so a build without it fails. The Firebase iOS SDK then reads it at
runtime.

**Path:** `TherrMobile/ios/GoogleService-Info.plist`, next to the `Podfile`. Not
`ios/TherrMobile/`, which does not exist. Like the Android file, it is a build
artifact: `_bin/switch-brand.sh <brand>` copies it from the vault.

**Source of truth:** Per-brand vault at
`_bin/firebase/<brand>/GoogleService-Info.plist` (gitignored). iOS does NOT
support the merged-file pattern: each `BUNDLE_ID` requires its own plist. A
committed `GoogleService-Info.example.plist` beside it shows the expected shape.

| Brand | `BUNDLE_ID` | Registered in Firebase |
|---|---|---|
| Therr | `com.therr.mobile.Therr` | yes, project `therr-app` |
| Friends with Habits | chosen in IOS-11 (#3220) | not yet |

**Regenerate from upstream if lost:**
1. Firebase Console → therr-app project → iOS app entry for the brand.
2. Download `GoogleService-Info.plist`.
3. Save to `_bin/firebase/<brand>/GoogleService-Info.plist`.
4. Run `./_bin/switch-brand.sh <brand>` on the brand's branch. It copies the file
   into place, and stops before changing anything if the plist's `BUNDLE_ID` is not
   the one the Xcode project builds.

---

### `TherrMobile/.env`

**What it is:** Mobile-app build-time secrets. Two loaders read the same file:
- JavaScript, through `react-native-dotenv`.
- iOS native code, through `react-native-config`. `ios/Therr/AppDelegate.mm` reads
  `GOOGLE_APIS_IOS_KEY` with `[RNCConfig envFor:]` to start the Maps SDK. The value
  is compiled in, so rebuild the app after changing it; a Metro reload is not enough.

Start from the committed `TherrMobile/.env.template`.

**Required keys:**
```
GOOGLE_APIS_ANDROID_KEY=<Google Maps SDK key, Android-restricted>
GOOGLE_APIS_IOS_KEY=<Google Maps SDK key, iOS-restricted>
```

**Why gitignored:** Both keys are billable. Public exposure could result in
surprise bills if abused.

**Regenerate from upstream if lost:**
1. https://console.cloud.google.com/apis/credentials (project `therr-app`)
2. Identify the Android-restricted and iOS-restricted Maps SDK keys
3. If the keys have rotated, you may need to view (or create new) restricted
   keys; restrictions are bound to package_name + SHA-1 (Android) or
   bundle_id (iOS), so per-brand keys may be appropriate

**Build behavior without it:** Maps will not render; Google Sign-In on
mobile will fail.

---

### `TherrMobile/android/app/therr-upload.keystore`

**What it is:** Android upload signing key for the Therr brand variant. The
Play Console binds the published Therr listing's signing identity to this
key's fingerprint.

**Why gitignored:** Anyone with this file + the passwords can publish
malicious updates to the Therr Play listing. Treat as one of the highest-
sensitivity secrets in the entire stack.

**Regenerate from upstream if lost:**
**You cannot regenerate an upload keystore.** If lost, you must follow
Google's upload-key reset procedure:
https://support.google.com/googleplay/android-developer/answer/7384423
This requires Play Console support intervention and can take 1–2 weeks.

**Backup procedure (do this now if you haven't):**
1. Copy the file to your password manager as a binary attachment
2. Store the keystore password and key password as separate fields
3. Note the SHA-1 and SHA-256 fingerprints (run `keytool -list -v -keystore therr-upload.keystore`) for use in Firebase Console and Google Cloud OAuth client config
4. Verify quarterly that the backup is still readable

---

## iOS (TherrMobile): Mac setup

Everything a Mac needs before `pod install` and an Xcode build. The build itself is
tracked in [`IOS_BUILDOUT_PLAN.md`](IOS_BUILDOUT_PLAN.md) (#3209).

### Toolchain

| Tool | Version | Pinned by |
|---|---|---|
| Xcode | ≥ 16.1 to build RN 0.86; 26.x for App Store uploads | React Native `min_xcode_version_supported` |
| iOS simulator runtime | iOS 15.1 or newer | React Native `min_ios_version_supported` |
| Node | 24.12.0 | `.nvmrc` |
| Ruby | 3.3.7 (3.4 also works) | `TherrMobile/.ruby-version` |
| CocoaPods | 1.15.2 | `TherrMobile/Gemfile.lock` |

macOS ships Ruby 2.6, which is too old for the pinned gems. Install Ruby with rbenv:

```bash
brew install rbenv ruby-build
cd TherrMobile
rbenv install -s "$(cat .ruby-version)"
ruby -v                    # must print 3.3.7; if not, add `eval "$(rbenv init -)"` to your shell profile
bundle install             # installs into vendor/bundle (gitignored), from Gemfile.lock
bundle exec pod --version  # must print 1.15.2
```

**Always run CocoaPods through Bundler:** `bundle exec pod …`, or
`npm run ios:pod:install`, which does that for you. A bare `pod` runs whichever
version is installed globally and can rewrite `ios/Podfile.lock`.

`Gemfile.lock` is committed on purpose: it pins the CocoaPods that writes
`ios/Podfile.lock`. After changing `Gemfile`, commit both files.

### Files and secrets an iOS build reads

| File | Committed? | Where it comes from |
|---|---|---|
| `TherrMobile/.env` → `GOOGLE_APIS_IOS_KEY` | no | Google Cloud → Credentials; see [`TherrMobile/.env`](#therrmobileenv). If it is empty the map is blank and nothing reports an error |
| `TherrMobile/ios/GoogleService-Info.plist` | no | Firebase Console, one per brand; see [above](#therrmobileiosgoogleservice-infoplist) |
| `TherrMobile/ios/.xcode.env` | yes | Tells Xcode's script phases which `node` to run |
| `TherrMobile/ios/.xcode.env.local` | no | Optional override. Needed with nvm, because Xcode does not load your shell profile: `echo "export NODE_BINARY=$(command -v node)" > ios/.xcode.env.local` |
| `TherrMobile/env-config.js` | yes | OAuth client ids and API hosts. Public identifiers, not secrets |

No npm credentials are needed. `react-native-background-geolocation` installs from
the public npm registry; its license key is an Android manifest entry.

Simulator builds need no signing identity. Running on a physical iPhone (IOS-08) and
uploading to TestFlight (IOS-18) do; those tickets add their signing assets here.

---

## EAS (Expo Application Services) — HABITS Android CI/CD

The `niche/HABITS-main` branch triggers an EAS cloud build + Google Play submit
via CircleCI (`habits_mobile_release` workflow in `.circleci/config.yml`).
EAS runs the actual Android build on Expo's infrastructure, so the CI runner
only needs `eas-cli` installed — no local Android SDK required.

> The `habits_mobile_release` workflow and its `eas_build_habits_android` job are
> defined only on the `niche/HABITS-*` branches, not on `general`. CircleCI reads
> `.circleci/config.yml` from the branch it is building, and the only branch that
> triggers this workflow is `niche/HABITS-main` — so the job belongs there, alongside
> the brand identity it builds. `general` carries `eas_build_therr_android` instead.

### One-time setup (do this before the first CI build)

1. **Create an Expo account** at https://expo.dev if you don't have one.

2. **Link the project to EAS** from the `TherrMobile` directory:
   ```bash
   cd TherrMobile
   npm install -g eas-cli
   eas login
   eas init --id <new-project-id>   # or let eas init auto-create the project
   ```
   After `eas init`, commit the updated `app.json` — it will have the real
   `projectId` replacing `REPLACE_WITH_EAS_PROJECT_ID`, and `owner` set to
   your Expo username.

3. **Upload the HABITS keystore to EAS credentials**:
   ```bash
   eas credentials
   ```
   Select **Android** → **habits-internal** → "Upload an existing keystore",
   then provide `habits-upload.keystore`
   (see keystore section below). EAS stores it encrypted; the CI job will
   download it at build time via `credentialsSource: "remote"` in `eas.json`.

4. **Store the Google Maps API key as an EAS secret**:
   ```bash
   eas env:create --scope project --name GOOGLE_APIS_ANDROID_KEY \
     --value <key> --visibility secret
   ```
   Use the Android-restricted Maps SDK key for `com.therr.habits`.
   (On `eas-cli` < 16 this command was `eas secret:create`; it is now
   `eas env:create`. Verify which environment(s) — `production`/`preview` —
   the secret should target; `--scope project` applies to all by default.)

5. **Store the Google Play service account key as an EAS secret**:
   ```bash
   eas env:create --scope project --name EXPO_GOOGLE_PLAY_SERVICE_ACCOUNT_KEY_JSON \
     --type file --value ./path-to-service-account.json --visibility secret
   ```
   This is the service account JSON from the Google Play Console that has
   "Release manager" or "Release" permissions on the `com.therr.habits` listing.
   EAS Submit reads it automatically when `EXPO_GOOGLE_PLAY_SERVICE_ACCOUNT_KEY_JSON`
   is set.

   > Google Play prerequisite: the `com.therr.habits` app listing must already
   > exist in Play Console, and **one AAB must have been uploaded to the
   > Internal track manually** (Google rejects the first API-driven submit until
   > a build has been promoted by hand). Create the service account under
   > Play Console → Setup → API access and grant it "Release manager".

6. **Add `EXPO_TOKEN` to CircleCI project environment variables**:
   - Generate a token at https://expo.dev/settings/access-tokens
   - In CircleCI: Project Settings → Environment Variables → `EXPO_TOKEN`

7. **Merge the pipeline onto the trigger branch**. The CI workflow only fires
   on `niche/HABITS-main`, so `eas.json`, the `eas_build_habits_android` job,
   and the linked `app.json` (with the real `projectId`) must be merged down
   from `niche/HABITS-general`:
   ```bash
   git checkout niche/HABITS-main && git pull --ff-only
   git merge --no-ff niche/HABITS-general
   git push origin niche/HABITS-main   # this push triggers habits_mobile_release
   ```
   `--no-ff` is load-bearing. The `eas_build_habits_android` gate diffs
   `HEAD^1..HEAD` and assumes `HEAD^1` is the previous `-main` tip. A
   fast-forward lands `-main` on whatever `niche/HABITS-general`'s tip commit
   is — usually a `general → niche` merge whose first parent is the niche line
   — so the gate sees only that last merge's delta (often a docs change) and
   skips the build with "No TherrMobile/ or therr-public-library/ changes".
   If that already happened, recover without a force-push: `git reset --hard
   <old -main tip>`, `git merge --no-ff niche/HABITS-general`, push. The
   pushed tip stays reachable as the second parent, so the push is still a
   fast-forward for the remote.
   Do **not** push `niche/HABITS-main` until steps 1–6 are complete — the
   pushed build/submit will fail at auth without `EXPO_TOKEN` and the EAS
   secrets in place.

---

### CircleCI env var: `GOOGLE_PLAY_SERVICE_ACCOUNT_JSON` — no longer used

**Nothing in CI reads this any more. Do not add it to CircleCI.**

It existed for one job: `eas_build_therr_android` used it to push the
user-facing "What's new" release notes to the Play internal track over the Play
Developer API, after `eas build --auto-submit`. That approach had to wait for
EAS Submit's asynchronous upload to appear on the track, and it lost that race
often enough that the notes were usually never written — with the only symptom
being a failed step at the end of a successful build.

Release notes are now **printed** by
`TherrMobile/_scripts/print-play-release-notes.mjs` (no credentials, no
network) *before* the build step, and a human pastes them into the Play
Console when promoting the release. See
`TherrMobile/fastlane/metadata/android/README.md`.

> **Not to be confused with the users-service secret of the same name.** The
> backend reads `GOOGLE_PLAY_SERVICE_ACCOUNT_JSON` from a Kubernetes secret to
> verify Play in-app purchases (`therr-services/users-service/src/api/googlePlay.ts`,
> `k8s/prod/users-service-deployment.yaml`). That one is still required. This
> section is only about the CircleCI project-level variable.

---

### `TherrMobile/android/app/habits-upload.keystore` (planned, not yet created)

**What it will be:** Android upload signing key for the Friends with Habits
brand variant. Required for Phase 5 Play submission.

**Generation procedure:** See `docs/niche-sub-apps/HABITS_PLAY_LISTING.md`
section "Keystore generation."

**Backup procedure:** Same as `therr-upload.keystore` above. Do this
immediately after generation.

---

### `~/.gradle/gradle.properties` (per-developer machine)

**What it is:** Gradle properties file holding signing credentials. Located
in the developer's home directory, not in the repo.

**Required keys for release builds:**
```
# Therr
MYAPP_UPLOAD_STORE_FILE=therr-upload.keystore
MYAPP_UPLOAD_KEY_ALIAS=therr-upload
MYAPP_UPLOAD_STORE_PASSWORD=<from password manager>
MYAPP_UPLOAD_KEY_PASSWORD=<from password manager>
```

**Per-brand handling:** Today only Therr's keystore properties are wired
into `TherrMobile/android/app/build.gradle:104-111`. When `habits-upload.keystore`
exists, you have two options:
- Override the same `MYAPP_UPLOAD_*` properties before each release build
  (one-keystore-at-a-time)
- Extend `build.gradle` to read `MYAPP_UPLOAD_STORE_FILE_HABITS` etc. and
  pick based on `applicationId` at signingConfig resolution time

The second is cleaner long-term; the first ships HABITS faster.

---

### `TherrMobile/android/app/debug.keystore`

**What it is:** Pre-shared debug signing key. Comes with React Native
template. Same SHA-1 fingerprint across machines so Firebase debug builds
work consistently.

**Why gitignored:** Convention. The debug key is publicly known (it's
identical for every React Native project). Loss is harmless — `keytool` can
regenerate it. The fingerprint must be registered in Firebase Console under
the relevant Android app entry for Google Sign-In to work in debug builds.

**Regenerate:** `keytool -genkey -v -keystore debug.keystore -alias androiddebugkey -storepass android -keypass android -keyalg RSA -validity 10000 -dname "CN=Android Debug,O=Android,C=US"`

---

## Backend service secrets

Each backend service in `therr-services/` and `therr-api-gateway/` reads
secrets from environment variables. Local development uses `.env` files
(gitignored); production uses Kubernetes Secrets in the `default` namespace.

### Local `.env` files (per service)

The following service directories may contain a local `.env` file:
- `therr-api-gateway/.env`
- `therr-services/users-service/.env`
- `therr-services/maps-service/.env`
- `therr-services/messages-service/.env`
- `therr-services/reactions-service/.env`
- `therr-services/push-notifications-service/.env`
- `therr-services/websocket-service/.env`

**Common keys** (varies per service; consult each service's `CLAUDE.md` or
`config.ts` for the authoritative list):
- Database connection strings (`POSTGRES_*`)
- Redis URL (`REDIS_URL`)
- AWS credentials (`AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`)
- JWT signing secrets (`JWT_SECRET`)
- OAuth client secrets (`GOOGLE_OAUTH2_*`, `APPLE_*`, `FACEBOOK_*`)
- Push notification credentials (`PUSH_NOTIFICATIONS_GOOGLE_CREDENTIALS_BASE64*`)
- Twilio (`TWILIO_*`) — SMS verification. Services prefer an API key (`TWILIO_API_KEY_SID` /
  `TWILIO_API_KEY_SECRET`, one key per service) and fall back to `TWILIO_AUTH_TOKEN`
- SendGrid / mail (`SENDGRID_*`)
- Stripe (`STRIPE_*`) — when monetization ships
- Honeycomb (`HONEYCOMB_API_KEY`) — observability

**Regenerate from upstream:** Each integration provider has its own console
(AWS IAM, Twilio, SendGrid, Stripe, Firebase, Google Cloud). Maintain a
mapping in your password manager from env-var name → upstream console URL +
which IAM identity owns the key.

### Kubernetes Secrets (production)

Production secrets are stored as Kubernetes Secret objects in the `default`
namespace of the GKE cluster. They are referenced from Deployment YAMLs
under `k8s/prod/` via `valueFrom.secretKeyRef`.

**To list current Secret objects:**
```bash
kubectl get secrets -n default
```

**To inspect a specific Secret without printing values:**
```bash
kubectl describe secret <secret-name> -n default
```

**Backup procedure:** Production Secrets should be mirrored in the canonical
secret store. Do not rely on the cluster as the only copy — a botched
`kubectl delete secret` is unrecoverable without a backup.

---

## Web client secrets

### `therr-client-web/.env` (build-time)

Build-time variables baked into the SSR bundle. Read at server startup.

**Examples:** `GOOGLE_SITE_VERIFICATION`, `BING_SITE_VERIFICATION`,
`PINTEREST_VERIFICATION`, `INDEXNOW_API_KEY`. These are not secrets per se
(they end up in HTML meta tags or as path components), but they should be
documented somewhere reproducible.

Production values are sourced from the `client-deployment.yaml` env block
in `k8s/prod/` rather than a `.env` file.

---

## Cloudflare and DNS

### Cloudflare API token (for ingress / DNS scripts)

**What it is:** Cloudflare API token used by any deploy or DNS-management
script (e.g., for setting up new subdomains like `habits.therr.com`).

**Scope:** Should be a token (not the global API key) restricted to specific
zones (`therr.com`, `therr.app`) and specific permissions (DNS:Edit).

**Where it lives:** Developer's password manager. CI / k8s do not currently
need this token because cert-manager handles TLS via DNS-01 or HTTP-01
challenges automatically once the host is added to ingress + DNS records
exist.

**Regenerate:** Cloudflare dashboard → My Profile → API Tokens → Create
Token → use the "Edit zone DNS" template restricted to the relevant zones.

---

## Disaster recovery scenario

**"My laptop died and I'm provisioning a new dev machine."** The order to
restore in:

1. Install Node 24.12.0, npm 11+, Android Studio, Xcode, kubectl, gcloud
2. Clone the monorepo: `git clone --filter=blob:none https://github.com/rili-live/therr-app.git`
3. From password manager, restore in this order:
   - `TherrMobile/.env`
   - `TherrMobile/android/app/google-services.json`
   - `TherrMobile/ios/GoogleService-Info.plist`
   - `TherrMobile/android/app/therr-upload.keystore` (if releasing)
   - `TherrMobile/android/app/habits-upload.keystore` (if releasing HABITS)
   - `TherrMobile/android/app/debug.keystore` (or generate fresh)
   - `~/.gradle/gradle.properties` (signing properties)
   - Any backend service `.env` files needed for local dev
4. `npm install --legacy-peer-deps` at root and in `TherrMobile/`
5. Authenticate to GCP: `gcloud auth login` and configure kubectl context
6. Verify mobile build: `cd TherrMobile && npm run android`
   For iOS, follow § iOS (TherrMobile): Mac setup
7. Verify backend dev stack: `docker compose -f docker-compose.infra.yml up`

If any step fails because a secret is missing or stale, **document the gap
here** so the next person doesn't hit it.

---

## Audit checklist

Run this checklist quarterly:

- [ ] All keystores are backed up in the canonical secret store
- [ ] All keystore passwords are in the canonical secret store, separately from the keystores
- [ ] All Firebase service-account credentials in the password manager match the active values in the Kubernetes Secrets
- [ ] All AWS IAM keys in use have been rotated within the last 90 days
- [ ] All OAuth client secrets in use are still listed as authorized in the upstream provider
- [ ] The `google-services.json` in the repo has client blocks for every active brand variant
- [ ] No secrets have been accidentally committed to the repo (`git log --all -p | grep -iE 'BEGIN PRIVATE KEY|aws_secret|password='` returns no surprises)

---

## When to update this document

Update when:
- A new secret is introduced (add to the relevant section)
- An existing secret is rotated to a new provider/format (update the regenerate procedure)
- A new brand variant is added (add to per-brand entries)
- Disaster recovery is performed and a gap is discovered (add to the recovery scenario)

Do NOT add the actual secret values to this document. Only:
- The name of each secret
- Where it lives (file path or env var)
- Why it exists
- How to regenerate it from upstream
- Where the canonical backup is stored
