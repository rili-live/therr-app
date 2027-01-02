# Friends with Habits: a year of notifications that don't repeat

**Status:** accepted 2027-01-02, nothing built. **Tracking:** #3976. **Lands on:** `general`, except the identity phrase
screen (`niche/HABITS-general`).
**Read first:** [HABIT_LIFECYCLE_MESSAGING.md](../../HABIT_LIFECYCLE_MESSAGING.md) (who gets nudged and
when it tapers) and [NOTIFICATION_QUEUE_DESIGN.md](../../NOTIFICATION_QUEUE_DESIGN.md) (how a push is sent).
This plan changes what those pushes say and what they celebrate, not how they are delivered.

## 1. Summary

The daily reminder says the same thing every day for at least three weeks, and only the number changes.
This plan replaces it with five series: rotating reminders, streak checkpoints, an identity journey,
recognition for people who help others, and a small seasonal calendar.

1. **Replace, don't add.** Nobody gets more pushes than they get now.
2. **A click review every 28 days is required.** Each new series stays off until the review before it is
   recorded in § 7. The first is **2027-01-25**.
3. **"The repetition causes churn" is a hypothesis.** Half of users keep today's copy until the numbers
   settle it.

## 2. What happens today

### The repetition

A user with one habit gets one of two morning pushes:

- "Keep your streak going / Your 12-day running streak is ready for today. One check-in before the day ends extends it."
- "Time to check in / Log running today…"

The taper to every third day needs 21 days of streak, so the early weeks get the most repetition. The
checkpoint push is just as generic ("Milestone hit! 30 days strong on running — keep the momentum
going."), and it goes out at check-in, while the person already has the app open.

### Production, 28 days to 2026-12-31

From Honeycomb. These counts **include internal and test accounts**, so they show direction only. The
review in § 6 is the first number to trust.

| Signal | Count | What it suggests |
|---|---|---|
| Pushes sent | 968 | About 35 a day |
| Check-in nudges (morning and evening) | 248 (26%) | The repetitive part |
| Achievement and rank-milestone pushes | 215 (22%) | Nearly as large, equally generic, and their opens are never stored |
| Streak-milestone pushes | 17 | The best moment in the app is rare and plain |
| Taps recorded | 92, on roughly 630 tracked sends | At most about 15%. In October the database held 1 open in 902, so tracking now works at least partly |
| Skipped because reminders are switched off | 29, about 1 a day | Roughly one person. Annoyed users probably go quiet or uninstall instead of using the switch |

### What this plan cannot fix

An earlier retention read found that 111 of 125 accounts older than 35 days had never completed a
check-in. Better reminders protect people who already check in. They will not fix activation, which
should keep its place ahead of this work.

## 3. Rules for every message

1. **One app-initiated push each morning.** Priority: checkpoint, seasonal, weekly recap, champion,
   rotating reminder. The winner takes the reminder's slot.
2. **Never cost someone their streak.** The evening last-chance push still goes out. If the user has no
   evening push that day, the reminder wins and the other message waits a day. A dated seasonal message
   that cannot wait is dropped.
3. **Never mention a lost streak.** Research on broken streaks finds that highlighting one reduces the
   behaviour (§ 9). The comeback ladder stays as it is.
4. **Every sentence is true for the person reading it.** A freeze may have covered a day, so never say
   "no missed days". Weekly habits count check-ins, not days. A restarted habit is not new.
5. **No health claims, no percentages without a source, no guilt**, per the
   [glossary](./HABITS_BRAND_GLOSSARY.md). All copy ships in `en-us`, `es` and `fr-ca`.
6. **Existing switches win.** Reminder, streak and marketing settings, quiet hours and the cap of 5 a
   day all still apply.

## 4. The five series

### A. Rotating reminders

Same send time, same Check In button, different reason to act. All copy below is a draft.

| Family | Example | Only when |
|---|---|---|
| Plain | "Ready for {habit}? One tap and today counts." | Always |
| Progress | "You've checked in on {habit} 18 of the last 21 days." | At least 60% of the last 21 days |
| Partner | "{partner} already checked in today. Your turn." | A partner checked in today and is not muted |
| Identity | "What would someone who {habit phrase} do today?" | Series C stage 2 or later |
| Tiny step | "Short on time? The smallest version of {habit} still counts." | Not for break-type habits |
| Reflect | "Think back to why you started {habit}. Still true?" | At least 7 check-ins |

- No line repeats within 14 days, and no family repeats two days running. With 3 to 4 lines per family,
  that is about 20 lines per locale.
- The choice is deterministic (user, habit, local date), so a retry sends the same line.
- **Build:** extend the `messageVariant` pattern in `retentionCopy.ts`. The producer picks the variant and
  the push service renders it. That needs no new push type or app release, and unknown variants already
  fall back to today's copy. `streakAtRisk` must accept variants too.
- **Later test, one quiet day a week:** no morning push for a streak of 14 or more days with a freeze in
  hand. The evening push still protects them.

### B. Streak checkpoints

| Streak | Draft copy | Reward |
|---|---|---|
| 3 | "Three days of {habit}. You said you would, and you did." | XP (today's) |
| 7 | "You reached a 7-day streak on {habit}. Starting is the hard part, and you've started." | XP + freeze (today's) |
| 14 | "14 days of {habit}. You keep coming back, and that's the skill." | XP + freeze (today's) |
| 21 | "21 days of {habit}. This is becoming something you do, not something you try." | Praise |
| **30** | **"You reached a 30-day streak on {habit}. That shows real commitment to change."** | XP + freeze (today's) |
| 45 | "45 days of {habit}. You're keeping a promise to yourself." | Praise |
| 60 | "60 days of {habit}. This is part of your life now." | XP + freeze (today's) |
| 90 | "90 days of {habit}. You didn't find the time. You made it." | XP + freeze (today's) |
| 120 | "120 days of {habit}. People around you have probably noticed." | Praise |
| 180 | "Half a year of {habit}. Look how far you've come." | XP + freeze (today's) |
| 270 | "270 days of {habit}. You've changed what normal looks like." | Praise |
| 365 | "A full year of {habit}. This is who you are now." | XP + freeze (today's) |

- **Variants needed:** weekly habits ("30 check-ins in a row"), break-type habits ("30 days without
  {habit}"), pacts ("You and {partner}…") and repeats ("Another 7-day streak on {habit}. You know how to
  do this.").
- **Timing:** the next morning, in place of the reminder. The in-app reward stays instant. A next-morning
  push brings the person back, and it goes through the queue, so its taps are counted.
- **Build:** the digest reads yesterday's `milestone_reached` rows in `streak_history` and queues
  `streak-checkpoint:<habitGoalId>:<n>:<date>`. It skips if the live streak is now below the milestone.
- **Trap:** keep 21, 45, 120 and 270 out of `STREAK_MILESTONES`. That list also pays XP and freezes and
  drives the "next milestone" display. They need their own list and their own detection.
- Larger rewards wait for the existing issues: #3497 (show the next reward), #3498 (cosmetics) and #3499
  (pact bonus).

### C. The identity journey

This tracks **lifetime check-ins, not the streak**, so a missed day never takes it away.

| Stage | Lifetime check-ins | Message when reached |
|---|---|---|
| 1. Starting | 1 | "First one done. Every version of you that {habit phrase} started here." |
| 2. Showing up | 7 | "That's 7 check-ins on {habit}. You're someone who shows up." |
| 3. Becoming | 21 | "21 check-ins. You're becoming someone who {habit phrase}." |
| 4. Being | 66 | "66 check-ins. You're someone who {habit phrase}. You have the record to prove it." |

- Each is sent once per habit. If a stage lands on the same day as a checkpoint, send the checkpoint and
  let its copy carry the identity line.
- The thresholds are our choice. Do not present 21 or 66 to users as the point where a habit forms.
- **Copy points at the person's own record.** "Someone who runs", backed by their check-ins, is safer than
  relying on a noun such as "runner". That effect has failed to replicate (§ 9).
- `{habit phrase}` needs a grammatical form in three languages. Start with a reviewed list for the template
  habits, and use lines without the phrase for custom ones.
- **Later (Phase 3):** ask at check-in 7, "Who are you becoming?", with suggestions and free text. Store it
  in a new nullable `habits.user_habits` column and use the person's own words. This needs a mobile screen
  and a rule that partners never see it unless it is shared.

### D. Champions of change

I read "purveyors of change" as two groups: people changing themselves (series B and C) and people who
help someone else change. This series is for the second group.

| Trigger | Draft copy |
|---|---|
| Your partner reaches 7, 30, 90, 180 or 365 days | Owned by #3969, which sends it in place of the everyday partner push |
| You cheered, and they checked in within 24 hours | "{partner} checked in after your cheer. Nice work." |
| Someone you invited reaches 7 days | "{friend} is 7 days in. You started that." |
| You help partners complete 1, 5 or 25 pacts | Name the existing Wing Person achievement and the number helped |
| Members of a pact you host keep going | Owned by #3865 (an achievement class for hosts) |

- At most one a week per person, across the kinds this plan owns.
- Say "after your cheer", never "because of it". We cannot show cause.
- Never reveal a partner's miss. Respect mutes, blocks and ended pacts.
- **Reward:** use the ladders that already exist (`accountability_2`, `socialEnergizer`,
  `communityLeader`), then a streak freeze to keep or gift, then a badge or cosmetic. Avoid XP until the
  open question on XP for invites is settled (`WORK_IN_PROGRESS.md` § 2.6.5).
- **Same phase:** rewrite the achievement push. "You Earned a Reward!" should name what was earned.

### E. 2027 calendar

Once per person per year, using the `seasonal:<name>:<year>` ledger from the New Year push. Dates avoid
seasons because users live in both hemispheres. Only people with recent check-ins qualify, apart from
the New Year push.

| Date | Theme | Draft copy |
|---|---|---|
| Jan 31 | One month in | "January: you showed up {n} times. That's how a year changes." |
| Feb 14 | Thank your partner | "Who keeps you going? Send {partner} a cheer today." |
| Apr 1 | New quarter | "New quarter. Keep {habit}, adjust it, or add one thing?" |
| Jul 1 | Half-year look back | "Halfway through 2027. You've shown up {n} times so far." |
| Sep 22 | 100 days left | "100 days left in 2027. What do you want to be true by the end?" |
| Nov 13 | World Kindness Day | "You've cheered friends on {n} times this year. It matters." |
| Dec 28 | Year in review | "Your 2027: {n} check-ins, best streak {m}. See your year." |
| Dec 31 | New Year pact | Already live |

Personal anniversaries come on top: one year since a person's first check-in, within the same one-push rule.
If a number would be small or unflattering (for example, under 3 check-ins in January), send nothing.

### What one person's first 90 days look like

Daily habit, one partner, no missed days:

| Day | Morning push |
|---|---|
| 1–2 | Today's first-days copy, with the stage 1 line added to it |
| 3 | Rotating reminder: plain, partner or tiny step |
| 4 | Checkpoint: 3 days |
| 5–7 | The same three families |
| 8 | Checkpoint: 7 days, carrying "you're someone who shows up" |
| 9–21 | Reflect and identity lines join; progress joins around day 14 |
| 15, 22, 31, 46, 61, 91 | Checkpoints for 14, 21, 30, 45, 60 and 90 days |
| 67 | Identity: stage 4 |
| Other days from 22 | Rotating reminder every third day, then none from about day 66 (today's taper) |
| Once a week at most | Weekly recap or a champion moment, in place of a reminder |

## 5. Phases

Sizes: S is one small PR, M is a few.

| Phase | Issues | Size | Opens when |
|---|---|---|---|
| **0. Measure** | #3977 keep sent rows for 400 days. #3978 review section in the retention report. #3979 achievement, rank and freeze pushes through the queue. #3980 holdout arm and the review gate. Plus a check on a phone that each push type records its tap | M | Now |
| **1. Vary** | #3981 rotating reminders. #3982 streak checkpoints, which also moves that push into the queue. #3983 seasonal calendar | M | Build now, switch on once the baseline is recorded (2027-01-25) |
| **2. Recognise** | #3984 identity stages. #3985 champions. #3986 achievement copy. #3987 quiet morning test | M | A review with a Phase 1 verdict, or an explicit "not enough data, continue" |
| **3. Personalise** | #3988 identity phrase. Rewards stay in #3497 to #3499 | M | A Phase 2 review, plus those issues' own gates |

Related work from the profile plan (#3964): #3967 adds a "Becoming" section to the profile, so it should use the
same words as series C.

- Seasonal pushes can start as soon as the baseline is recorded. Both arms get them, so they do not
  disturb the test. January 31 is only six days after the baseline, so skip it if it isn't ready.
- **Why 400 days:** the queue worker deletes sent rows after 30 days (`COMPLETED_RETENTION_MS`), so a late
  review loses its data for good. Side effect to check: a deleted row also frees its dedupe key, so
  `challenge-joined` would no longer re-send after someone leaves and rejoins.
- **Holdout:** 50/50 by a hash of the user ID with its own salt. The learned-reminder-time test (#3155) has
  its own split. Do not switch both on in the same 28 days.
- Run `/push-notification-guard` on every phase.

## 6. The required review

**No series is switched on, widened or kept past its review without a row in § 7.**

**Dates**, every fourth Monday: 2027-01-25, 02-22, 03-22, 04-19, 05-17, 06-14, 07-12, 08-09, 09-06, 10-04,
11-01, 11-29, 12-27.

**How it is enforced**

1. Each date is a checkbox in `WORK_IN_PROGRESS.md` § Manual Operational Follow-ups, which `/work-plan`
   checks for dated work.
2. Each series has a config entry with `enabled` and `reviewedOn`. A unit test fails if a series is enabled
   without a review date that also appears in § 7.
3. `scripts/retention-report` gains a section with this query, and prints a warning when the last review is
   more than 28 days old.

**Run it**

```bash
npm run db:query -- --file docs/niche-sub-apps/habits/queries/notification_review.sql
```

It works on today's schema and counts **real users only**: it leaves out superusers, bots and test
accounts. It was tested on a small local fixture, not yet on production. Pushes sent outside the queue
(achievement, rank and freeze until #3979, milestone until #3982) are missing. So is the split by holdout
arm, until #3980.

**What to read, in order**

| Question | Measure |
|---|---|
| Did it help the habit? | `acted_pct`: a check-in within 12 hours of the push. **This is the main measure.** |
| Did they click? | `tap_pct` by type and variant |
| How many people is that? | `people`. One keen user can carry a whole row |
| Did it annoy anyone? | Reminder and streak switches turned off, and push tokens lost within 7 days of a send, by arm |
| Did they stay? | Weekly engaged users and week-4 retention, by arm (`retention-report`) |

Some people would have checked in anyway, so only compare `acted_pct` between the two arms, never against
zero. The settings table does not record when a switch changed, so write the count of switched-off users
into § 7 each time:

```sql
SELECT COUNT(*) FILTER (WHERE "settingsPushHabitReminders" IS FALSE) AS reminders_off,
       COUNT(*) FILTER (WHERE "settingsPushStreakAlerts" IS FALSE) AS streaks_off, COUNT(*) AS users
FROM main.users
WHERE "brandVariations" @> '[{"brand": "habits"}]'::jsonb
  AND NOT (COALESCE("isSuperUser", false) OR COALESCE("isBot", false)
           OR COALESCE("accessLevels" ? 'user.admin.super', false) OR COALESCE(email, '') ILIKE '%test.local')
```

**How to decide**

- **Minimum for a verdict:** 150 sends and 30 people in each arm. Below that, write "not enough data". Do
  not pick winners.
- **Expect slow answers.** At today's volume, spotting a jump from 13% to 26% takes about 5 weeks, and 13%
  to 20% takes about 14. Judge families, not single lines.
- **Keep** a family that is level or better on check-ins. **Rewrite** the weakest one each review.
  **Retire** one that is the weakest twice running.
- **Stop at once** if the new-copy arm has at least 5 opt-outs or lost tokens and at least twice the
  control arm's.
- If new copy gets more taps but no more check-ins, it is only more clickable. Do not widen it.
- **If variety makes no difference by the 2027-06-14 review, stop at Phase 2** and put the effort into
  activation.

## 7. Review log

| Date | Window | Sends / people | Tap % | Acted %, new vs control | Switched off (reminders / streaks) | Decision |
|---|---|---|---|---|---|---|
| 2027-01-25 | Dec 27 – Jan 24 | | | baseline, no arms | | |

## 8. Decisions (all accepted 2027-01-02)

| Decision | Why |
|---|---|
| Half of users keep today's copy until there is a verdict | Without it, the review cannot say whether variety helped |
| Sent notification rows are kept for 400 days instead of 30 | A late review loses its data otherwise |
| The checkpoint push moves from check-in time to the next morning | The person already has the app open at check-in |
| Helpers are rewarded with freezes and badges, not XP | § 2.6.5 of `WORK_IN_PROGRESS.md` is still open |
| This test runs before the learned-reminder-time test (#3155) | Two tests at once would blur each other |

## 9. Evidence

Read from abstracts and search summaries; the full papers were not opened. Check them before quoting any
of this in public.

- **Repetition wears reminders out.** Duolingo's research models a novelty effect: a recently used template
  works less well, then recovers. [Yancey & Settles, KDD 2020](https://research.duolingo.com/papers/yancey.kdd20.pdf).
  Their dataset held 200 million reminders, so copy the 14-day rest and not the algorithm.
- **Highlighting a broken streak backfires.** [Silverman & Barasch, 2023](https://www.insead.edu/faculty-research/publications/journal-articles/or-track-how-broken-streaks-affect-consumer).
- **Habits and identity are linked**, more so when tied to a person's values. The evidence is correlational.
  [Verplanken & Sui, 2019](https://pmc.ncbi.nlm.nih.gov/articles/PMC6635880).
- **Noun wording ("be a voter") is disputed.** [Replications found no effect](https://pmc.ncbi.nlm.nih.gov/articles/PMC5087036).
- **Prompts can help, modestly.** Activity suggestions in the HeartSteps trial raised steps by about 14%
  (p = .06). [Klasnja et al., 2019](https://pubmed.ncbi.nlm.nih.gov/30192907/).
