# Friends with Habits retention report

A read-only, aggregate-only report on the users-service database that answers the questions the
2026-10-28 retention review was built on, so they can be re-read weekly instead of re-derived by hand.

```bash
npm run report:retention -- --env-file <path-to-.env>            # read replica (DB_*_MAIN_READ)
npm run report:retention -- --env-file scripts/import-spaces/.env --allow-write-credentials
npm run report:retention -- --json                                # machine-readable
npm run report:retention -- --include-internal                    # reconcile with an unfiltered figure
```

| Section | Question |
|---|---|
| 1. Activation | How many accounts; how many older than 35 days never completed a check-in |
| 2. Check-in curve | Users checking in by days since *their own* first check-in, with an `eligible` denominator |
| 3. Paired vs unpaired | Do users whose partner joined keep checking in past week 1 and week 4 |
| 4. Pact outcomes | Pacts by status; renewals per expired pact |
| 5. Invite → join | Median minutes to join, share within 24h, invites still pending |
| 6. Push by state | Habits pushes queued/sent/failed/skipped/opened by the recipient's state at send time |
| 7. Weekly engaged | Distinct users with a completed check-in per ISO week, last 12 weeks: new / retained / resurrected, paired / solo |
| 8. Revenue | Lifetime and subscription purchases by cohort accounts |
| 9. Streak survival | On which day do daily-habit streaks end? Share of streak runs reaching day 1–60, solo vs pact, and `drop_pct` per day (#3492) |
| 10. Gate inputs | Per ISO week: streak breaks not undone by a repair (and those ending a 7+ day streak), repairs, and leagues with 5+ members at the weekly league close |
| 11. Monetization gates | PASS / not yet for each gate G0–G5 of the streak economy roadmap (#3490, #3493), judged on sections 7 and 10 over the last 4 complete weeks. Thresholds and feature launch dates live in `GATE_CONFIG` in `index.js` |
| 12. Charity pledges | Pact habits with a pledge vs without: share of habits, day-30 retention and weekly hit rate (#2990) |
| 13. Pledge honour rate | Missed pledge weeks, and how many the member answered "Done, I gave". Skipped on a database without `habits.pledge_misses` |

**Who is counted:** accounts enrolled in the habits brand, minus superusers, bots and `test.local`
accounts (`COHORT_SQL` in `index.js`). Section 1 prints how many were excluded. `--include-internal`
turns the exclusion off, which is only useful for reconciling with a number computed without it —
on 2026-10-29, 14 internal accounts held 132 of 244 completed check-ins and 15 of 16 recorded push opens.

**Safety:** the connection starts with `default_transaction_read_only=on`, the session is set read-only,
and the queries run inside `BEGIN READ ONLY … ROLLBACK`. WRITE credentials are refused unless
`--allow-write-credentials` is passed, and even then the session cannot write. Results are aggregates;
`assertNoPii` refuses to print identity-looking columns or email-looking values.

Tests: `node scripts/retention-report/tests/retention-report.test.js` (in `npm run test:harness`, which CI runs).
