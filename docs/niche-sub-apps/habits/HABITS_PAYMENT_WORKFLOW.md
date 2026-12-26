# HABITS — Payment Workflow

**Status:** Founder Pass live; Plus product, base plans and trial offer created in Play Console 2026-12-08; license-tester run pending
**Owner:** Solo founder
**Last Updated:** 2026-12-08

## Pricing decision (2026-11-29, #3275)

Approved by the founder on 2026-11-29. Replaces the earlier $6.99/month plan, which was never
purchasable: `habits_premium_monthly` had never been created in Play Console, so "no interest in
subscribers" said nothing about price.

| Plan | Price | Notes |
|---|---|---|
| **Plus annual** (default) | **$24.99/yr** ("about $2 a month") | Base plan `annual`, with a **7-day free trial** offer tagged `trial` |
| **Plus monthly** | **$3.99/mo** | Base plan `monthly` |
| **Founder Pass** (the lifetime SKU, renamed) | **$19.99 once** | Sold **until 2027-01-31** (`HABITS_FOUNDER_PASS_END_DATE`), not to "the first 5,000". After that, retire it or reprice to ~2.5× annual |
| Mexico (starting points) | MX$49/mo, MX$299/yr, Founder ~MX$199 | Set explicitly in Play Console |
| Canada | Set explicitly in Play Console (not auto-converted) | |

Both Plus plans are base plans on **one** product, `habits_premium_monthly` (legacy id; Play ids are
permanent). The server verifies any base plan on it and records `basePlanId` / `offerId` / price.

**Plus perks on day one:** unlimited habits and starts, and **Streak Shield** — up to 5 streak
freezes (free: 3), one freeze refilled weekly, and one streak repair within 48 h of a break
(`POST /habits/streaks/:id/repair`). Founder Pass holders get every Plus perk.

**Market anchors:** Habitify, Commit and Habitica sit around $4.99/mo and $30–48/yr; annual plans
are most subscription revenue in Health & Fitness, and longer trials convert better.

**The trial may only ship with revocation in place** (#3274): a lapsed or refunded subscriber
loses `HABITS_PREMIUM` through the daily reconcile pass and Play RTDN
(`handlers/helpers/subscriptionReconcile.ts`, `handlers/habitsBilling.ts`).

> **What changed.** This document previously described a Stripe web-checkout
> flow — mobile opens `habits.therr.com` in the system browser, user pays,
> deeplink back. That plan was replaced before implementation. The reasoning is
> in § Why Play Billing. The free-tier gate also changed: it caps **active
> habits**, not pacts created.

---

## The offer

| | |
|---|---|
| Product | "Free for life" — one payment, premium forever |
| Price | $19.99 once (local prices set in Play Console) |
| Availability | Until **2027-01-31** (`HABITS_FOUNDER_PASS_END_DATE`); `HABITS_LIFETIME_FOUNDER_LIMIT` still caps founder numbers at 5,000 |
| Rail | Google Play Billing, one-time non-consumable |
| Play product id | `habits_lifetime_founder` (`HABITS_LIFETIME_PRODUCT_ID`) |
| Free tier | 3 active habits (`HABITS_FREE_HABIT_LIMIT`), and at most 5 new habits started per rolling 30 days (`HABITS_FREE_HABIT_STARTS_PER_WINDOW` / `HABITS_FREE_HABIT_START_WINDOW_DAYS`) |

Accounts that buy it get `AccessLevels.HABITS_LIFETIME`, which lifts the habit
cap and every future `PREMIUM_*` gate.

---

## Why Play Billing, not Stripe web checkout

The earlier plan sold the subscription on the web to avoid Google's 15% cut. It
was legally defensible, but it carried two costs that the founder offer cannot
absorb:

1. **Policy risk on the release we are trying to promote.** Selling in-app
   digital content outside Play Billing is the kind of thing that gets a
   production submission rejected, and Friends with Habits is *already* carrying
   one User Data policy rejection (`docs/WORK_IN_PROGRESS.md`). Stacking a
   second, avoidable policy question on the same submission is a bad trade for
   15% of a $20 sale.
2. **It requires hiding the offer.** The external-purchase pattern only works if
   the app does not advertise, link to, or imply that an external purchase
   exists — the URL is supposed to be fetched at runtime so the literal string
   is not in the binary. That is a workable arrangement for a renewal link. It
   is a terrible one for a headline, limited-availability founder offer whose
   entire job is to be seen.

The 15% is real. It is the cheaper of the two costs.

---

## Architecture

```
Mobile                     users-service                    Google Play
──────                     ─────────────                    ───────────
requestPurchase()  ────────────────────────────────────────▶  charges the user
   │                                                              │
   │◀───────────────────── purchaseToken ─────────────────────────┘
   │
   └── POST /habits/lifetime/verify ──▶ 1. purchases.products.get ──▶ verify
                                        2. record + allocate founder slot
                                        3. grant HABITS_LIFETIME
                                        4. purchases.products:acknowledge ──▶
                                    ◀── { purchase, accessLevels }
```

Nothing the client says about a purchase is trusted. It sends a token; the
server asks Play what that token actually is.

### Endpoints

| Route | Purpose |
|---|---|
| `GET /users-service/habits/lifetime` | Seats remaining, sold-out flag, this account's purchase and entitlement, and whether the server has Play credentials at all |
| `POST /users-service/habits/lifetime/verify` | Verify a completed purchase, record it, grant the entitlement, acknowledge with Play |

### Code

| Concern | File |
|---|---|
| Play Developer API client | `therr-services/users-service/src/api/googlePlay.ts` |
| Handler | `therr-services/users-service/src/handlers/habitsLifetime.ts` |
| Purchase ledger + founder slots | `therr-services/users-service/src/store/LifetimePurchasesStore.ts` |
| Table | `20260815000002_habits.lifetime_purchases.js` |
| Entitlement check (single source of truth) | `therr-js-utilities/src/constants/habitsEntitlements.ts` → `hasHabitsPremiumEntitlement` |
| Client service | `therr-react/src/services/HabitsLifetimeService.ts` |

### Ordering, and why it is not interchangeable

1. **Verify with Play** — never trust the client's claim.
2. **Record the purchase** — allocates the founder slot inside a transaction
   holding `pg_advisory_xact_lock`, so two simultaneous buyers cannot claim the
   same number. A `UNIQUE (purchaseToken)` index makes a replayed token fail
   loudly rather than granting twice.
3. **Grant `HABITS_LIFETIME`** — merged into `accessLevels`, never assigned
   over it. The user record is read with `accessLevels` explicitly selected; a
   partial select makes the merge see `undefined` and wipe `EMAIL_VERIFIED`,
   which locks the buyer out of login. See `WORK_IN_PROGRESS.md` § 1.5.
4. **Acknowledge with Play** — last. Play auto-refunds anything unacknowledged
   after three days, so a failure here is worth alerting on, but it leaves an
   entitled user and a retryable acknowledgement. Acknowledging first would risk
   the reverse: a consumed purchase we never honoured.

### Selling past 5,000

A purchase that completes after the last slot is **still honoured**, with a null
founder number and a warn span. They paid; refusing to record a completed Play
transaction would leave them charged and unentitled. The client hides the CTA
once `remaining <= 0`, so this is the narrow render-to-purchase race, not a
routine path.

Refunds do **not** return a slot. The offer is a fixed number of seats, and
reclaiming them would let a refund-repurchase loop churn the counter.

---

## The free-tier gate

`assertHabitCapacity` (`handlers/helpers/habitCapacity.ts`) is the only place
the rule lives. It is enforced at four entry points:

- `POST /habits/pacts` — create a pact
- `POST /habits/pacts/bulk-invite`
- `PUT /habits/pacts/:id/accept` — and therefore the claim path
- `POST /habits/user-habits` and `PUT /habits/user-habits/:id/restore`

All return **HTTP 402** with `{ error: 'habit-limit-reached', limit,
activeHabitCount, upgradeRequired: true }`.

**Why habits and not pacts.** The old cap counted pacts the user created, which
punished exactly the behaviour the app exists to encourage — a user with one
habit and four accountability partners was at the limit, while a user with five
solo habits and no friends was not.

**A pact on a habit already tracked is free (2026-12-25).** It takes no slot and is
not a start, so a free account at the cap can still invite a friend to one of its
habits. Every pact path asks `checkHabitCapacityForGoal`, which looks for an active
tracking row on that goal first. Until then those paths counted slots only and refused.
Joining a stranger's pact usually means their copy of the habit, which still needs a slot.

**A stranger's pact on a habit you already do still needs a slot (decided 2026-12-26, #3738).**
"The same habit" is matched by template or name, but each person has their own goal row, so
joining would leave a free account tracking the habit twice, one over the limit. At the limit,
`POST /habits/pacts/buddies` answers 402 when somebody is waiting on that habit and queues the
request when nobody is. Asking to join an open pact follows the same rule. The app doesn't offer
a buddy on a habit already tracked.

**Renewing brings an archived habit back (2026-12-25, #3739).** `PUT /habits/pacts/:id/renew`
costs nothing on a habit still tracked. On an archived one it takes a slot, so it answers the
same 402 when none is free. A partner whose Renew tap accepts a cycle somebody else already
renewed gets the guest seat below, as with any other accept.

**Accepting an invite gets one guest seat (2026-12, #3314).** The invitee is the
growth loop, not the revenue, so a friend's invitation no longer meets the
paywall at the cap: accepting may go one habit over the active cap
(`HABITS_FREE_HABIT_LIMIT` + 1) and skips the start window. It is one seat, not
an exemption — an uncapped accept path would make the limit meaningless for
anyone with friends — so a second accept at limit + 1 gets the usual 402, and
the accepted habit still counts toward later starts. The escape hatch is free —
archiving a habit keeps all its check-ins, streaks and journal entries — and the
client offers it inline next to the upgrade.

**It fails open.** A database error lets the request through. The cap is a
commercial limit with no integrity stake; the worst case is one extra free
habit.

---

## Configuration

| Env var | Default | Notes |
|---|---|---|
| `GOOGLE_PLAY_PACKAGE_NAME` | — | `com.therr.habits` |
| `GOOGLE_PLAY_SERVICE_ACCOUNT_JSON` | — | Raw JSON or base64. Needs Play Console access with "View financial data, orders, and cancellation survey responses" |
| `HABITS_LIFETIME_PRODUCT_ID` | `habits_lifetime_founder` | |
| `HABITS_LIFETIME_FOUNDER_LIMIT` | `5000` | |
| `HABITS_FREE_HABIT_LIMIT` | `5` | |

With no credentials configured the endpoints return 503 and the client hides the
CTA (`isStoreConfigured: false`) rather than showing a button that cannot work.

---

## Still to do

- **Play Console setup.** Done: the founder product, the service account and the Plus
  subscription (2026-12-08). Still open: explicit MXN/CAD prices, the $19.99 Founder Pass
  reprice, and the license-tester run (§ Manual Operational Follow-ups).
- **Data Safety form.** The new answers (Purchase history collected; payment card details
  handled by Google) are written in `HABITS_PLAY_LISTING.md` on `niche/HABITS-general`.
  They still need pasting into Play Console.
- **Refund / revocation: live (#3274).** The daily digest re-reads expiring
  subscriptions and `voidedpurchases.list` and removes only `HABITS_PREMIUM` /
  `HABITS_LIFETIME`; `POST /habits/billing/rtdn` does the same within seconds. Confirming the
  Play Console RTDN topic with a test notification is still a manual follow-up.
- **Manage subscription.** The paywall's subscribed card and Settings deep-link to
  Play's subscription center (`play.google.com/store/account/subscriptions?sku=…&package=…`),
  which is where Play expects a subscriber to cancel or change plan. The app never cancels a
  subscription itself.
- **iOS.** The `platform` column and the client's `platform` field are in place;
  StoreKit verification is not.

---

## Testing

- **Unit:** `tests/unit/handlers-habits-lifetime.test.ts` (verification,
  replay, sold-out, access-level merge), `tests/unit/habitCapacity.test.ts`
  (exemptions, fail-open).
- **On device:** requires a license tester and a build on a Play track.
  On a one-time product, `purchaseType: 0` marks a test purchase (`1` is promo; see
  `api/googlePlay.ts`). A test subscription carries `testPurchase` instead. Test renewals are
  fast: the trial lasts about 3 minutes, monthly renews about every 5, annual about every 30.
- **Use a non-admin account.** `SUPER_ADMIN` counts as entitled, so an admin account sees
  the subscribed card and never reaches a buy button.
- **Gate:** create habits up to `HABITS_FREE_HABIT_LIMIT`; the next request
  returns 402. Archive one and it succeeds.
- **Replay:** submit the same `purchaseToken` from a second account — expect
  409 `purchase-already-claimed`.

---

## References

- `docs/niche-sub-apps/HABITS_PROJECT_BRIEF.md` § Phase 4
- `therr-js-utilities/src/constants/enums/AccessLevels.ts` — `HABITS_LIFETIME`
- `therr-js-utilities/src/constants/enums/FeatureFlags.ts` — the limits
- Play Billing one-time products:
  https://developer.android.com/google/play/billing/integrate
