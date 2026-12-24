# Claude Code Instructions

Monorepo for Therr App and its niche variants. 13 packages, ~250k LOC.
Most of what you need is inferable from the filesystem — what follows is the
subset that is **not**, plus the gotchas that have actually cost time.

Package-specific detail lives in each package's own `CLAUDE.md`, which loads
automatically when you work in that directory. Full doc index: [`docs/README.md`](docs/README.md).

## Branch Awareness (check this first)

Before making code changes, check the current git branch.

- **`general`** — shared code inherited by all niche apps. The only path to production.
- **`niche/*`** (e.g. `niche/HABITS-general`) — app-variant branding, assets, config.
- **`stage`** — merging `general` → `stage` triggers the CI **build** phase.
- **`main`** — merging `stage` → `main` triggers the CI **deploy** phase.

### Deployment reality

**`niche/*` branches NEVER deploy to production.** There is no CI path from a niche
branch to `main`. Only `general → stage → main` deploys. Code committed only to a
`niche/*` branch is dead code — it runs locally, it shows in diffs, it never runs in
production.

`general → stage` builds and publishes `therrapp/<svc>-stage:<sha>` and records what it
published, per service, in `VERSIONS.txt`. `stage → main` reads that ledger, compares each
service's published tag against the tag actually running in the cluster, and rolls whatever
differs. It refuses to deploy — before touching the cluster — when a published image is
missing or predates the code being promoted, rather than deploying a stale version and
reporting green. Full detail: [`docs/DEPLOY_PIPELINE.md`](docs/DEPLOY_PIPELINE.md).

So merge `stage → main` only after stage's `[skip ci] Publish …` commit has landed. Merged
earlier, the deploy refuses as `stale-build` and you burn a full pipeline cycle.

> `VERSIONS.txt` has exactly one writer: the publish job, on `stage`. Never hand-edit it,
> and never resolve a merge conflict on it toward anything but the `stage` side — that file
> is what decides which image version production runs.

These paths **MUST** land on `general` to ever ship:

- `therr-services/**`, `therr-api-gateway/**` — backend
- `therr-public-library/**` — shared libraries
- `**/migrations/**`, `**/*.sql` — schema
- Root `package.json`, `package-lock.json`, `docker-compose*.yml`, `_bin/**`, `eslint-config/**`

These may stay on a `niche/*` branch:

- `TherrMobile/**` — mobile UI, navigation, brand components
- `therr-client-web/**`, `therr-client-web-dashboard/**` — brand-scoped web UI
- Brand assets, `brandConfig.ts`, Firebase/Google Services files
- Locale strings only that variant renders

**When a task touches both**, split it:
1. Switch to `general`, commit the shared/backend part there.
2. `git checkout niche/<TAG>-general && git merge general`
3. Commit the niche-only part separately.

Do it in that order. Mixed commits cannot be split cleanly after the fact.

Use `/split-branch-prs` to do this as two PRs (one based on `general`, one on
`niche/<TAG>-general`) — the supported path when raising PRs, including from the Claude
Code web app.

> **Step 2 is silent in both directions.** Merging `general` into a niche branch is a clean
> fast-forward that *un-brands the niche app* — no conflict, no failing check, it just builds
> as Therr. The reverse (brand identity riding along on `general`) once set the flagship
> app's `applicationId` to `com.therr.habits` and its `versionCode` from 445 to 21, which
> would have made it unreleasable on Play. Always run `/split-branch-prs verify-brand` after
> merging `general` down into a `niche/*` branch.

### Commit separation

Every commit must be landable on a single branch:

- Never mix backend and frontend in one commit.
- Never mix shared-library and app-specific code in one commit.
- Never mix two niche variants in one commit.

Before staging, run `git diff --cached --name-only` and confirm every path belongs on
the current branch.

`.husky/pre-commit` enforces this mechanically on `niche/*` branches (installed by
`npm install` via `"prepare": "husky"`). It also runs locale-parity and lints staged
files. `.husky/pre-push` runs tests for changed packages. Bypass with `--no-verify`
only for a genuinely legitimate exception.

Use `/branch-guard` to check the current branch against changed files.

### Switching niche apps locally

```bash
git checkout niche/HABITS-general         # or general, or niche/TEEM-general
./_bin/switch-brand.sh habits              # habits | therr | teem
cd TherrMobile && npm start                # terminal 1
cd TherrMobile && npm run android:habits   # terminal 2
```

`switch-brand.sh` rewrites `TherrMobile/main/config/brandConfig.ts`, kills Metro, and
clears its caches. The `android:<brand>` scripts are thin aliases — brand selection
comes from `brandConfig.ts`.

### Worktrees and finished branches

An async `SessionStart` hook runs `scripts/git-tidy` (fetch with prune, then remove). It deletes
local branches whose work is already on origin: merged into `general`, `stage`, `main` or a
`niche/*` branch, or squash-merged with a gone upstream. It also removes clean linked worktrees
on such branches once they have been idle 12h. Anything holding work that is not on origin stays,
as does a worktree with a gitignored file (`.env`, a keystore) that the main checkout has no copy of,
and the briefing lists worktrees idle a week that it kept so a person can decide. Name new
worktrees `../therr-app-<topic>`; there is no need to clean them up by hand.
`node scripts/git-tidy/index.js` is a dry run. `--remote` lists merged `origin/claude/*` branches,
and only `--remote --apply` deletes them on origin, so ask first.

### Project brief for the current branch

Read the brief matching your branch early in a session:

| Branch | Brief |
|---|---|
| `general`, `stage`, `main` | `docs/niche-sub-apps/PROJECT_BRIEF.md` |
| `niche/<TAG>-general` | `docs/niche-sub-apps/<TAG>_PROJECT_BRIEF.md` |

Teem is **shelved**; its brief is a stub. Friends With Habits is the active consumer bet
and is generally available on the Google Play production track.

## Commands

```bash
npm run install:all      # install across all packages (use --legacy-peer-deps)
npm run build:all:dev    # build all libraries and services
npm run build:changed    # rebuild only changed packages
npm run lint:changed     # lint changed packages
npm run test:changed     # test changed packages
npm run locales:check    # locale dictionary parity across all packages
npm run gateway-routes:check # does origin/main's gateway have every route the app calls? (before a mobile release)
npm run test:gateway-routes  # unit tests for that check
npm run test:lint-rules  # unit tests for the custom ESLint rules
npm run test:bin-scripts # unit tests for decision logic in _bin gate scripts
npm run test:harness     # unit tests for the Claude Code hooks and memory scripts
npm run test:google-ads  # unit tests for the Google Ads tooling (needs PyYAML)
npm run k8s:check-services # service registry vs k8s/prod manifests
npm run k8s:check-waves    # rollout wave plan vs k8s/prod manifests
```

Type-check and lint a specific package:

```bash
npx eslint <path> --fix
npm run pr:typecheck:<pkg>       # gateway|users|maps|messages|reactions|push|
                                 # websocket|js-utils|therr-react|web|dashboard
npm run pr:tsc-baseline:mobile   # mobile gates on "no NEW errors" vs TherrMobile/.tsc-baseline
```

Or just run `/quality-check`, which groups changed files by package and does both. It runs in a
forked context (as do `/doc-drift` and `/seo-audit`), so only its report lands in the session.

## Code Quality

CI enforces lint, type-checking, and tests on every branch (`.circleci/config.yml`). A separate
GitHub Actions job compiles the iOS app when its native inputs change
(`.github/workflows/ios-compile.yml`); nothing compiles Android before its release build.
Run `/quality-check` before finishing a change rather than relying on CI to tell you.

`test:changed`, `lint:changed` and the pre-push hook skip packages that already passed the
same check on identical content (`_bin/lib/check-cache.sh`), so re-running after a fix
replays from the failure rather than from the start. The failure itself is recorded in
`$(git rev-parse --git-common-dir)/therr-check-cache/last-failure.json`.
`THERR_CHECK_CACHE=0` forces a full run. CI never uses the cache.

Conventions worth knowing because they are **not** the common defaults:

- **4-space indentation** (`eslint-config/base.js`), not 2.
- `max-len` 160.
- `no-explicit-any` is off, but justify any `any` you add.
- TherrMobile extends `@react-native`, not airbnb-base.

## Monorepo Structure

```
therr-api-gateway/          # Public API entry (7770)
therr-services/             # Backend microservices (7771-7775, 7743)
therr-public-library/       # therr-react, therr-js-utilities, therr-styles
therr-client-web/           # Main web app (7070)
therr-client-web-dashboard/ # Admin dashboard (7071)
TherrMobile/                # React Native (isolated package.json)
eslint-config/              # Shared config + eslint-plugin-therr (custom rules)
```

No npm workspaces — build order is a hardcoded dependency chain in
`_bin/apply-to-all.sh`; incrementality is git-diff predicates in
`_bin/apply-to-changed.sh`. Shared libraries are consumed as compiled `lib/` output,
so **build them before type-checking or linting consumers**.

Most dependencies live in the root `package.json`. TherrMobile has its own.

## Key Dependencies

- **Node 24.12.0** (`.nvmrc`), npm 11+ (enforced by `_bin/prep.sh`)
- **TypeScript** 5.9.x
- **React** 18.2 (web) / 19.2 (mobile) — hooks and functional components, no class components
- **React Native** 0.86.3, new architecture enabled
- **Redux Toolkit** 2.5, React Router 6
- Backend: Express + raw SQL via Knex (not an ORM), separate read/write pools per service

Always use `--legacy-peer-deps` for npm installs in `TherrMobile` (not in Docker).

## Where to Put Shared Code

| Location | When |
|---|---|
| `therr-js-utilities/` | Isomorphic — needed by both frontend and backend |
| `therr-react/` | React-specific, shared between web and mobile |
| Service `utilities/` | Backend-only, single service |
| Local file | Single use — don't abstract prematurely |

Keep it local unless it is already duplicated in 2+ packages, or is clearly reusable and
stable. Avoid abstractions for hypothetical reuse.

**Data fetching defaults to Redux Toolkit**, not TanStack Query. TanStack is permitted
for narrow cases only (infinite scroll, polling, optimistic mutations in a single app) and
never in `therr-react`. Run `/tanstack-query-check` before introducing it — that skill
holds the full adoption rules. If unsure: use Redux.

## Brand Variations

Variants are defined by the `BrandVariations` enum in
`therr-js-utilities/src/constants/enums/Branding.ts` and selected by the
`x-brand-variation` HTTP header. Backend reads it via `getBrandContext(req.headers)`;
mobile reads `CURRENT_BRAND_VARIATION` from `../config/brandConfig`.

Full documentation: `docs/MULTI_BRAND_ARCHITECTURE.md`.

### Brand-scoped database tables

Core tables are `main.*`; niche features get their own schema (`habits.*`). Rows that
belong to exactly one brand live in **brand-scoped** tables, which must never be read
without a `brandVariation` predicate.

`eslint-plugin-therr` enforces this: `therr/no-direct-brand-scoped-table` makes any
direct string reference to a listed table a lint error outside its sanctioned store.
When adding a table to that set, three things land together — the entry in
`eslint-config/brand-scoped-tables.js`, a `*Store.ts` extending `BrandScopedStore`, and
a narrow `// eslint-disable-next-line therr/no-direct-brand-scoped-table` in that store.
`npm run test:lint-rules` fails if the first two get out of sync.

Migrations adding the column should default it to `'therr'` (NOT NULL) so legacy rows
stay visible, with a composite index leading on the most selective column. See
`20260425000002_main.notifications.brandVariation.js` and
`docs/NICHE_APP_DATABASE_GUIDELINES.md`. Use `/db-migration-scaffold` to generate
migrations in the right service and schema.

> Note: both Cloud Function repos (`therr-ai-automator`, `therr-messaging-automator`)
> query this database directly and are **not** covered by the lint rule. Check them
> before renaming or dropping any column they read — see § Sibling Repos below.

### Raw SQL and camelCase tables

`main.*` tables are camelCase; `habits.*` tables are snake_case. The knex builder quotes
either. Raw SQL does not, and Postgres folds unquoted identifiers to lowercase, so
`INSERT INTO main.leaderboardPeriodResults` targets a relation that does not exist — which
is exactly how it failed in production on 2026-09-19. `therr/no-unquoted-camelcase-table-in-raw-sql`
enforces that a name in table position of raw SQL is provably lowercase, quoted, or wrapped in
`quoteTableName()` from `therr-js-utilities/db`. When it reports, wrap — never disable. See
`docs/NICHE_APP_DATABASE_GUIDELINES.md` → "Identifier case in raw SQL".

## Sibling Repos

This monorepo is not the whole system. Four sibling repos in the `rili-live` org run in
production, and two of them **read and write this database directly**, bypassing the
gateway. No CI in any repo checks these couplings.

| Repo | Couples to this repo via |
|---|---|
| `therr-messaging-automator` | Direct Knex reads (users/maps/reactions) **and writes** (`habits.habit_phases` email watermarks) + `POST /v1/habits/pacts/digest/run-daily` on users-service over the VPC |
| `therr-ai-automator` | Direct Knex reads **and writes** — it authors `main.thoughts` / `main.thoughtReactions`, and reads its bots' declared homes from `main.userLocations` |
| `therr-infra-terraform` | Provisions Cloud SQL, the Cloud Functions, Cloud Scheduler, and the internal IP that `k8s/prod` pins |
| `therr-landing` | Public API only (`/v1/users-service/subscribers/signup`) — not coupled |

The four rules that actually bite:

1. **Migrations are expand/contract.** A rename here deploys green and breaks a Cloud
   Function hours later at its next scheduler firing, with no alert. Grep both automators'
   `src/store/` first.
2. **Brand-scoping doesn't cross repos.** `therr/no-direct-brand-scoped-table` can't see
   another repository, and the messaging automator reads `main.notifications` and
   `main.userAchievements`. Adding a table to `BRAND_SCOPED_TABLES` means mirroring it into
   that repo's `src/store/brandScoped.ts` too.
3. **`main.thoughts` rows can be dated in the future** (ai-automator drips a run's output out
   over ~30h). Any SQL doing arithmetic on `NOW() - "createdAt"` must assume a negative
   result — an unclamped `POWER()` on one caused an 8-day feed outage.
4. **The habits digest dedups through `main.notificationQueue`, not through scheduling.**
   It queues via `enqueueNotification` with period-stamped dedupe keys, and a UNIQUE
   (brandVariation, userId, dedupeKey) constraint drops a repeat — so a retry, an extra
   firing or a manual curl is safe. What is *not* safe is a producer whose `dedupeKey`
   varies per call (anything holding `Date.now()` or a random value), which silently turns
   dedup off. Sending is done by the users-service worker, gated on
   `NOTIFICATION_QUEUE_WORKER_ENABLED=true`; with the flag off the digest queues and
   nothing is delivered.

Full detail, including the table-by-table coupling surface and the internal-LB network path:
`docs/CROSS_REPO_INTEGRATION.md`.

## Migrations

Two invariants are enforced by `eslint-plugin-therr` on `src/store/migrations/**`, both
because the failure they prevent has already happened here:

- **`no-async-table-builder-callback`** — an `async` callback passed to a Knex table builder
  silently drops every `table.*` call after the first `await` from the emitted DDL.
- **`require-idempotent-migration`** — every migration must be safe to run twice. Knex writes
  the `knex_migrations` row only after the function resolves, so a run killed partway leaves
  the schema half-changed with no ledger row, and the next deploy re-runs the file from the
  top and fails on the half it already applied.

In practice that means: `dropTableIfExists` over `dropTable`, `CREATE INDEX IF NOT EXISTS`
over `CREATE INDEX`, raw `ADD COLUMN IF NOT EXISTS` / `DROP COLUMN IF EXISTS` over an
`alterTable` builder callback, and a `hasTable` probe around `createTable`. Not
`createTableIfNotExists` — Knex itself warns against it and the rule flags it.

**Indexes on existing tables are always built `CONCURRENTLY`** — enforced by
`therr/require-concurrent-index` from `MIGRATION_CONCURRENT_INDEX_CUTOFF`
(`eslint-config/migration-concurrent-index-cutoff.js`, same one-way ratchet). Migrations
run against live production tables at deploy time. A plain `CREATE INDEX` blocks every write to
the table for the whole build, and a plain `DROP INDEX` blocks reads too. Write
`CREATE INDEX CONCURRENTLY IF NOT EXISTS` / `DROP INDEX CONCURRENTLY IF EXISTS`, and also:

- set `exports.config = { transaction: false }`, or the deploy fails with pg error 25001;
- drop an INVALID index before creating one, because a failed concurrent build leaves an
  INVALID index that `IF NOT EXISTS` would skip on the retry.

Indexes declared inside a new table's `createTable` callback are exempt. Template:
`/db-migration-scaffold` → `add_index`.

Only migrations dated at or after `MIGRATION_IDEMPOTENCY_CUTOFF`
(`eslint-config/migration-idempotency-cutoff.js`) are in scope; the already-deployed back
catalogue is exempt. That cutoff is a one-way ratchet — `npm run test:lint-rules` fails if it
is moved forward, or if any migration in scope stops passing.

Full substitution table: `docs/NICHE_APP_DATABASE_GUIDELINES.md` → "Idempotency (enforced by
lint)". Use `/db-migration-scaffold` to generate migrations in the right service and schema.

## Localization

Every user-facing string must exist in **all** locales for its package —
`en-us`, `es`, `fr-ca`. Never add a key to one dictionary without adding it to the others.

`npm run locales:check` enforces this (also in CI and pre-commit). Use `/i18n-sync` to
find and scaffold gaps.

One non-obvious rule: frontend code that pattern-matches against *translated* text must
include variants for all three locales, or it silently fails for non-English users. See
`getHighlightValues()` in `TherrMobile/main/routes/Notifications/Notification.tsx`.

## Backlog

The backlog has **two halves, and they are one list**:

- `docs/WORK_IN_PROGRESS.md` — the curated half: code TODOs tiered by business value,
  plus the **§ Manual Operational Follow-ups** checklist of post-deploy steps humans
  must do.
- **GitHub issues** (`rili-live/therr-app`) — the inbox half: work deferred out of a
  session, and anything a collaborator needs to see.

They are joined by a `(#number)` suffix on the backlog heading, with the issue's
`## Backlog` line naming that section back. Both directions — an unlinked pair gets
planned twice.

At the start of a non-trivial session, surface the 1–3 Manual Operational Follow-ups the
session briefing ranks as most relevant to the current work. Don't recite the whole list,
and don't re-scan the 3,000-line file for them.

**Deferring work you find mid-session:** when you hit something real that is out of scope
for what you are building, don't widen the task and don't leave it in the transcript —
`/github-issues defer <one line>` files it in one command, inferring the branch from the
paths and the context from the session. It does not need a `WORK_IN_PROGRESS.md` entry;
`/work-plan` reads open issues directly.

`/work-plan` proposes the next batch from **both** halves, de-dupes them, and closes or
comments on the issues its batch touched. When you fix a TODO, delete its bullet in the
same commit — and close its issue if the heading carries one.

## Session Memory

The `SessionStart` hook (`.claude/hooks/session-briefing.js`) injects a **Session
briefing** before the first turn: branch and its project brief, `context/USER.md`,
`context/MEMORY.md`, today's (or yesterday's) daily log, the most relevant open Manual
Operational Follow-ups, and the working-tree state. Don't re-read those files at session
start. Only if no briefing is in context (the hook failed), read `context/USER.md`,
`context/MEMORY.md`, and today's `context/memory/{YYYY-MM-DD}.md` by hand. They are capped
at 1,375 and 2,500 characters, and mid-session writes only take effect next session.

Log session activity silently to today's daily log (goal, deliverables, decisions, open
threads). Never announce that you logged something. Don't commit the log on its own either: when a
session ends, `scripts/memory-sync` commits `context/` memory on the current branch and pushes it if
nothing else is unpushed (`npm run memory:sync` does it now). The repo is public, so never log a
credential, a person's email address or a phone number. `/memory-write` handles "remember
this" / "forget about" requests and enforces the cap.

Each session also leaves a structured digest (`context/transcripts/digests/`, local only:
failures and their fixes, refusals, corrections). `/memory-distill` turns digests and daily
logs into promotions (MEMORY.md, a CLAUDE.md gotcha, a skill's known failures, a lint rule),
each approved by the user. When the briefing says it's due, offer it after the main task.
After root-causing a CI failure, log it as `- CI-failure: <job> | <error> | <cause> | <fix>`
so repeats get counted.

For anything older than that — "what did we decide about X", "why is Y written this way",
"have we hit this before" — use `/memory-recall` rather than reading through
`context/memory/`. It searches the vector index in a forked context and returns only the
findings. Never run `memsearch search` directly in the main context. Full protocol:
`docs/MEMORY_SYSTEM_SETUP.md`.

## Other Documentation

Read when relevant — see [`docs/README.md`](docs/README.md) for the full index.

- `docs/ARCHITECTURE.md` — system design, service boundaries
- `docs/CROSS_REPO_INTEGRATION.md` — the four sibling repos and what couples them to this one
- `docs/MULTI_BRAND_ARCHITECTURE.md` — brand variation system
- `docs/NICHE_APP_DATABASE_GUIDELINES.md` — schema isolation, migration patterns
- `docs/NICHE_APP_SETUP_STEPS.md` — creating a new brand variation
- `docs/FEATURES.md` — **update when adding or removing a feature**
- `docs/GROWTH_STRATEGY.md` — B2B funnel, the active growth strategy
- `docs/AUTOMATION_ROADMAP.md` — cross-repo automation priorities
- `docs/OFFLINE_FIRST_PLAN.md` — offline-first architecture and roadmap
- `docs/SECRETS_AND_LOCAL_BOOTSTRAP.md` — local dev setup
- `docs/PROD_DEBUG_CLAUDE.md` — production debugging runbook
- `docs/MEMORY_SYSTEM_SETUP.md` — the `context/` memory system and session protocol
