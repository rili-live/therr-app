# Claude Code Instructions - Users Service

> ⚠️ **Shared code — only edit from the `general` branch. Niche branches cannot deploy.**
> Changes under `therr-services/` committed to a `niche/*` branch will never reach production. See root `CLAUDE.md` → "Deployment reality".

## Service Overview

- **Port**: 7771
- **Database**: `therr_dev_users`
- **Purpose**: Accounts, profiles, connections, notifications, achievements, payments, campaigns

## Key Domains

- **Auth**: Registration, login, OAuth (Google, Apple, Facebook), password reset
- **Users**: Profiles, settings, user search
- **Connections**: Friend requests, user relationships
- **Groups**: User group management
- **Notifications**: In-app notification storage and retrieval
- **Achievements**: Gamification and user rewards
- **Payments**: Stripe integration, subscriptions
- **Campaigns**: Marketing campaign management
- **Social Sync**: Social media integrations
- **Habits** (HABITS app): Habit goals, pacts, check-ins, streaks. A habit's **cadence** (daily, N per week,
  or fixed weekdays) is defined in exactly one place — `utilities/habitCadence.ts`. Anything deciding whether
  a day counts against a user must go through it rather than reading `frequencyType` directly; four separate
  implementations disagreed before it existed

## Directory Structure

```
src/
├── handlers/       # Business logic (auth, users, campaigns, payments, etc.)
├── routes/         # Express routers
├── store/          # Data access (*Store.ts files)
├── api/            # External service integrations
│   ├── email/      # AWS SES email templates
│   ├── facebook/   # Facebook API integration
│   ├── stripe.ts   # Stripe payments
│   └── twilio.ts   # SMS
└── utilities/      # Helper functions
```

## Key Patterns

### Store Pattern
All database access goes through `*Store.ts` classes in `src/store/`:
- `UsersStore`, `UserConnectionsStore`, `UserGroupsStore`, etc.
- Use raw SQL with Knex query builder
- Separate read/write pools (see `connection.ts`)

### Email Templates
Email sending is in `src/api/email/`:
- Template files for different email types
- Uses AWS SES via `@aws-sdk/client-sesv2`
- Brand-aware (different templates per app variant)
- `sendEmail` never rejects. A refusal by SES resolves with the error, and a skipped send (blacklisted, invalid or
  unclaimed address) resolves with `{}`. Only a result with a `MessageId` was sent, so check for it before recording a
  send or telling the user to look for an e-mail. A test that stubs a rejection covers a case production never hits

### External Integrations
- Stripe for payments (`src/api/stripe.ts`)
- Twilio for SMS (`src/api/twilio.ts`)
- OAuth providers (`src/api/oauth2.ts`)

### Acting for another user
To call a service on behalf of someone other than the caller (e.g. crediting an achievement), build the headers with
`headersForOtherUser` (`handlers/helpers/awardHabitAchievements.ts`). In `{ 'x-userid': other, ...headers }` the spread
wins, so the caller gets the credit.

### Background workers
`index.ts` starts in-process timers (`startNotificationQueueWorker`, `startHourlyMorningPass`,
`startTestAccountCleanupWorker`). A tick must never reject: an unhandled rejection reaches the `uncaughtException`
handler, which exits the process, and every pod ticks at the same minute, so one DB blip takes them all down. Take
database connections *inside* the `try`, and have the scheduler `.catch(() => undefined)` the tick as a backstop.

### Transactions
Never call `db.write.connect()` yourself. Use `withTransaction` from `therr-js-utilities/db`, or `withPooledClient` when
you need one connection without a transaction (a session advisory lock). A checked-out client has no `error` listener,
so if its connection drops the process exits, whatever the `try/catch` does (#3930). Both helpers listen, and destroy a
broken connection instead of pooling it. To end a transaction early without an error, `return rollback(result)`.

## Database Tables

### main schema
Key tables: `users`, `userConnections`, `userGroups`, `notifications`, `userAchievements`, `subscribers`, `campaigns`,
`userLeaderboardScores`, `leaderboardPeriodResults`, `userLeaderboardLeagues` (brand-scoped — read only through their `*Store.ts`)

### habits schema (HABITS app)
- `habit_goals` - Habit templates and user-created goals
- `pacts` - Accountability partnerships
- `pact_members` - Membership with per-user stats
- `pact_join_requests` - Requests to join an *open* pact (`pacts.isOpen`). Deliberately not `pact_members` rows,
  so an unanswered stranger counts in no membership query; approval turns one into an ordinary active member
  (the creator's, or the digest's handoff when the creator has gone quiet — `handlers/helpers/openPactHandoff.ts`, the only
  writer of the `expired` status). `pacts."creatorUserId"` also changes when the host hands the pact over, leaves or deletes
  their account (`store/handOverSharedHabitsSql.ts`). `awaiting_capacity`: approved while the
  requester had no free habit slot, held as a pending invite until they accept it (a full slot, no guest seat — see
  `acceptPact`) or the digest expires it
- `pact_buddy_requests` - "Pair me with someone on this habit". One `searching` row per habit match key (partial unique
  index), which is the whole concurrency story: the insert is the claim on the slot, and the next person on the habit is
  seated in the waiter's pending pact. Rules: `utilities/pactBuddies.ts`; handler `handlers/pactBuddies.ts`
- `habit_checkins` - Daily completion records
- `challenges` / `challenge_members` - Join-by-link challenges: a public scoreboard over members' own check-ins on
  one habit goal. Not pacts — no partner pushes. Ranking rules live in `utilities/challengeStandings.ts`
- `referral_rewards` - At most one row per user: the founder unlock granted for bringing active friends. The UNIQUE
  userId is what makes concurrent evaluations grant once; see `handlers/helpers/referralReward.ts`
- `streaks` - Streak state per user/habit (also the freeze pool the daily streak borrows from)
- `streak_history` - Event log for analytics
- `user_daily_streaks` - App-level daily streak, one row per user across all habits
- `daily_streak_days` - Per-(user, local day) ledger behind it; see `utilities/dailyStreak.ts` for the rules.
  Four statuses: `upheld`, `frozen`, `missed`, and `rest` — a day no tracked habit *required*, which neither
  breaks the streak nor spends a freeze. Which days those are comes from `utilities/habitCadence.ts`
- `habit_pauses` - One row per pause of a tracked habit. Days in [pausedOn, resumedOn) are excused for that
  habit — no miss, no freeze, not required for the daily streak. Kept as history, not a column on `user_habits`,
  because the daily streak re-walks finalized days. Rules: `utilities/habitPause.ts`
- `daily_bonuses` - Ledger of the XP paid once per local day: the random bonus and the fixed daily-streak XP
  (`streak-day`) at the first check-in, and the buddy quest. `perfect-week` rows pay no XP: they claim a week
  so it counts once towards "Five Perfect Weeks". UNIQUE
  (userId, source, sourceKey) is the only thing stopping a retry or second device paying twice; see
  `utilities/dailyBonus.ts` for the odds
- `checkin_xp_awards` - Ledger of the leaderboard XP a completed check-in pays (base, open-pact, weekly-quota,
  proof). UNIQUE (userId, habitGoalId, kind, periodKey) is claimed before paying, and the row outlives the check-in, so
  check-in → undo → check-in pays once (#3482, #3514). Pay check-in XP through `claimAndAwardCheckinXp`, not
  `awardLeaderboardPoints` directly. Proof XP rises over several saves, so it uses `claimUpTo`, which pays only
  the rise; `habit_checkins.proofXpAwarded` is no longer written

## Related Services

- Makes HTTP calls to: reactions-service (for user metrics)
- Called by: api-gateway (all endpoints), other services for user data

## Code Quality

Before completing code changes, run linting and fix all errors:

```bash
npx eslint src/**/*.ts --fix   # Auto-fix issues
npx eslint src/**/*.ts         # Verify no errors remain
```

See root `CLAUDE.md` for full code quality requirements.

Test fixtures must build dates relative to now (or pin the clock). A literal near-future date such as
an `endDate` goes stale and fails CI the day it passes — handlers that refuse ended pacts/challenges
answer 400 instead of the status the test expects.

Integration tests without Docker (e.g. a cloud session): `apt-get install postgresql-16-postgis-3` (the migrations need
PostGIS), start a throwaway cluster on a spare port, point the `DB_*` variables at it, run `npm run migrations:run`, then
`npm run test:integration`.
