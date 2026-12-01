# Friends with Habits — Play listing update (2026-11-29, #3269)

This replaces the 2026-09-24 copy (`HABITS_PLAY_LISTING_UPDATE_2026-09-24.md`), which was never
pasted and is now wrong in two places: it tells visitors they must verify a phone number, and
that a first habit needs an invite. Neither is true.

**Step 0: look at the live listing first** (Play Console → `com.therr.habits` → Grow users →
Store presence → Main store listing, in EN, ES and FR). Note which copy is live, May or September,
on the WIP line, so the before/after read knows its baseline.

## What changed, and why

| Old claim | True today | Source |
|---|---|---|
| "You'll verify your phone number when you sign up." | Phone is not an onboarding step for HABITS. Sign-up is Google or email on Android. A phone number is optional. | `TherrMobile/main/routes/CreateProfile/index.tsx` `getStageOrder` (HABITS: `details`, `picture`, `contacts`); `LoginForm`/`RegisterForm` SSO buttons |
| "Invite three friends and you can also track habits on your own." (as a gate before you can start) | The first habit runs solo for 7 days with no invite, and keeps running once one invite is sent. | `docs/FEATURES.md` → First-habit solo grace (#3010) |
| "Founding member offer … It's not a subscription and there's nothing to cancel." | Renamed **Founder Pass** (Plus for life). A monthly plan exists, so the listing no longer makes promises about subscriptions in general. | #3270 |
| Referral reward not mentioned | 3 invited friends who each check in on 3 days → Plus for life, free. | `HABITS_REFERRAL_REWARD_*`, #3281 |

## Copy to paste

The copy is version-controlled in Fastlane on `niche/HABITS-general`:

- `TherrMobile/fastlane/metadata/android/en-US/{title,short_description,full_description}.txt`
- `…/es-419/…` (Spanish, Latin America): **paste only after the fluent-speaker sign-off** (#3280)
- `…/fr-CA/…`: same condition

Lengths checked against Play's limits: titles ≤ 30, short descriptions ≤ 80 (en 75, es 68,
fr 68), full descriptions ≤ 4000 (en 3400, es 3791, fr 3989).

## Data safety form (same sitting)

A listing that disagrees with its Data safety form is a policy problem in its own right.

- [ ] **Phone number** — **Collected, Optional.** It is not asked for at sign-up on the HABITS
  build. A user can add one so that friends who have their number can find them. Purposes:
  Account management, App functionality.
- [ ] **Contacts** — **Collected, Optional, processed ephemerally: Yes.** The optional onboarding
  sync sends contacts' numbers and emails to `/users/connections/find-people`, which matches them
  against existing accounts and keeps only the resulting "might know" links (`findPeopleYouMayKnow`).
  A contact the user *chooses to invite* is stored as an invite. If you read that as more than
  ephemeral processing, answer **processed ephemerally: No** instead. Purpose: App functionality.
- [ ] Re-read the remaining answers against `HABITS_PLAY_LISTING_UPDATE_2026-09-24.md` § Data safety.

## Screenshots

- [ ] **Recapture #7** (the paywall). It reads "Free For Life" above "$19.99". Recapture it from
  a build carrying the #3270 strings: title "Friends with Habits Plus", "Pay once. Plus for life."
- [ ] **Recapture #1** (`scripts/google-ads/assets/habits/portrait-1200x1500-partner.png`). It
  says "we'll lock it in once your friend joins", which predates solo-first. Show a habit that is
  already running, with the invite as the next step.

## After publishing

Record the publish date on the `docs/WORK_IN_PROGRESS.md` line for #3269. The 28-day before/after
read uses the 2026-09-24 measurement: listing conversion and `app_remove`/`first_open` (baseline
35%).
