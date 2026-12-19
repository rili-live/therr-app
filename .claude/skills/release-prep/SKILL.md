---
name: release-prep
description: Prepare ONE app's release in one session — peer review of what is about to ship, the Android version bump when the shipped app actually changed, and a separate chore commit for pending memory/context files. Takes the target app as a required toggle (`therr` = general → stage → main, `habits` = niche/HABITS-general → niche/HABITS-main) and refuses to handle two apps in one run. Never pushes. Use before merging an app's general branch toward its release branch, or when asked to "prep", "review and bump" or "get ready to ship" Therr or Friends with Habits.
user-invocable: true
allowed-tools: Bash(docker*), Bash(git*), Bash(npx*), Bash(npm*), Bash(node*), Bash(./_bin/*), Read, Glob, Grep, Edit, Write, Skill, AskUserQuestion
argument-hint: <therr|habits> [--dry-run] [--no-bump]
---

# Release prep: review → version bump → memory commit, for one app

Three steps, always in this order, for **exactly one app**:

1. **Peer review** of what is about to ship, delegated to that app's review skill. Fix what it finds, or report it.
2. **Android version bump**, only if the shipped app changed since its last bump.
3. **Memory commit**: pending `context/` changes in their own `chore: memory` commit.

For a niche app, it merges `general` down first (Step 0e), so the review covers what will ship.

The skill commits locally and **never pushes**. It finishes by showing the commits, and the user decides when to push.

## One app per session. This is a hard rule.

Run `therr` and `habits` in **separate Claude Code sessions**, never both in one run and never one
after the other in the same conversation. The two apps live on different branches with different
brand identity, version numbers, review baselines and release notes. In a single context, facts
from one bleed into the other. That has already shipped wrong once: Habits' `applicationId` and
`versionCode` 21 landed on the flagship. The review skills also commit fixes to the branch that is
checked out, so a second app's review can pick up the first one's leftovers.

So:

- **Read the conversation before starting.** If it already contains a `/release-prep` run, a
  `/quality-peer-review` or a `/quality-peer-review-niche` for a **different** app, stop and say:
  ```
  ⛔ This session already prepared <other app>. Start a new Claude Code session for <app>:
     one app per session keeps branches, versions and review findings from mixing.
  ```
- **Never `git checkout` across apps from inside this skill.** If the checkout is on the wrong
  branch for the requested app, see Step 0b.
- **To run both apps at the same time**, give each session its own worktree, because two sessions
  in one checkout fight over the branch:
  `git worktree add ../therr-app-habits niche/HABITS-general`, then start the habits session there.
  Both still share the one local Docker database. Don't run their integration tests at the same
  moment, because the niche review migrates the database too.

## App registry

Each row describes one app. To add a niche (say `niche/FOO-general`), add a row here and nothing
else. Every step below reads its values from this table.

| Toggle | App | Work branch | Release branch (review base) | Review skill | Brand (`switch-brand.sh`) | Bump rule | Bump commit message |
|---|---|---|---|---|---|---|---|
| `therr` | Therr | `general` | `origin/stage`, then `stage` → `main` deploys | `quality-peer-review` | `therr` | code +1, **patch** +1 | `chore: version bump to <name> (versionCode <code>)`, then notes as `chore(mobile): Play release notes for <name> (versionCode <code>)` |
| `habits` | Friends with Habits | `niche/HABITS-general` | `origin/niche/HABITS-main` | `quality-peer-review-niche` | `habits` | code +1, **minor** +1 for a new user-facing feature, else **patch** +1 | `chore(habits): bump to <name> (<code>) with Play release notes` (one commit) |

Every app shares these:
- Version source of truth: `TherrMobile/android/app/build.gradle` (`versionCode` / `versionName`)
  **on the work branch**. `eas.json` uses `appVersionSource: local`. The niche branch carries its
  own numbers, so never take `general`'s.
- Play release notes: `TherrMobile/fastlane/metadata/android/{en-US,es-419,fr-CA}/changelogs/<versionCode>.txt`,
  each locale at most 500 characters. `node TherrMobile/_scripts/print-play-release-notes.mjs`
  validates them.

**Not yet in the registry:** Teem is shelved. iOS has no version step here until the iOS buildout
(#3209) lands.

---

## Step 0: Preconditions

### 0a: Parse the toggle

`$ARGUMENTS` must start with a toggle from the registry. With no toggle or an unknown one, **do
not guess from the branch**. Ask with AskUserQuestion, offering one option per registry row.

Flags:
- `--dry-run` is passed through to the review skill. It also skips the merge from `general` (0e),
  the bump and the memory commit, and only reports what they would do.
- `--no-bump` skips Step 2 even when the app changed, for when the version is bumped by hand.

### 0b: Branch matches the app

```bash
git branch --show-current
git status --porcelain
```

The checked-out branch must be the app's **work branch**. If it isn't:
- **Do not switch.** Stop and say which branch this app needs. If the tree is clean, the user can
  run `git checkout <work branch>`, then re-run in a fresh session per the rule above. If the
  other app's work is in progress here, use a worktree.

Then confirm the brand config agrees with the branch, or a habits build silently ships as Therr:

```bash
grep -n "CURRENT_BRAND_VARIATION" TherrMobile/main/config/brandConfig.ts
```

For `habits`, `/split-branch-prs verify-brand` is the full check. Step 0e runs it after merging
`general` down.

### 0c: Docker infrastructure

Both review skills run integration tests against the local Docker Compose stack, and the niche one
always needs it. Check before Step 1, not halfway through:

```bash
docker ps --format "{{.Names}}\t{{.Status}}"
```

`therr-postgres-dev` and `therr-redis-dev` must be `Up`. If not, stop:
```
⛔ Docker Compose infrastructure is not running. Start it with: npm run docker:dev:up
   (or npm run docker:infra:up), wait until postgres and redis are healthy, then re-run.
```

### 0d: Snapshot the starting point

```bash
git rev-parse HEAD                       # START_SHA: everything after it is this run's work
git status --porcelain -- context/       # memory already pending before the run
```

### 0e: Bring the work branch up to date, before any review

The review has to read what will actually ship, so finish this step first. First the branch's own
remote, for every app:

```bash
git fetch origin
git merge --ff-only origin/<work branch>
```

If it can't fast-forward, use the review skill's Step 1b pull (`git pull --autostash`) and its
conflict table.

**Then, for a niche app (work branch `niche/*`), merge `general` down.** Skip this for `therr`,
whose work branch is `general`.

```bash
git log --oneline HEAD..origin/general   # empty: nothing to merge, go to Step 1
git merge --no-edit origin/general
```

The Play build compiles `therr-react` and `therr-js-utilities` from the niche branch, so a mobile
change whose library half is only on `general` ships broken with every check green. On 2026-12-19
Habits was about to ship a "we let them know" toast that could never appear, because the action
passing `awaitingCapacity` through was one of 35 commits still only on `general`.

1. Resolve conflicts with the table in `quality-peer-review-niche` Step 1b-i. The niche side always
   wins for `versionCode`, `versionName` and `applicationId`.
2. Run `/split-branch-prs verify-brand`. A clean merge can still un-brand the app.
3. Rebuild the shared libraries (`npm run pr:build:shared-libs`). The local `lib/` may have been
   built from another branch, which hides exactly this kind of gap from Jest and the type check.

Merging `general` brings in mobile code whose backend may not be on `main` yet. The review's
compatibility step decides whether that blocks the release.

With `--dry-run`, don't merge. Report how many commits `general` is ahead, and list the ones that
touch `TherrMobile/` or `therr-public-library/`.

---

## Step 1: Peer review

Invoke the app's review skill with the Skill tool, passing `--dry-run` through if it was given.
**Follow that skill in full.** It owns scope, compatibility checks, fixes, regression tests, lint,
type-check, the post-deploy follow-ups in `docs/WORK_IN_PROGRESS.md`, and its own commit.

| App | Invoke |
|---|---|
| `therr` | `Skill(quality-peer-review)` |
| `habits` | `Skill(quality-peer-review-niche)`. Its backend-leak step may cherry-pick commits onto `general`. That is the one sanctioned cross-branch action, and it says so when it happens. |

Carry the review's outcome into Step 2:
- **Blocking findings** (a failing test it could not fix, a new tsc baseline signature, a
  compatibility break, a backend leak it could not cherry-pick): **stop before Step 2**. A version
  bump marks the build as shippable, and this one isn't. Report and finish with Step 3 only.
- **Fixed or report-only findings**: continue.

---

## Step 2: Android version bump, only when the shipped app changed

Skip it with `--no-bump`, and report the skip.

### 2a: Is a bump already pending?

```bash
git show HEAD:TherrMobile/android/app/build.gradle | grep -E '^\s*version(Code|Name)\s'
git show <release branch>:TherrMobile/android/app/build.gradle | grep -E '^\s*version(Code|Name)\s'
```

Release branch: `origin/main` for `therr`, `origin/niche/HABITS-main` for `habits`.

If the work branch's `versionCode` is **already higher** than the release branch's, an unreleased
bump is pending. **Do not bump again.** Report `versionCode <n> already pending, not yet on
<release branch>` and skip to 2d, which still checks its release notes.

### 2b: Did anything the app bundles change since the last bump?

Find the commit that set the current versionCode, then list the bundled-code changes since:

```bash
CODE=$(git show HEAD:TherrMobile/android/app/build.gradle | sed -nE 's/^[[:space:]]*versionCode[[:space:]]+([0-9]+).*/\1/p' | head -1)
BUMP=$(git log -1 --format=%H -S"versionCode $CODE" HEAD -- TherrMobile/android/app/build.gradle)
git diff --stat "$BUMP" HEAD -- \
  TherrMobile therr-public-library/therr-react/src therr-public-library/therr-js-utilities/src therr-public-library/therr-styles \
  ':(exclude)**/__tests__/**' ':(exclude)TherrMobile/__mocks__' ':(exclude)**/*.md' \
  ':(exclude)TherrMobile/fastlane' ':(exclude)TherrMobile/.tsc-baseline' ':(exclude)TherrMobile/jest.config.js'
```

Keep the shared-library paths in that list. `therr-react` and `therr-js-utilities` are compiled
into the app bundle, so a fix there only reaches phones through a new store build. A
`TherrMobile/`-only check misses them. On 2026-12-13 it missed a websocket fix (#3379) that the
Therr app needed, and called the release a no-op.

- **Empty**: skip the bump. Tests, docs, store metadata and backend-only work do not need a store
  build. Say so.
- **Non-empty**: read the diff, then decide **whether any of it is reachable in this app's
  brand**. Code gated on another brand (`CURRENT_BRAND_VARIATION === BrandVariations.HABITS`,
  `isHabitBuddyEnabled`, a brand-only route or menu entry) changes the bundle but nothing a user of
  *this* app can see. If every change is gated away from this app, skip and name the gate in the
  report. A store build that ships no visible change spends an EAS build and a Play review for
  nothing. When unsure, bump. A redundant build costs less than a fix that never ships.

### 2c: Bump, following the app's pattern

Edit `TherrMobile/android/app/build.gradle` on the work branch. Use `versionCode` +1. For
`versionName`, follow the registry's bump rule. For `habits`, a minor bump needs a new
user-facing feature, so name the feature in the report. Commit only that file, plus the
changelogs when the app's pattern puts them in the same commit:

```bash
git diff --cached --name-only     # must be build.gradle (+ changelogs for habits), nothing else
git commit -m "<the app's bump commit message>"
```

### 2d: Play release notes for the new versionCode

Look at the last two changelogs for the app to match tone and length. Write
`changelogs/<versionCode>.txt` for **all three** locales (en-US, es-419, fr-CA) about what a user
of *this* app will notice, not about internal work. Then validate:

```bash
node TherrMobile/_scripts/print-play-release-notes.mjs   # non-zero = a locale is over 500 chars
```

`therr` commits the notes separately, per its pattern. `habits` already included them in 2c.
Do **not** add a backlog follow-up to promote the Play draft or paste notes. CI prints the notes,
and the user handles promotion.

---

## Step 3: Memory commit

Commit pending memory and context changes in their own commit, and **nothing else** in it. Run this
even when Steps 1–2 stopped early. First write this run's entry to today's daily log
(`context/memory/YYYY-MM-DD.md`): app, review outcome, bump or skip with its reason, open threads.
Then:

```bash
git status --porcelain -- context/
git add context/            # context/transcripts/ is gitignored, so it is never staged
git diff --cached --name-only
```

Every staged path must be under `context/`. If anything else is staged, unstage it. Then:

```bash
git commit -m "chore: memory"
```

Skip the step when nothing under `context/` changed. Memory belongs to the branch it was written
on, so commit it on the work branch. Never move it to another app's branch.

> A `context/`-only commit is inert for every build. No Dockerfile, bundle, migration or CI test
> reads it. Mixing it into a code commit is what makes a "memory" push run the full pipeline, so
> keep it separate.

---

## Step 4: Report, then stop

```
## Release prep: <App> (<work branch> → <release branch>)

General:  <niche apps: "merged <n> commits from general, brand verified" | "already up to date">
Review:   <summary line from the review skill; blocking findings listed>
Version:  <"bumped <old name> (<old code>) → <new name> (<new code>)" |
           "skipped: <reason, e.g. only HABITS-gated code changed>" |
           "already pending: <code> not yet on <release branch>">
Notes:    <"changelogs/<code>.txt written for en-US, es-419, fr-CA (max N chars)" | "n/a">
Memory:   <"chore: memory committed (<n> files)" | "nothing pending">

Commits this run (not pushed):
  <git log --oneline --first-parent START_SHA..HEAD>

Next: review the diffs above, then push <work branch> yourself.
  therr:  after general → stage, wait for stage's "[skip ci] Publish …" commit, then merge stage → main.
  habits: /niche-android-release merges niche/HABITS-general → -main and watches the EAS build.
  Post-deploy steps the review recorded: docs/WORK_IN_PROGRESS.md (§ skill follow-ups).
```

Show `git show --stat` for each commit this run made, and the full diff for the bump and the notes,
so the user can review before pushing.

## Rules

- **One app per run and per session.** See the top of this file. Don't chain the other app
  afterwards, even if asked. Tell the user to open a new session instead.
- **Never push, merge toward a release branch or open a PR.** The user does that. The one merge this
  skill makes is `general` down into a niche work branch (Step 0e), locally.
- **Never switch branches across apps**, and never take `general`'s `build.gradle` numbers onto a
  niche branch.
- **Never bump when the review is blocked.**
- **Never bump twice for one release**: check 2a first.
- **Memory goes in its own commit**, with only `context/` paths.
- The review skills' own rules still apply. The bump and memory commits are this skill's
  additions, not overrides.
