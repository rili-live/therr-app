# Habit Lifecycle Messaging

**Status:** Implemented, deploys dark behind `HABIT_PHASE_ENGINE_ENABLED`
**Applies to:** Friends with Habits (`BrandVariations.HABITS`)
**Related:** [`NOTIFICATION_QUEUE_DESIGN.md`](NOTIFICATION_QUEUE_DESIGN.md),
[`PUSH_NOTIFICATIONS_ENGAGEMENT_ROADMAP.md`](PUSH_NOTIFICATIONS_ENGAGEMENT_ROADMAP.md),
[`CROSS_REPO_INTEGRATION.md`](CROSS_REPO_INTEGRATION.md)

---

## The problem

The daily digest nudges at one fixed intensity forever. If you have a live
streak and haven't checked in, you get a push — on day 3 and on day 300 alike.
That is wrong in both directions at once:

- **Over-sending to people who have succeeded.** Someone 200 days into a habit
  does not need a nightly reminder. Sending one spends opt-in they will need
  later, and opt-in does not come back.
- **Under-serving people who lapse.** Nothing noticed that a once-solid habit
  had stopped, so the app had no moment at which it could offer a restart.

## What the research actually says

> **"21 days to form a habit" is not a finding.** It traces to Maxwell Maltz's
> 1960 *Psycho-Cybernetics*, a plastic surgeon observing that patients took
> about 21 days to stop seeing their old face in the mirror. It was never a
> habit-formation study, and it has been repeated ever since as though it were.

The original measurement is **Lally et al. (2010)** — 96 people, one self-chosen
daily behaviour, 12 weeks, automaticity modelled per individual:

| Finding | Value |
|---|---|
| Median time to 95% of automaticity asymptote | **66 days** |
| Observed range | **18 – 254 days** |
| Median by behaviour type | 65 eating / 59 drinking / **91 exercise** |
| Effect of missing a single day | **Not material** to formation |

It is no longer the largest measurement. **Singh, Murphy, Maher & Smith (2024)**,
*Healthcare* 12(23):2488, is a systematic review and meta-analysis over **20
studies and 2,601 participants**:

| Finding | Value |
|---|---|
| Median time to habit formation | **59 – 66 days** |
| Mean durations | **106 – 154 days** |
| Observed range across individuals | **4 – 335 days** |
| Determinants that significantly predicted habit strength | frequency, time of day, habit type, **individual choice**, affective judgements, behavioural regulation, preparatory habits |
| Direction | **morning** practice and **self-selected** habits showed greater strength |

**This confirms the gates below rather than changing them.** Singh's 59–66 median
brackets the 66 the `established → maintaining` gate already uses, and the 4–335
range is wider still than Lally's 18–254 — so the argument for testing the user's
own behaviour instead of the calendar got stronger, not weaker. Do not move a
gate value on the strength of this section; the gates encode a floor and an
observed-consistency test, and both survive the update intact.

Three consequences drive this design. First, 21 days is early-to-middling, not
the finish line — declaring victory there withdraws support at roughly the point
the median person is least secure. Second, the range is so wide that *any* fixed
calendar threshold is wrong for most users, which is why the gates below test the
user's own behaviour rather than the date. Third, the means (106–154 days) run far
longer than the medians, so the distribution has a long tail: a user still
struggling at four months is inside the evidence, not outside it, and copy must
never imply otherwise.

### Why the app renews on a cycle

Two findings govern the pact-renewal loop specifically, and neither is about how
long a habit takes:

- **The fresh-start effect** — Dai, Milkman & Riis (2014), *Management Science*
  60(10):2563–2582. Aspirational behaviour spikes right after a temporal
  landmark (a new week, month, year, birthday, semester). The mechanism is
  mental accounting: a landmark opens a new period and files past imperfections
  under the previous one. **The end of a pact cycle is a landmark**, which is why
  the "your pact ended" push exists and why it is sent at the sweep rather than
  three days earlier. It is also the practical reason renewal is offered as a new
  cycle rather than as "keep going" — the boundary is the mechanism.
- **Implementation intentions** — Gollwitzer & Sheeran (2006): if-then plans
  naming the when, where and how of goal striving showed **d = 0.65** across 94
  independent tests (>8,000 participants). Treat that as the upper end: the 2024
  extension (Sheeran, Listrom & Gollwitzer, 642 tests) puts the real range at
  **d = 0.27 – 0.66** depending on plan format and motivation. The consequence
  here is that a renewal carries the previous cycle's `durationDays` forward, so
  the offer states a specific window rather than an open-ended intention.

One caution worth recording, because it is easy to find and wrong: the widely
repeated claims that an accountability partner "doubles" or "triples" habit
success trace to blog posts, not to primary research. The defensible citation for
social support and adherence is DiMatteo (2004), and it measures adherence to
medical treatment, not habit pacts. **Do not put a multiplier in user-facing
copy.**

Supporting literature:

- **Extended-contact / booster interventions.** Support that is *tapered* rather
  than withdrawn keeps behaviour-change gains measurably longer, with
  between-group differences still significant at 12 months. Relapse concentrates
  in the **3–6 month** window after a change — which is what the 30/60/90-day
  maintenance check-ins are aimed at.
- **Notification fatigue.** ~46% of users opt out after 2–5 pushes in a week;
  frequency without personalisation is the most-cited reason people disable
  notifications permanently. Cutting per-habit send rate for users who no longer
  need it is a retention *gain*, not a sacrifice.
- **Streaks and loss aversion.** Loss framing is genuinely powerful for an
  **active** streak (Duolingo's streak-freeze cut churn ~21% for at-risk users).
- **The abstinence violation effect.** Once a streak is already broken, that
  same framing backfires: guilt and shame turn a lapse into a full relapse,
  while self-blame after a first lapse does *not* predict recovery. This is why
  the comeback copy cites the user's best-ever streak — a past success — and
  never their current failure.

## The model

Four phases per `(userId, habitGoalId)`, stored in `habits.habit_phases`:

| Phase | Nudge cadence | Meaning |
|---|---|---|
| `forming` | daily | Default, and where a rebuilding habit returns |
| `established` | **every 3rd day** | Adaptive gate passed — nudging tapers |
| `maintaining` | **never** | Automaticity proxy passed — only check-ins remain |
| `lapsed` | never | Was established, has dropped off; comeback offers only |

### The adaptive gates

Each gate pairs a **floor** (the earliest the literature ever observed the
outcome) with an **observed consistency** test over a trailing window. Neither
alone is sufficient.

```
forming → established     habitAge ≥ 21 days  AND  trailing-14 completion ≥ 90%
established → maintaining habitAge ≥ 66 days  AND  trailing-28 completion ≥ 85%
* → lapsed                was established     AND  trailing-14 completion < 50%
lapsed → forming          trailing-14 completion ≥ 50%
```

- **21 survives, demoted from "the rule" to "the floor."** It is the round number
  closest to the fastest automaticity Lally observed (18 days). A habit may not
  be called established before it; reaching it does not make one.
- **66 is Lally's median**, with a longer and slightly more forgiving window —
  by then we are confirming a plateau, not detecting a trend, and the study
  found occasional missed days harmless.
- **The gap between 90% and 50% is hysteresis.** A habit hovering near one
  threshold cannot oscillate between "congratulations" and "want to restart?"
  week over week.
- **Habit age is dated from the first *completed check-in*,** never from pact
  join or goal creation — otherwise someone could reach the 21-day floor without
  21 days of habit behind them.

### Maintenance check-ins

Fire at **30 / 60 / 90 days after `establishedAt`** — the day nudging tapered,
not the day the habit began. The question these ask is "did it hold after we
backed off?", so they must count from the day we backed off.

A backlog collapses to the **highest** due stage: a 95-day gap in the sweep
produces one 90-day check-in, not a burst of three.

### Comeback offers

At most **one per 30 days** per habit. A lapsed user is by definition not
engaging, and repeat low-relevance messaging to someone who has stopped
listening is the fastest route to a permanent opt-out.

---

## Where each message lives, and why

This is the split between the two repos. The rule is the one already stated in
`notificationQueueWorker.ts`: **the automator is a clock; the sending stays
behind the service.**

| Message | Channel | Lives in | Why |
|---|---|---|---|
| `streakAtRisk`, `partnerMissedDay`, `pactExpiring` | push | users-service digest | Needs `habits.*` data and per-brand push copy |
| `pactEnded` | push | users-service digest (expiry sweep) | Fires the run the pact is swept to `expired` — the one moment `isPactRenewable` is true, so the only moment the renew action can succeed |
| `habitEstablished`, `habitAutomaticity` | push | users-service digest | The celebration *is* the cadence change; they must be decided together |
| `habitMaintenanceCheckIn` | push | users-service digest | Same |
| `habitComeback` | push | users-service digest | Same |
| Milestone / maintenance **email** | email | **therr-messaging-automator** | SES templates, Handlebars layout and unsubscribe-token handling all already live there |

Push decisions live in users-service because the lifecycle engine needs
`habits.streaks`, `habits.habit_checkins` and `habits.habit_phases`, plus the
push copy, all three locales, the per-brand Firebase app and the Android channel
routing. A Cloud Function that sent these directly would have to duplicate that
whole surface in a repo with no CI checking the coupling.

Email lives in the automator because that is where the SES sending path,
the Handlebars base template and the `UNSUBSCRIBE_URL` token logic already are.
Recreating those in users-service to serve four new emails would duplicate the
unsubscribe semantics — the one part of email that is legally load-bearing.

The two channels are **not** duplicates of each other. The push is a timely tap
on the shoulder; the email is the long-form version with the user's actual
numbers in it. They are separately deduplicated (see below).

---

## Gate invariance

The properties below are enforced mechanically, not by convention. Each has a
test; where the failure is silent in production, that is called out.

### 1. The engine is off by default

`HABIT_PHASE_ENGINE_ENABLED` must be exactly `'true'`. With it off the digest
behaves precisely as it did before this feature existed, and every lifecycle
counter reports 0 — which is also how a reader tells "engine off" from "engine
on, nobody crossed a gate".

This deploys dark for the mirror-image reason the queue worker does: the worker's
flag guards against sending too *much*, this one guards against sending too
*little*. Turning it on removes reminders from users who currently get them.

### 2. Failures fall toward over-reminding, never toward silence

A lifecycle read that fails yields an empty context and the digest falls back to
its previous un-tapered behaviour. An `established` row with no anchor date
still nudges. An unknown phase value is read as `forming`.

The asymmetry is deliberate: a bug that over-reminds gets reported, a bug that
goes quiet just looks like a user losing interest.

### 3. Persistence follows delivery, not intent

A `habitMaintenanceCheckIn` that fails to enqueue **must not** advance
`maintenanceStage`, and a failed comeback must not stamp `lastComebackAt`.
Advancing on failure silently consumes the user's one 30-day check-in without
sending it, and nothing downstream ever notices.

`duplicate` counts as delivered (the row is already queued); only a hard failure
leaves the stage open for the next run. This is why the digest's lifecycle path
uses `queuePushOutcome` rather than the boolean `queuePush`.

### 4. One habit, one lifecycle

A user pursuing one goal through two pacts has **one** habit. Lifecycle dedupe
keys are stamped with `habitGoalId`, never `pactId`, and a per-run guard stops
the second pact re-processing the same pair. Without the guard the queue's
constraint would still stop the duplicate *push*, but `lastComebackAt` and the
maintenance stage would be written twice.

### 5. A run never contradicts itself

- No nudge on the run that celebrates the taper — the milestone copy announces
  that reminders are easing off, so pairing it with one reads as a broken promise.
- No nudge on the run that offers a comeback.
- Never "still going?" and "want to restart?" in the same run.

### 6. Dedupe keys are period-stamped

Per `NOTIFICATION_QUEUE_DESIGN.md`, a key containing `Date.now()` silently
disables dedup. The lifecycle keys are:

```
habit-established:<habitGoalId>:<YYYY-MM-DD>
habit-automaticity:<habitGoalId>:<YYYY-MM-DD>
habit-maintenance:<habitGoalId>:<establishedAt>:<stage>
habit-comeback:<habitGoalId>:<YYYY-MM-DD>
```

The maintenance key carries `establishedAt` so a habit that lapses and
re-establishes receives the 30/60/90 sequence again against its **new**
establishment, instead of colliding with the old cycle's keys.

**`pactEnded` is the one deliberate exception, and it carries no date:**

```
pact-ended:<pactId>
```

The invariant this section protects is *a key must not vary per call* — a
period stamp is how a **recurring** notification satisfies it, not the rule
itself. A pact expires exactly once, so stamping the date would let a second
sweep of the same pact (a re-run, a manual digest firing, a clock that crosses
midnight mid-run) announce the same ending twice. Omitting the date makes the
row permanently unique per pact, which is the correct dedup for a
non-recurring event. Read `NOTIFICATION_QUEUE_DESIGN.md`'s rule as "no clock,
no randomness, and no finer granularity than the event's own period."

### 7. Volume is measurable

`nudgesTapered` is the counter that matters. It is the only direct evidence the
engine is *reducing* send volume rather than adding new message types on top of
the existing ones. If `nudgesTapered` is not growing after rollout, the feature
is not doing its job regardless of what the milestone counters say.

---

## Retention at the drop-off points (2026-10)

The phase engine above tapers support for people who are *succeeding*. It never addressed the
people the data says we were losing, and it could not: `lapsed` is only reachable from
`established` (21+ days at 90%), which almost nobody reaches. The retention messages cover the
other end. Code: `utilities/retentionLadder.ts` (pure rules) and
`handlers/helpers/retentionMessaging.ts` (reads and sends), both called from the digest.

### The evidence

Production, 30 days to 2026-10-29, internal accounts (superusers, bots, `test.local`) excluded —
the same cohort as `npm run report:retention`. Queued pushes sent, by how long the recipient had
gone without a check-in:

| Days since last check-in | Sent | Opened |
|---|---|---|
| 0–1 | 62 | 0 |
| 2 | 54 | 0 |
| 3–6 | 166 | 0 |
| 7–13 | 226 | 0 |
| 14+ | 285 | 1 |
| never checked in | 109 | 0 |

Opens are too sparse to draw a line with (1 in 902; tap reporting needs a current build), so the
case rests on volume and on returns. **677 of the 902 pushes — three in four — went to people
already three or more days gone.** And people do come back from a gap, rarely: of every gap
between two check-in days by a real user, 40 closed within 2 days and 14 after 3+ days (7 at 3–6,
6 at 7–13, 1 at 14+); 35 users never returned. The ladder's rungs sit in the window those 14
returns came from.

The two cliffs either side of the first check-in: 111 of 125 real accounts older than 35 days
never completed one; of those who did, 35 checked in on day 0 and 7 on days 1–2. Partners help
and still don't hold: the 20 users whose partner joined averaged 3.6 check-in days, 6 were still
checking in after week 1 and none after week 4.

### What the digest does

| Moment | Change | Channel | Once-ever ledger key (`habits.onboarding_messages`) |
|---|---|---|---|
| Has a habit, never checked in, habit < N days old | the day's nudge is rewritten as "Day 1 of <habit>" with the one-tap Check In | push, else email | `onboarding:first-checkin` |
| First-ever check-in was yesterday | the day's nudge is rewritten as "Day 2 of <habit>" — "<partner> is in it with you" when paired; on day two or not at all | push, else email | `retention:day-two` |
| N+ days into a lapse (default 3; see *Lapse days* below) | daily reminder, streak-at-risk, last-chance and partner-missed-day all stop — to the lapsed user, and *about* them to their partner | — | — |
| …at day 3, 7 and 14 | one comeback per rung, naming the habit (and partner), promising the comeback bonus; never-checked-in users get a "fresh start" instead | push, else email | `retention:comeback:<lastCheckinDate>:d<rung>` |
| Past the last rung + 7 days | silence | — | — |

- **Tunables** (users-service env): `HABIT_LAPSE_BACKOFF_DAYS` (3), `HABIT_COMEBACK_LADDER_DAYS`
  (`3,7,14`; rungs below N are dropped), kill switches `HABIT_LAPSE_BACKOFF_ENABLED` and
  `HABIT_RETENTION_MESSAGES_ENABLED` (both default on — the first is a volume *cut*).
- **Lapse days count from the first scheduled day missed**, not from the last check-in
  (`getDaysIntoLapse`). A day only counts once one of the user's active habits *required* it
  (`computeRequiredDates` in `habitCadence.ts`: every day of a daily habit, a scheduled weekday,
  a quota day with no slack left; paused days never). For a daily habit this is the same number
  as calendar days. Before it, a Mon/Wed/Fri user read as lapsed every Monday (Friday → Monday is
  three days) and got the day-3 comeback in place of their ordinary reminder, and a once-a-week
  habit read as lapsed between every two sessions it did on time. A sparser cadence only ever
  starts a lapse later, so the comeback bonus (paid on a calendar gap of N+) is still owed to
  everyone the copy promises it to. A failed cadence read falls back to calendar days.
- **One rung per run, the highest due.** Each rung stays sendable until the next one (the last
  for 7 days), so a missed run delays a message instead of dropping it, and a user first found
  at day 9 gets the day-7 message rather than a burst.
- **A new lapse restarts the ladder.** The key carries the lapse's anchor (last check-in date),
  so someone who comes back and lapses again a month later gets day 3/7/14 again.
- **No contradiction with the engine.** A user the engine sends `habitComeback` this run gets no
  ladder rung that run (`comebackYieldedToLifecycle`).
- **Abstinence violation.** No retention copy cites the streak that was lost; a test pins it.

### Why these are `dailyHabitReminder` variants, not new types

The pushes are `dailyHabitReminder` rows with `payload.messageVariant` (`first-checkin`, `day-two`,
`comeback`, `comeback-no-bonus`, `fresh-start`). push-notifications-service picks the copy from it
(`api/retentionCopy.ts`). That type is already data-only with the one-press Check In button, is
already routed by every installed Android build, and already passes the worker's send-time
freshness gate — so a comeback queued for 08:00 is dropped if the user checks in at 07:30. A new
type would be inert until a new Android build shipped and would lose all three.

### The comeback bonus

`habits.daily_bonuses.tier = 'comeback'`: the first check-in whose local day is N+ days after the
previous upheld day rolls epic-or-better odds (75% epic 20–30 XP, 25% jackpot 50; mean ≈31). It
uses the same N as the back-off, so the comeback copy's promise is true by construction, and the
copy falls back to `comeback-no-bonus` when `HABIT_DAILY_BONUS_ENABLED=false`. A lapse can't be
farmed: four consistent days earn more than one comeback.

### Pact renewal at day 30

0 of 14 expired pacts were renewed while the only renew offer arrived after the cycle had
closed. `pactExpiring` (final 3 days) now carries the Renew button and the user's live streak
("You're on a 12-day streak. Renew for another 30 days and keep it going."), and the renew
handler accepts an active pact inside `PACT_EARLY_RENEWAL_DAYS` (early renewal closes the current
cycle and starts a full new one now). `pactEnded` cites the streak too. And the second partner's
Renew tap now *accepts* their seat in the first partner's renewal — before, it returned the
renewal unchanged and left them `pending`, so a pact both partners renewed could wait forever.

### Measuring it

```sql
-- Retention pushes: sent / opened / acted, by variant (and rung)
SELECT q."payload"->>'messageVariant' AS variant,
       q."payload"->>'comebackRung' AS rung,
       q."status", COUNT(*) AS rows, COUNT(q."openedAt") AS opened,
       COUNT(*) FILTER (WHERE q."openAction" = 'habit-checkin') AS "checkedInFromTray"
FROM main."notificationQueue" q
WHERE q."brandVariation" = 'habits' AND q."payload" ? 'messageVariant'
GROUP BY 1, 2, 3 ORDER BY 1, 2, 3;

-- Every retention message, push or email, and whether a check-in followed within 48h
SELECT split_part(o."messageKey", ':', 1) || ':' || split_part(o."messageKey", ':', 2) AS message,
       o."channel", COUNT(*) AS sent,
       COUNT(*) FILTER (WHERE EXISTS (
           SELECT 1 FROM habits.habit_checkins c
           WHERE c."userId" = o."userId" AND c."status" = 'completed'
             AND c."completedAt" BETWEEN o."sentAt" AND o."sentAt" + interval '48 hours')) AS "checkedInWithin48h"
FROM habits.onboarding_messages o
WHERE o."messageKey" LIKE 'retention:%' OR o."messageKey" = 'onboarding:first-checkin'
GROUP BY 1, 2 ORDER BY 1, 2;

-- Comeback bonuses paid
SELECT COUNT(*), AVG("bonusXp") FROM habits.daily_bonuses WHERE "tier" = 'comeback';
```

Digest response: `retention.{nudgesBackedOff, partnerMissedBackedOff, ladderExhausted,
firstCheckin, dayTwo, comeback}`. GA4: `push_open` carries `message_variant` (mobile build from
`niche/HABITS-general`), and `habits_daily_bonus_reveal` already carries `tier` (`comeback`).

---

## Rollout

1. Deploy. Migration creates `habits.habit_phases`; the flag is off, nothing
   changes.
2. Turn on `HABIT_PHASE_ENGINE_ENABLED` in users-service. The engine begins
   evaluating and persisting phases, and the taper takes effect.
   - **Expect a backfill wave on the first run.** Every existing long-running
     habit is evaluated against the gates for the first time, so day one
     produces a burst of `habitEstablished` / `habitAutomaticity` messages.
     The queue worker's per-user daily cap (5) bounds the blast radius; it does
     not eliminate it. Consider enabling outside peak hours.
3. Watch `nudgesTapered` and `phasesEvaluated` in the digest response, and
   `status='skipped'` rows on `main.notificationQueue` (daily-cap suppressions).
4. Enable the automator's `habits-milestone-emails` scheduler job only after the
   push side looks right — email has no rate-limiting layer of its own.

To roll back, set the flag to `false`. Phase rows are left in place and are
harmless; re-enabling resumes from the recorded state rather than re-celebrating
everyone, because the milestone keys are stamped with the date the transition
was recorded.
