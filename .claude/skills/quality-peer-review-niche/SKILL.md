---
name: quality-peer-review-niche
description: Peer review the work about to ship to Google Play on the current niche/* branch (vs origin/niche/<TAG>-main on a -general or -main branch — the merge that triggers the Android Play build — or vs origin/niche/<TAG>-general on a feature branch). Separately detects backend and shared-library leaks against origin/general and cherry-picks clean backend-only commits introduced on this branch over to general. Implements low-risk improvements, fixes bugs, adds regression tests for bugfixes where valuable, and resolves quality issues. Requires local Docker Compose infrastructure to be running.
user-invocable: true
allowed-tools: Bash(docker*), Bash(git*), Bash(npx*), Bash(npm*), Bash(node*), Bash(gh issue*), Bash(gh search*), Bash(gh api *), mcp__github__list_issues, mcp__github__search_issues, mcp__github__issue_write, mcp__github__add_issue_comment, Read, Glob, Grep, Edit, Write, Agent
argument-hint: [--dry-run] [--no-defer]
---

# Peer Review: niche/* new work

Perform a structured peer review of the work **about to ship to Google Play** on the current `niche/*` branch — scoped to whatever the next merge into `niche/<TAG>-main` would carry (that merge triggers the Android Play Store build), plus any uncommitted changes. Concretely: on `niche/<TAG>-general` (or `niche/<TAG>-main`) the review base is `origin/niche/<TAG>-main`; on a feature branch (`niche/<TAG>-feature-*`) it is `origin/niche/<TAG>-general`. The intent is to catch issues **before** the merge that kicks off a production Android build. Separately detects and remediates backend / shared-library leaks introduced on this branch (compared to `origin/general`) by cherry-picking them over. This skill is intended to run **locally** with Docker Compose infrastructure active. It will not run automatically — you must invoke it explicitly.

**`--dry-run`**: Analyze and report findings without making any code changes, commits, cherry-picks, or running tests.

## Why this skill exists (read first)

There are **two** deploy pipelines, and the niche branch sits on only one of them:

- **Backend / web / shared-services deploy** runs on `general → stage → main`. Niche branches never merge into `stage`.
- **Mobile (Android) deploy** runs on `niche/<TAG>-general → niche/<TAG>-main`, which triggers a **Google Play Store build** of the niche app. The mobile build bundles the niche branch's `TherrMobile/*` plus the **compiled** `therr-react` / `therr-js-utilities` it imports.

This gives the skill two jobs:

1. **Pre-Play-build review (primary).** Review everything the next merge into `niche/<TAG>-main` would carry into a production Android build — catch bugs, regressions, and backwards-compatibility breaks **before** they reach users on Google Play. This is the diff against `origin/niche/<TAG>-main`.

2. **Leak detection (against `origin/general`).** Some paths can never reach production correctly from a niche branch and must live on `general`:
   - **Backend service code** (`therr-services/*`, `therr-api-gateway/*`), **database migrations**, and **shared infrastructure** (root `package.json`, `docker-compose*.yml`, `_bin/*`) — these are **dead code** on a niche branch. The mobile Play build does not run them; only `general → stage → main` deploys the backend. The mobile app calls these APIs over HTTP against the production backend, so the niche branch's copy never executes.
   - **Shared library code** (`therr-public-library/*`) is a special case: it **does** get bundled into the Android Play build (mobile imports it), but it is **also** consumed by the web clients and backend that deploy via `general`. Landing a shared-lib change only on the niche branch ships it to mobile while leaving web/backend on the old version — a silent divergence. So shared-lib changes still belong on `general` first (then merged down), and the skill still flags them as leaks.

   This skill's leak job is detecting these and lifting clean backend/shared commits over to `general`. Niche-appropriate work (mobile branding, brand-specific web views, brand assets, brand-specific config) stays on the niche branch.

---

## Step 0: Verify this is a local dev session with infrastructure running

This skill requires Docker Compose dev infrastructure. Check for the critical services:

```bash
docker ps --format "{{.Names}}\t{{.Status}}" 2>&1
```

Parse the output:
- Look for `therr-postgres-dev` with a `healthy` or `Up` status.
- Look for `therr-redis-dev` with a `healthy` or `Up` status.

**If Docker is not running at all** (command fails or returns nothing):
```
⛔ Infrastructure check failed: Docker is not running.
   This command requires the local Docker Compose dev environment.
   Start it with: docker compose -f docker-compose.dev.yml up -d
   Then re-run /quality-peer-review-niche once services are healthy.
```
Stop immediately. Do not proceed.

**If Docker is running but postgres or redis containers are missing/unhealthy**:
```
⛔ Infrastructure check failed: Required containers are not running or healthy.
   Missing or unhealthy:
     - therr-postgres-dev  ← <status or "not found">
     - therr-redis-dev     ← <status or "not found">

   Start infrastructure with: docker compose -f docker-compose.dev.yml up -d
   Or for infra-only: docker compose -f docker-compose.infra.yml up -d

   Wait for containers to be healthy, then re-run /quality-peer-review-niche.
```
Stop immediately. Do not proceed.

**If both postgres and redis are up**, print a brief confirmation:

```
✓ Infrastructure check passed
  therr-postgres-dev  Up (healthy)
  therr-redis-dev     Up (healthy)
```

---

## Step 1: Confirm niche branch and establish diff scope

### 1a: Confirm current branch matches `niche/*`

```bash
git branch --show-current 2>&1
```

If the current branch does not start with `niche/`, warn the user:
```
⚠ You are on '<branch>', not a niche/* branch.
  /quality-peer-review-niche is designed for niche branches.
  For the general → stage review, use /quality-peer-review instead.
```
Stop and ask the user to confirm before proceeding. Save the branch name as `<NICHE_BRANCH>` for use throughout the rest of the skill.

### 1b: Finish any in-progress merge, then pull origin/<NICHE_BRANCH> with autostash

First check for a merge already in progress (typically `general` being merged down):

```bash
git rev-parse -q --verify MERGE_HEAD && git log -1 --oneline MERGE_HEAD
git diff --name-only --diff-filter=U
```

If one is in progress, **resolve it yourself** (see 1b-i), commit it with `git commit --no-edit`,
and continue. Then pull, using `--autostash` so any uncommitted local changes are stashed before
the pull and re-applied after, keeping them in scope for the review:

```bash
git pull --autostash origin <NICHE_BRANCH> 2>&1
```

If the pull (or the autostash re-apply) reports `CONFLICT`, resolve those the same way.

#### 1b-i: Resolving conflicts

Resolve by file class. Read both sides of every hunk before choosing — never take a side wholesale
for a code file, and never leave a marker behind (`grep -c '^<<<<<<<\|^>>>>>>>' <file>` must be 0).

| File | Resolution |
|---|---|
| `TherrMobile/android/app/build.gradle` (`versionCode`, `versionName`, `applicationId`) | **Niche side, always.** The niche app has its own Play version sequence; taking `general`'s numbers strands every future niche release |
| Brand identity (`brandConfig.ts`, `app.json`, `eas.json`, launcher/splash assets, `strings.xml`, `colors.xml`) | Niche side |
| `VERSIONS.txt` | The side that came from `stage`/`general` — never hand-edit it |
| `context/memory/*.md` (daily logs) | Keep both blocks; drop a heading that ends up duplicated, merging its bullets |
| `docs/*.md` | Combine: for a bullet both sides edited, take the newer wording and re-add anything only the niche side had (niche-only paragraphs and bullets stay) |
| Locale `dictionary.json` | 3-way JSON merge (union of keys, newer value wins), 4-space indent; then `npm run locales:check` |
| Source code / tests | Merge semantically: keep the intent of **both** sides (e.g. a niche-only route param *and* `general`'s new refs). Rewrite any comment the merged code made stale |

Afterwards:

1. `git add` the resolved files and `git commit --no-edit`.
2. If the merge brought `general` down, run `/split-branch-prs verify-brand` — a clean-looking merge
   can still un-brand the app.
3. Run the tests of every package a conflicted file belongs to. A merged test file can break
   without any conflict (e.g. `general`'s test renders a screen without a niche-only prop, or uses
   a fixture valid only for the Therr brand); fix the test, not the niche code.

Stop and ask the user only when a hunk's two sides make incompatible product decisions you cannot
reconcile from the code, commit messages and docs — report the file, both sides and the choice.

### 1c: Fetch origin/general for comparison

```bash
git fetch origin general 2>&1
```

If `general` doesn't exist on origin, report it and stop:
```
⛔ Cannot diff: branch 'general' not found on origin.
```

### 1d: Establish two diff bases

This skill uses **two separate diff bases** because leak detection and peer review answer different questions:

- **`<REVIEW_BASE>`** — the peer-review base. Scopes Steps 3–7 to **the work about to ship to Google Play**, not everything that's ever lived on the niche line.
  - On a deploy-track niche branch (`niche/<TAG>-general` or `niche/<TAG>-main`): `<REVIEW_BASE>` = `origin/niche/<TAG>-main`. Review covers everything the next merge into `-main` would carry into a production Android build, plus uncommitted changes. (When the current branch *is* `niche/<TAG>-main`, this naturally reduces to unpushed commits + uncommitted changes.)
  - On a feature branch off a niche line (e.g. `niche/HABITS-feature-foo`): `<REVIEW_BASE>` = `origin/niche/<TAG>-general`. Review covers commits unique to the feature branch + uncommitted changes (the pre-`-general`-merge review).
  - **Fallback:** if `origin/niche/<TAG>-main` does not exist (the niche has no Android deploy branch yet), fall back to `<REVIEW_BASE>` = `origin/<NICHE_BRANCH>` (unpushed commits + uncommitted changes) and note in the report that no `-main` deploy branch was found.

- **`origin/general`** — the leak-detection base. Backend leaks are dead code, and shared-library leaks diverge mobile from web/backend, regardless of which niche sub-branch introduced them. Used in Step 2 only.

#### Determine `<REVIEW_BASE>`

Extract the niche tag from `<NICHE_BRANCH>`. The pattern is `niche/<TAG>-...` where `<TAG>` is uppercase letters (e.g. `HABITS`, `TEEM`):

```bash
NICHE_TAG=$(echo "<NICHE_BRANCH>" | sed -E 's|^niche/([A-Z]+)-.*$|\1|')
```

If extraction fails (output equals input or is empty), warn and stop:
```
⛔ Cannot parse niche tag from branch '<NICHE_BRANCH>'.
   Expected pattern: niche/<TAG>-... (e.g. niche/HABITS-general, niche/TEEM-feature-foo).
```

Fetch both the `-main` (Android deploy) and `-general` (parent) branches from origin so the comparison is fresh:
```bash
git fetch origin niche/${NICHE_TAG}-main 2>&1     # may not exist for every niche
git fetch origin niche/${NICHE_TAG}-general 2>&1
```

If `niche/<TAG>-general` doesn't exist on origin, report and stop:
```
⛔ Cannot diff: branch 'niche/<TAG>-general' not found on origin.
```

Check whether the `-main` deploy branch exists:
```bash
git ls-remote --heads origin niche/${NICHE_TAG}-main 2>&1
```

Set the review base:
- If `<NICHE_BRANCH>` is `niche/${NICHE_TAG}-general` **or** `niche/${NICHE_TAG}-main`:
  - If `origin/niche/${NICHE_TAG}-main` exists: `<REVIEW_BASE>` = `origin/niche/${NICHE_TAG}-main` (the Android Play-build gate — review everything the next merge into `-main` would ship).
  - Otherwise (no `-main` deploy branch yet): `<REVIEW_BASE>` = `origin/<NICHE_BRANCH>` (fallback — unpushed + uncommitted). Note this in the report.
- Otherwise (feature branch): `<REVIEW_BASE>` = `origin/niche/${NICHE_TAG}-general`

#### Build the review diff (drives Steps 3–7)

**Start the coverage list.** List every non-merge commit in scope. It becomes the Coverage section of
the final report, where each commit ends up **read**, **skimmed** or **skipped**, with a reason for
the last two:

```bash
git log --no-merges --reverse --format='%h | %(trailers:key=Change-Reviewed,valueonly,separator=%x2C) | %s' <REVIEW_BASE>..HEAD
```

The middle column is filled when `/work-plan` had the change reviewed before its PR.

**Look at `--stat` before any content, and never read the diff unfiltered.** A niche release carries
everything merged down from `general`. The 2026-12-23 Habits release was 1.2 MB of raw diff, far more
than one context can review. Filtering and narrowing as below cut it to about 0.7 MB, which is still a
job for Step 4a's split:

```bash
git diff <REVIEW_BASE> --stat -- . \
  ':(exclude)**/package-lock.json' \
  ':(exclude)therr-public-library/*/lib/**' \
  ':(exclude)**/*.png' ':(exclude)**/*.jpg' ':(exclude)**/*.jpeg' ':(exclude)**/*.gif' \
  ':(exclude)**/*.svg' ':(exclude)**/*.jsbundle' ':(exclude)**/*.aab' ':(exclude)**/*.apk' \
  ':(exclude)context/**' ':(exclude)docs/**' \
  2>&1
```

Keep the compiled-library filter scoped to `therr-public-library/*/lib/**`. A bare `**/lib/**` also
hides `_bin/lib/**`.

Then narrow by what the Play build can run:

- **Backend paths this niche did not change** (`therr-services/**`, `therr-api-gateway/**`): don't read
  them here. The app doesn't bundle them, and they belong to the `/quality-peer-review` run on `general`.
  Compare with the last merge from `general` to tell. No output means nothing was changed here, and any
  file listed gets a full review:
  ```bash
  git diff --name-only $(git merge-base origin/general HEAD) -- therr-services therr-api-gateway
  ```
  Mark commits that touch only unchanged backend paths `skipped: backend, belongs to the general review`. Step 3 still
  checks whether they are live on `main`.
- **App and shared-library commits already on `origin/stage`** have been through `/quality-peer-review`
  (`git fetch origin stage`, then `git merge-base --is-ancestor <sha> origin/stage`). Read them for what
  is different *in this brand*: brand conditionals, hidden routes and menus, copy, theme, and
  features this app has and Therr doesn't.
- **Everything else** gets a full review.

If what's left is under ~2,000 changed lines and 25 commits, read it now with the same filters and no
`--stat`. Otherwise leave the reading to Step 4a.

Note any untracked files:
```bash
git status --short 2>&1
```

#### Hygiene checks

Check whether the niche branch is behind `general`:
```bash
git log --oneline HEAD..origin/general 2>&1
```
If non-empty, note it for the final report — the user should consider merging `origin/general` into the niche branch.

If on a feature branch (i.e. `<REVIEW_BASE>` is `origin/niche/<TAG>-general`), also check whether the feature branch is behind its parent:
```bash
git log --oneline HEAD..origin/niche/${NICHE_TAG}-general 2>&1
```
If non-empty, note it — the feature branch should consider merging the parent niche branch in.

If reviewing against `-main` (deploy-track branch), check whether `-main` has commits this branch lacks — e.g. a hotfix landed directly on `-main`:
```bash
git log --oneline HEAD..origin/niche/${NICHE_TAG}-main 2>&1
```
If non-empty, note it — the deploy-track branch should merge `-main` back in before shipping so the Play build doesn't drop the hotfix.

#### No-op short-circuit

If the review diff is empty AND no leaked files exist against `origin/general` (Step 2a will compute these — for the short-circuit, do a quick `git diff origin/general --name-only` and grep for must-be-on-general paths):
```
ℹ No new work in review scope and no backend / shared-library leaks against origin/general.
  Nothing to review.
```
Stop.

If the review diff is empty but pre-existing leaks exist on the broader niche line, continue to Step 2 to surface them — Steps 3–7 will then no-op naturally.

#### Summary

Print:
- Review base used: `<REVIEW_BASE>` (and whether it's the `-main` Play-build gate, the `-general` parent, or the `-main`-missing fallback)
- Leak base: `origin/general`
- Number of commits ahead of `<REVIEW_BASE>` (review scope — for a deploy-track branch, this is **what the next Play build would ship**)
- Number of commits ahead of `origin/general` (full niche divergence — informational)
- Files changed in review scope (from `--stat`)
- Whether unstaged/staged-but-uncommitted changes are included
- Which packages the review touches (TherrMobile/*, therr-client-web/*, therr-services/*, etc.)
- Whether the branch is behind `origin/general`, behind `-main` (hotfix not merged back), and/or behind its parent niche branch

---

## Step 2: Detect & remediate backend / shared-library leaks (CRITICAL)

This is the most important step. Define **must-be-on-general paths** as any file matching one of:

```
therr-api-gateway/**
therr-services/**
therr-public-library/therr-js-utilities/**
therr-public-library/therr-react/**
therr-public-library/therr-styles/**
**/migrations/**
**/db/migrations/**
package.json                      (root level only — not TherrMobile/package.json or service package.json files)
package-lock.json                 (root level only)
docker-compose*.yml               (root level only)
_bin/**
```

Any change to these paths on a niche branch is a **leak** and must be moved to `general` to ever reach production.

### 2a: Enumerate leaked files

Compute two leak sets:

```bash
# Full picture: all leaked files vs origin/general (informational)
git diff origin/general --name-only 2>&1

# Actionable: leaks introduced in the review scope (these get cherry-picked)
git diff <REVIEW_BASE> --name-only 2>&1
```

Filter both to only the must-be-on-general paths above. Also check `git status --short` for uncommitted changes that match — these belong to the actionable set.

Define:
- **Actionable leaks** = files in the `<REVIEW_BASE>` diff matching must-be-on-general paths, plus uncommitted matches.
- **Pre-existing leaks** = (full set) − (actionable set). Report only; do not auto-remediate (they were already on the parent niche branch).

If both sets are empty, print:
```
✓ No backend / shared-library leaks detected.
```
Skip to Step 3.

If only pre-existing leaks exist (review scope is clean), print them as "see also" and skip the cherry-pick steps:
```
ℹ Pre-existing leaks on the niche line (not introduced by this branch):
    <list>
  These were already on the parent niche branch. To address them, switch
  to niche/<TAG>-general and re-run /quality-peer-review-niche there.
```
Skip to Step 3.

### 2b: Categorize each actionable leak

Operate on the **actionable** set only (leaks introduced in the review scope). For each actionable leaked file, determine which commit(s) on this branch introduced the change:
```bash
git log <REVIEW_BASE>..HEAD --oneline -- <file> 2>&1
```

Then for each commit that touched any actionable leaked file, classify it:

```bash
git show --stat --name-only <sha> 2>&1
```

- **Clean backend commit**: every file touched falls under the must-be-on-general paths.
- **Mixed commit**: touches both must-be-on-general paths and other (niche-appropriate) paths.

Also identify **uncommitted leaked files** (in working tree, not yet committed). These are handled separately in 2e.

### 2c: Report findings

Before remediating, print a clear inventory so the user can interrupt if anything looks wrong:

```
🔎 Backend / shared-library leaks detected on <NICHE_BRANCH>:

  Actionable (introduced in review scope):

    Clean backend commits (will be cherry-picked to general):
      <sha-short> "commit message"  — <N> files
      ...

    Mixed commits (cannot auto-remediate — manual split required):
      <sha-short> "commit message"
        Backend files: <list>
        Niche files:   <list>
      ...

    Uncommitted leaked files (will be moved to general working tree):
      <file>
      ...

  Pre-existing on parent niche line (informational — not auto-remediated):
    <file>
    ...
```

If `--dry-run`, stop here for this step and continue to Step 3 without modifying anything.

### 2d: Remediate clean backend commits (skip if `--dry-run`)

Cherry-pick clean backend commits to `general` in chronological order (oldest first). The niche branch's history is **not** rewritten — these commits stay on the niche branch as well. The duplicates will be subsumed when `general` is later merged into the niche branch.

```bash
# Save current branch
ORIGINAL_BRANCH=$(git branch --show-current)

# Switch to general
git checkout general 2>&1

# Verify local general is at or ahead of origin/general; fast-forward if behind
git merge --ff-only origin/general 2>&1
```

If `--ff-only` fails (local general has diverged from origin/general):
```
⛔ Local 'general' has diverged from origin/general.
   Cannot safely cherry-pick. Resolve the divergence first
   (e.g., reset general to origin/general or rebase your local commits),
   then re-run /quality-peer-review-niche.
```
Switch back to the niche branch (`git checkout $ORIGINAL_BRANCH`) and stop.

For each clean backend commit (in chronological order):
```bash
git cherry-pick <sha> 2>&1
```

If a cherry-pick fails with a conflict:
```bash
git cherry-pick --abort 2>&1
git checkout $ORIGINAL_BRANCH 2>&1
```
Then report:
```
⛔ Cherry-pick conflict applying <sha> "<msg>" to general.
   Aborted and returned to <NICHE_BRANCH>.
   This usually means general has diverged from where the niche commit was based.
   Manual cherry-pick or rebase is required. After resolving, re-run /quality-peer-review-niche.
```
Stop.

After all cherry-picks succeed, return to the niche branch:
```bash
git checkout $ORIGINAL_BRANCH 2>&1
```

Record the cherry-picked SHAs for the final report.

### 2e: Remediate uncommitted leaked files (skip if `--dry-run`)

For uncommitted backend files, move them to `general` without auto-committing — the user should write the commit message themselves since they wrote the code:

```bash
ORIGINAL_BRANCH=$(git branch --show-current)

# Stash only the leaked files
git stash push -m "niche-backend-leak" -- <leaked-file-1> <leaked-file-2> ... 2>&1

git checkout general 2>&1
git merge --ff-only origin/general 2>&1
git stash pop 2>&1
```

If `git stash pop` produces conflicts:
```
⛔ Stash pop conflict moving uncommitted backend files to general.
   The files are still in the stash; switch back to <NICHE_BRANCH> with:
     git checkout <NICHE_BRANCH>
     git stash list   # find the niche-backend-leak entry
     git stash pop <ref>
   Resolve manually, then re-run.
```
Stop.

Otherwise, leave the changes staged-or-unstaged on `general` for the user to inspect and commit. Then return to the niche branch:
```bash
git checkout $ORIGINAL_BRANCH 2>&1
```

Note in the final report: the user must `git checkout general`, review, and commit those changes manually.

### 2f: Mixed commits — report only

For mixed commits, do **not** rewrite history (the niche branch may have been pushed and shared). Report the SHA, the backend files, and a recommended manual procedure:

```
⚠ Mixed commit cannot be auto-remediated:
  <sha> "<msg>"
  Backend files (must move to general): <list>
  Niche files (stay on niche):          <list>

  Recommended manual fix:
    1. Save the backend portion as a patch:
         git show <sha> -- <backend-files...> > /tmp/backend.patch
    2. Apply it to general as a new commit:
         git checkout general && git apply /tmp/backend.patch
         git add <backend-files...> && git commit -m "<rewritten message>"
    3. The duplicate backend files on niche will be reconciled when
       general is later merged into the niche branch.
```

---

## Step 3: Backwards compatibility analysis

Even after backend leaks have been moved to `general`, the niche branch still ships frontend/mobile updates that must remain backwards compatible with the API version currently deployed. This step is the whole point of gating against `-main`: the merge into `niche/<TAG>-main` builds and submits the Android app to Google Play, and **mobile apps cannot be force-updated** — a client that depends on an API or shared-lib change still riding the slower `general → stage → main` backend pipeline will be broken in production until that backend ships. The mobile (Play) and backend (`main`) pipelines run independently, so the mobile release can land *first*.

The cardinal rule: **do not let the Play build go out ahead of the backend it depends on.**

**Run the route check first**, `--dry-run` included, since it only reads:

```bash
git fetch origin main 2>&1
npm run gateway-routes:check 2>&1
```

It compares every request the app makes with the gateway routes on `origin/main`, whichever commit added
them. Act on the exit code:

- **1, "not on origin/main"**: **blocking.** List each route in the report, and tell the user to hold the
  merge into `niche/<TAG>-main` until `general → stage → main` has deployed them. The one exception is
  code that handles the 404 on purpose. Read the caller, and quote the line that does it.
- **1, "match no gateway route"**: a Category A bug. No deploy will fix it.
- **2**: the check didn't run. Say so in the report. It is not a pass.
- **0** covers mobile routes only. It doesn't see response fields, web clients or shared-library exports,
  and `main` may still be deploying. Keep checking those by hand.

Flag any of the following as **breaking risk**:

1. **Mobile or web code that calls APIs only present on general** — e.g. a route that exists in `therr-api-gateway/src/` only on `general` (or only after Step 2's cherry-picks) but not yet on `main`. The niche client release would 404 in production until the API ships. The route check covers mobile. Check web changes by hand.
2. **Mobile or web code that depends on shared-library changes not yet released** — e.g. importing a new export from `therr-react` that only exists on `general`.
3. **Niche-only response-shape assumptions** — if the niche client expects a response field that's only added by a backend change still pending deploy.

Use:
```bash
git diff <REVIEW_BASE> -- TherrMobile/ therr-client-web/ therr-client-web-dashboard/ 2>&1
```
to focus the analysis on niche-side files **introduced by this branch**.

For each risk found, report clearly:
```
⚠ Backwards compatibility risk:
  File: TherrMobile/main/routes/Foo.tsx
  Issue: Calls /v1/foo/bar which only exists on general (cherry-picked above) — not yet in main.
  Recommendation: Hold the niche client release until the corresponding API change has shipped to main.
```

If no breaking risks are found, note that explicitly.

---

## Step 4: Review the diff

### 4a: Read it

Review the **non-leak** portion of the **review diff**: the changes between `<REVIEW_BASE>` and `HEAD`, as
narrowed in Step 1d, excluding files already handled in Step 2.

**Small** (25 or fewer non-merge commits **and** under ~2,000 changed lines after the filters):
review it yourself. Read the "Method" and "Checklist" sections of
`.claude/agents/change-reviewer.md` first and apply them to each feature in the diff.

**Large** (over either limit): split the review by **feature, not by package**. A bug that
crosses app, gateway and service is invisible to a reviewer who only holds one of them.

1. **Group the commits.** Start from the merged PRs (`git log --merges --oneline <REVIEW_BASE>..HEAD`)
   and the `(#issue)` numbers in subjects. Commits that share an issue, or that change the same
   function, belong together whichever packages they touch. Aim for at most ~10 commits or
   ~1,500 changed lines per group. Uncommitted changes are a group of their own.
2. **Check that nothing fell out.** Every commit and every file in the filtered diff must be in at
   least one group. List the leftovers and place them.
3. **Launch one `change-reviewer` agent per group**, up to four at a time, with the base, commits,
   files, brand and intent. If that agent type isn't available, give a general-purpose agent the
   same brief and tell it to follow `.claude/agents/change-reviewer.md`.
4. **Review the seams yourself** once the reports are in. Look at files that appear in more than one
   group, and at any payload, table, event or shared-library export that one group writes and another
   reads. Each group can be right alone and wrong together.
5. **Send someone back** for any commit a report marks skimmed or skipped without a good reason.

Tell each reviewer the brand, and which of its commits are already on `origin/stage`, so it spends its
time on what is new or behaves differently in this app.

### 4b: Confirm and classify

Before you act on a finding, open the code it cites and confirm it yourself. A confirmed finding
goes into a category below. One you can't confirm goes into Suggestions, with the check that would
settle it. Don't fix a bug on an agent's word alone.

Classify findings into these categories. Only flag genuine issues — do not invent problems.

### Category A: Bugs
- Logic errors, off-by-one issues, incorrect conditionals
- Missing null/undefined checks at system boundaries (user input, external API responses)
- Incorrect error handling (swallowing errors, wrong HTTP status codes)
- Race conditions or missing async/await
- Brand-conditional code that forgets to handle the niche brand variation correctly

### Category B: Low-Risk Improvements (implement unless `--dry-run`)
Apply these without asking:
- Unused imports or variables (lint-flagged)
- Inconsistent indentation or formatting issues
- Dead code (unreachable branches, commented-out code blocks)
- Obvious typos in variable names, comments, or string literals
- Missing `const` where `let` is used but not reassigned
- Duplicate logic within the same file that can be deduplicated simply

### Category C: Suggestions (report but do not implement)
These require more judgment or have wider impact:
- **Possible "should-be-shared" candidates**: niche-side changes that look generally applicable to all brands and might belong on `general` instead (e.g. a TherrMobile component change with no brand conditional). Per CLAUDE.md, ask the user before assuming.
- Patterns that could be abstracted into shared utilities (per CLAUDE.md abstraction rules)
- Performance concerns (N+1 query patterns, missing indices — flag, don't change schema)
- Security observations (logging sensitive data, missing input sanitization)
- Opportunities to improve error messages for developers
- Missing locale strings — if the diff adds user-facing copy in one locale dictionary but not all three (`en-us`, `es`, `fr-ca`), flag it (see CLAUDE.md i18n section)

---

## Step 5: Implement improvements (skip if `--dry-run`)

For each **Category B** improvement and **Category A** bug fix:

1. Read the affected file before editing.
2. Apply the change using Edit.
3. Keep each change minimal — fix exactly what was identified, nothing more.
4. Ensure changes remain backwards compatible (per Step 3 criteria).
5. **Do not add new must-be-on-general changes** in this step — if a fix would touch backend/shared-library code, treat it as a Category C suggestion instead and direct the user to make that fix on `general`.

### Step 5a: Add regression tests for bugfixes

For each **Category A** bugfix applied above, decide whether a regression test would add meaningful protection against the bug recurring. The goal is to lock in the corrected behavior, not to chase coverage.

**Add a regression test when the fix involves:**
- A logic error, incorrect conditional, or off-by-one (wrong operator, missing branch, inverted check)
- Previously unhandled edge cases at a boundary (null/undefined input, empty collection, zero/negative values, boundary dates)
- Incorrect error handling (swallowed errors, wrong HTTP status codes, wrong error shape)
- Incorrect data transformation, filtering, sorting, or aggregation
- A bug that silently returned incorrect results rather than throwing — these are the highest-value tests
- A missing `await` or race-condition fix that can be expressed as an ordered assertion

**Skip writing a test when:**
- The fix is a Category B improvement (typo, formatting, dead code, unused import, `let`→`const`) — these do not warrant tests
- The bug is purely cosmetic, log-only, or affects developer tooling rather than runtime behavior
- A passing test already covers the corrected behavior (verify by reading it — do not assume)
- Reproducing the bug requires significant new test scaffolding (new mocks for third-party SDKs, new DB fixtures, standing up services that aren't already covered), and the fix itself is low-risk
- The surface is UI-only in a package without a test runner configured for that surface

### For each test worth writing

1. **Locate the existing test file** for the affected module. Follow the package's existing convention — check neighboring files.
2. **Prefer unit tests over integration tests** when the bug can be exercised at the function or handler level with existing mocks.
3. **If no test file exists** for the module and the module is reasonably testable, create a minimal new test file matching the package's conventions. Do not introduce a new test framework or runner.
4. **Write a focused test** that would have failed against the pre-fix code and passes against the post-fix code.
5. **Name the test by the observable symptom**, not the implementation detail.
6. **Run the new test(s) in isolation** to confirm they pass.

If a bugfix genuinely cannot be covered without disproportionate effort or domain knowledge you don't have, **do not fabricate a test**. Record it under "Regression Tests" with a one-line reason.

### Commit

After all edits and new/updated tests, commit the changes to the niche branch (the current branch). Stage only the files you modified — do not use `git add -A` or `git add .`:

```bash
git add <file1> <file2> <test-file> ...
git commit -m "peer-review: fix bugs, add regression tests, and apply low-risk improvements from <NICHE_BRANCH> review"
```

If no tests were added, drop "add regression tests" from the commit message. If there is nothing to implement (no bugs, no Category B items), skip this step.

---

## Step 6: Run tests

**Skip this step under `--dry-run`**, and say in the report that nothing was run.

Test **everything the review diff ships**, whether or not the review changed anything. A review that
finds no bugs still has to show that the build it is approving passes. Packages come from:
1. The review diff (`git diff --name-only <REVIEW_BASE>`), plus anything Step 5 edited
2. Files cherry-picked to `general` in Step 2d

### On the niche branch

If the review diff touches `therr-public-library/**`, or `general` was merged down since the last build,
rebuild the shared libraries first. The app and its tests read the compiled `lib/`, which may have
been built from another branch:

```bash
npm run pr:build:shared-libs 2>&1
```

| Review diff touches | Run |
|---|---|
| `TherrMobile/**` or `therr-public-library/**` | `npm run pr:test:unit:mobile` |
| `therr-public-library/therr-js-utilities/**` | `npm run pr:test:unit:js-utils` |
| `therr-public-library/therr-react/**` | `npm run pr:test:unit:therr-react` |
| `therr-client-web/**` / `therr-client-web-dashboard/**` | `npm run pr:test:unit:web` / `npm run pr:test:unit:dashboard` |
| `**/locales/**` or any user-facing string | `npm run locales:check` |
| A file in `scripts/mirrored-files/mirror-targets.json` | `npm run mirrors:check` |
| `therr-services/**`, `therr-api-gateway/**` | That service's `pr:test:unit:*` and `pr:test:integration:*`, **only if** Step 1d found the niche line changed it. Otherwise report "unchanged from general" |

Run them from the repo root, and never `cd` in a batched call: the working directory carries over to
every later command.

### On `general`, for cherry-picks

If the cherry-picks touched a backend service, run that service's tests against `general`. Switch branches, run, switch back:

```bash
ORIGINAL_BRANCH=$(git branch --show-current)
git checkout general
npm run pr:test:unit:<service-short-name> 2>&1
npm run pr:test:integration:<service-short-name> 2>&1
git checkout $ORIGINAL_BRANCH
```

Service wrappers: `pr:test:unit:gateway`, `pr:test:unit:users`, `pr:test:unit:maps`, `pr:test:unit:messages`, `pr:test:unit:reactions`, `pr:test:unit:push`, `pr:test:unit:websocket`, plus the `pr:test:integration:*` equivalents.

### Test failure handling

For each failing test:
1. Read the test file to understand what it validates.
2. Determine if the failure is caused by a change in the diff (expected to need updating) or pre-existing.
3. Fix the test or the implementation as appropriate, on the **branch where the change lives** (general for cherry-picks, niche for everything else).
4. Re-run to confirm.

If a failure cannot be resolved without a large refactor or domain knowledge you don't have, report it clearly and stop trying.

---

## Step 7: Quality check

**Skip this step under `--dry-run`.** Otherwise run linting and type-checking on:
1. Every source file in the review diff, plus files you modified in Steps 5 and 6 (on the niche branch)
2. Files cherry-picked to `general` in Step 2d (on `general`)

As in Step 6, leave out backend packages the niche line didn't change.

### Rebuild shared libraries first (when applicable)

On the niche branch, Step 6 already did this. Rebuild again only if you edited a library since, or
after switching back from `general`.

Dependent packages consume the **compiled `lib/`** output of `therr-react` and `therr-js-utilities`, not the TypeScript sources. If those libraries were touched by the cherry-picks in Step 2d, rebuild them on `general` before running per-package `tsc`:

```bash
git checkout general
npm run pr:build:js-utils 2>&1     # if therr-js-utilities was touched
npm run pr:build:therr-react 2>&1  # if therr-react was touched
```

Build `therr-js-utilities` first when both changed — `therr-react` consumes it.

### Lint and type-check

For each affected package:
```bash
npx eslint <file1> <file2> ... --fix-type problem,suggestion,layout --fix --no-error-on-unmatched-pattern 2>&1
npm run pr:typecheck:<pkg-short-name> 2>&1   # every package except mobile
npm run pr:tsc-baseline:mobile 2>&1          # TherrMobile
```

**Mobile is a baseline gate, not a zero-error gate.** `TherrMobile` carries old type errors, so
`pr:typecheck:mobile` always fails and proves nothing. `pr:tsc-baseline:mobile` fails only on errors
that aren't in `TherrMobile/.tsc-baseline`. Treat a new one as a Category A finding. Never pass
`--update` to make it green.

Available typecheck wrappers: `pr:typecheck:gateway`, `pr:typecheck:users`, `pr:typecheck:maps`, `pr:typecheck:messages`, `pr:typecheck:reactions`, `pr:typecheck:push`, `pr:typecheck:websocket`, `pr:typecheck:js-utils`, `pr:typecheck:therr-react`, `pr:typecheck:web`, `pr:typecheck:dashboard`.

`--fix-type` is required, not cosmetic: `reportUnusedDisableDirectives` in
`eslint-config/base.js` makes stale `eslint-disable` comments auto-fixable, so a bare
`--fix` deletes them across every file you pass. After linting, check `git status --short`
and revert anything you did not deliberately edit.

Switch back to the niche branch when finished:
```bash
git checkout $ORIGINAL_BRANCH
```

Do not consider the review complete until ESLint passes with zero errors on all in-scope files, the mobile baseline shows no new errors, and every other in-scope package type-checks with zero errors.

### Commit fixes made while testing

If Steps 6 or 7 led to more edits on the niche branch, commit them now as a second commit. Don't amend
the Step 5 commit. Stage only those files:

```bash
git add <file1> <file2> ...
git commit -m "peer-review: fix failures found while testing <NICHE_BRANCH>"
```

---

## Step 8: Persist manual post-deploy steps to the WIP tracker

Before printing the final report, identify any **manual steps the user must
take after this review** — items code alone cannot complete.

Examples specific to niche peer reviews:

- Merging `niche/<TAG>-general → niche/<TAG>-main` to trigger the Android
  Play Store build — only after any backend/shared-lib dependency has
  shipped (see Step 3), so the mobile release doesn't outrun its API
- Pushing `general` (after reviewing cherry-picked backend commits)
- Committing uncommitted backend changes left in `general`'s working tree
- Manually splitting mixed commits identified in Step 2
- Running migrations introduced by cherry-picked commits on `general` →
  `stage` → `main` after each merge step
- Verifying that brand-isolation flips (shadow → enforce) have a clean
  7-day production window before they ride the next deploy
- Re-submitting sitemap to Google Search Console if SSR routes changed
- Re-warming AWS SES sender reputation if outreach copy changed

For each item, append a checkbox line to `docs/WORK_IN_PROGRESS.md` inside
the marked region:

```
<!-- skill-followups:start -->
- [ ] (YYYY-MM-DD, /quality-peer-review-niche) <action> — <why>
<!-- skill-followups:end -->
```

Implementation: read the file on the `general` worktree (the file lives
there, not on the niche branch — niche branches don't deploy). Locate the
`<!-- skill-followups:start -->` marker and insert new lines immediately
before `<!-- skill-followups:end -->`. Do **not** duplicate items already
present (match on the action text). If no manual steps are required, skip
this step entirely.

Because this skill operates across two branches (niche + general), append
to the WIP file on **whichever branch you're committing to next**:

- If new cherry-picked commits exist on `general`, append to
  `docs/WORK_IN_PROGRESS.md` on `general` and amend the most recent
  cherry-pick (or create a separate "follow-ups" commit on general).
- If only niche-side changes were made, do **not** edit
  `docs/WORK_IN_PROGRESS.md` from the niche branch — the file is owned by
  general and a niche-side edit would be dead code per the deployment
  rules. Instead, append the lines to a small temporary file
  (`/tmp/wip-followups.md`) and surface the items in the final report so
  the user can land them on `general` themselves. Mention this clearly.

If `docs/WORK_IN_PROGRESS.md` does not exist on `general`, skip silently
and surface the items only in the final report.

---

## Step 9: Final report

Output a structured summary:

```
## Peer Review Summary: <NICHE_BRANCH> → <REVIEW_BASE target> (pre-Play-build)

### Diff Scope
  Review base:                       <REVIEW_BASE>  (<-main Play-build gate | -general parent | -main-missing fallback>)
  Commits ahead of <REVIEW_BASE>:    <N>  (review scope — what the next Android Play build would ship)
  Commits ahead of origin/general:   <N>  (full niche divergence — informational)
  Behind origin/general by:          <N> commits  (consider merging general → niche)
  Behind -main by:                   <N> commits  (hotfix on -main not merged back — merge before shipping)  [deploy-track branches only]
  Behind parent niche by:            <N> commits  (consider merging parent → branch)  [feature branches only]
  Niche packages affected:           <list>
  Unstaged/staged local changes:     <yes/no>

### Coverage
  Commits: <N> read · <N> skimmed · <N> skipped   (reviewed in <n> groups | by one reader)
  Not fully read: <sha "subject": why, or "none">
  Seams checked: <files or contracts shared between groups, or "n/a, one reader">

### Backend / Shared-Library Leaks
  Actionable (introduced in review scope):
    Cherry-picked to general (clean commits):
      - <sha> "msg" — <files>
      - ...
    Uncommitted leaks moved to general working tree (review and commit manually):
      - <files>
    Mixed commits requiring manual split:
      - <sha> "msg" — backend: <files>, niche: <files>
  Pre-existing on parent niche line (informational):
    - <files>
  <Or: "✓ No backend / shared-library leaks detected.">

### Backwards Compatibility
  Gateway routes: <"✓ all <N> on origin/main" | "⛔ HOLD THE PLAY BUILD: <routes>" | "not run: <why>">
  <"✓ No breaking risks found" or list of risks with resolutions>

### Changes Made (on <NICHE_BRANCH>)
  Bugs fixed:
    - <description> in <file:line>
  Improvements applied:
    - <description> in <file:line>
  Regression tests added:
    - <test name> in <test file> — covers <bugfix>
    - <or: "None — no bugfixes warranted a new test">
  Regression tests skipped (with reason):
    - <bugfix> — <one-line reason>
  Tests fixed:
    - <description>

### Verification
  Unit tests:        <each package in the review diff: pass/fail>
  Integration tests: <pass/fail, or "backend unchanged from general">
  Locales / mirrors: <pass/fail/not in scope>
  Lint:              <"✓ 0 errors" or remaining issues>
  Type-check:        <"✓ 0 errors" per package; mobile: "✓ no new baseline errors" or the new ones>
  <Or: "Not run (--dry-run)">

### Manual Steps Required After This Review
  - Merge to trigger the Android Play build (only after backend deps ship):
      git checkout niche/<TAG>-main && git merge --no-ff niche/<TAG>-general && git push origin niche/<TAG>-main
      (--no-ff is required: the EAS gate diffs HEAD^1..HEAD, and a fast-forward makes HEAD^1 the
       niche-general line rather than the previous -main tip — see docs/SECRETS_AND_LOCAL_BOOTSTRAP.md § 7)
  - Push general (after reviewing cherry-picked commits):
      git checkout general && git push origin general
  - Commit any uncommitted backend changes left on general's working tree
  - Manually split mixed commits (see procedure above)
  - Database migrations (run on general / stage / main as appropriate)
  - <other steps>
  <Or: "None identified.">

  Note: items in this section have also been appended to
  `docs/WORK_IN_PROGRESS.md` on `general` under "Skill-generated items"
  (between the `<!-- skill-followups:start -->` markers) so they survive
  across sessions and are visible to coding agents at session start.
  See Step 8 for the cross-branch behavior.

### Suggestions (Not Implemented)
  <Category C items — including any "this looks shared, should it be on general?" candidates>

### Config Recommendations
  <Low-risk, high-reward configuration changes worth considering>
  <Or: "None identified.">
```


---

## Step 10: Offer to defer what you did not implement

Category C suggestions, and any Category A bug you decided not to fix here, exist
only in this report. The report scrolls away; the finding is lost. **Offer to file
the ones worth keeping as GitHub issues**, in one line, at the end of the run:

> "3 of the suggestions above are worth keeping — file them as issues? (`/github-issues defer`)"

Skip this step under `--dry-run` (filing an issue is a write) or `--no-defer`, and say
in the report that the findings were not persisted anywhere.

Then file the ones the user takes, per `/github-issues` § `defer`: the finding you
already wrote is the issue body, and the paths you already have decide the branch.

Judgement, not volume — **do not file every Category C item.** File a suggestion when
it names a specific file and a specific consequence, and skip it when it is a general
observation ("this could be abstracted"). A tracker full of vague suggestions is one
nobody reads, and it makes `/work-plan` worse rather than better.

Never file for something this run already fixed. The commit is the record.

---

## Rules

- **"No bugs found" needs the Coverage section to back it.** If any commit was skimmed or skipped, say
  which and why in the same sentence. A review that ran out of room is not a clean review.
- **Always test what ships.** Steps 6 and 7 cover the whole review diff, even when the review changed nothing.
- **Never update the mobile tsc baseline to make a check pass.**
- **Never push** — commits and cherry-picks stay local; the user decides when to push and merge.
- **Never rewrite niche branch history** — no `rebase`, no `commit --amend`, no `reset --hard`, no `cherry-pick` followed by removal. The niche branch is treated as if it has been pushed.
- **Cherry-picks to `general` are additive and safe** — duplicates left on the niche branch will be subsumed when `general` is later merged into niche.
- **Mixed commits are reported only** — never auto-split them.
- **Never run destructive git commands** without explicit user confirmation.
- **Never skip the infrastructure check** — if Step 0 fails, stop completely.
- **Resolve merge conflicts, don't stop on them** (Step 1b-i) — stop only for an irreconcilable product decision.
- **Scope niche-side changes to the diff** — do not refactor code that wasn't touched.
- **Do not implement Category C suggestions** — report them only.
- **If a niche-side fix would require changing a must-be-on-general path**, do not make the change here — report it as a Category C item directing the user to make the fix on `general`.
- When in doubt about whether a change is safe, skip it and add it to the Suggestions section instead.
- **Report-only findings are not durable.** Before finishing, offer to defer the specific ones as GitHub issues — a suggestion that names a file and a consequence is worth an issue; a general observation is not.
