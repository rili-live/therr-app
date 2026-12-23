#!/usr/bin/env node
/**
 * Friends with Habits retention report — read-only, aggregate-only.
 *
 * Reproduces the product-DB numbers the 2026-10-28 retention review was built on, so they can be
 * re-read every week instead of re-derived by hand:
 *
 *   1. Activation          accounts, and how many >35 days old never completed a check-in
 *   2. Check-in curve      users checking in, by days since their own first check-in
 *   3. Paired vs unpaired  users whose partner joined vs invited-but-nobody-joined, at week 1 and 4
 *   4. Pact outcomes       pacts by status, and how many expired pacts were renewed
 *   5. Invite -> join      how fast invited partners join, and how many invites are still pending
 *   6. Push by state       habits pushes by the recipient's state at send time: sent/failed/opened
 *   7. Weekly engaged      the north-star metric: distinct users with a completed check-in per ISO
 *                          week, last 12 weeks, split new / retained / resurrected and paired / solo
 *   8. Revenue             lifetime and subscription purchases by cohort accounts
 *   9. Streak survival     share of daily-habit streak runs reaching day 1..60, solo vs pact, and the
 *                          days where the most runs end (#3492, placing checkpoint rewards)
 *  10. Gate inputs         per ISO week: streak breaks (and of 7+ day streaks), repairs, and how many
 *                          leagues held 5+ members at the weekly league close
 *  11. Monetization gates  PASS / not yet per gate G0-G5 of the streak economy roadmap (#3490, #3493),
 *                          from sections 7 and 10; thresholds in GATE_CONFIG
 *  12. Charity pledges     pact habits with a pledge vs without: share, day-30 retention and weekly
 *                          hit rate (#2990)
 *  13. Pledge honour rate  missed pledge weeks, and how many the member answered "Done, I gave"
 *
 * USAGE (from the repo root)
 *
 *   node scripts/retention-report/index.js [--days 30] [--json] [--env-file <path>]
 *                                          [--allow-write-credentials] [--include-internal]
 *
 *   --days              push window for section 6 (default 30)
 *   --include-internal  count superusers, bots and test.local accounts too — only for reconciling
 *                       with a figure someone computed without the exclusion
 *
 *   npm run report:retention -- --env-file <path-to-.env>
 *
 * CREDENTIALS. Reads the users-service READ replica variables (DB_HOST_MAIN_READ,
 * DB_PORT_MAIN_READ, DB_USER_MAIN_READ, DB_PASSWORD_MAIN_READ, USERS_SERVICE_DATABASE) from the
 * environment, optionally loaded from --env-file. If only the WRITE variables are available
 * (scripts/import-spaces/.env holds those), pass --allow-write-credentials to use them; the
 * session is forced read-only either way, so that flag changes which host is read, never what
 * the report can do.
 *
 * READ-ONLY, THREE TIMES OVER. The connection starts with default_transaction_read_only=on, the
 * session is set READ ONLY, and every query runs inside BEGIN READ ONLY ... ROLLBACK. There is no
 * write path; do not add one.
 *
 * NO PII. Every query returns aggregates only. `assertNoPii` refuses to print a result whose
 * column names look like identity fields or whose values look like an email address, so a query
 * edited to return rows fails loudly instead of leaking them into a terminal or a PR.
 *
 * WHO IS COUNTED. Accounts enrolled in the habits brand (main.users."brandVariations"), minus
 * superusers ("isSuperUser" or the user.admin.super access level), bots ("isBot") and test
 * accounts (an email ending in test.local). See COHORT_SQL.
 *
 * Tests: node scripts/retention-report/tests/retention-report.test.js (part of `npm run test:harness`).
 */

const fs = require('fs');
const path = require('path');

const BRAND = 'habits';

// One definition of "a real Friends with Habits account", shared by every section so the
// sections cannot drift apart on who they count.
const COHORT_SQL = `
    SELECT u.id, u."createdAt", u."lastLoginAt"
    FROM main.users u
    WHERE u."brandVariations" @> jsonb_build_array(jsonb_build_object('brand', $1::text))
      AND ($2::boolean OR NOT (
          COALESCE(u."isSuperUser", false)
          OR COALESCE(u."isBot", false)
          OR u."accessLevels" ? 'user.admin.super'
          OR COALESCE(u.email, '') ILIKE '%test.local'
      ))
`;

// A completed check-in's calendar day. localDate is the user's own day (added 2026-09-13 and
// backfilled); scheduledDate is the fallback for any row it does not cover.
const CHECKIN_DAYS_SQL = `
    SELECT DISTINCT c."userId", COALESCE(c."localDate", c."scheduledDate") AS d
    FROM habits.habit_checkins c
    JOIN cohort ON cohort.id = c."userId"
    WHERE c.status = 'completed'
`;

// The day the pledge column shipped (20260929000001_habits.pact_members.pledge). Section 12 starts
// here, so habits from before anyone could pledge do not pad the comparison group.
const PLEDGES_SINCE = '2026-09-29';

const SECTIONS = [
    {
        key: 'activation',
        title: '1. Activation',
        sql: `
            WITH cohort AS (${COHORT_SQL}),
            checked_in AS (
                SELECT DISTINCT c."userId" FROM habits.habit_checkins c
                JOIN cohort ON cohort.id = c."userId" WHERE c.status = 'completed'
            )
            SELECT
                (SELECT count(*) FROM cohort) AS accounts,
                (SELECT count(*) FROM main.users u
                    WHERE u."brandVariations" @> jsonb_build_array(jsonb_build_object('brand', $1::text)))
                    - (SELECT count(*) FROM cohort) AS internal_excluded,
                (SELECT count(*) FROM cohort WHERE "createdAt" > now() - interval '30 days') AS new_last_30d,
                (SELECT count(*) FROM cohort WHERE "createdAt" < now() - interval '35 days') AS older_than_35d,
                (SELECT count(*) FROM cohort
                    WHERE "createdAt" < now() - interval '35 days'
                      AND id NOT IN (SELECT "userId" FROM checked_in)) AS older_than_35d_never_checked_in,
                (SELECT count(*) FROM checked_in) AS ever_checked_in,
                (SELECT count(*) FROM habits.habit_checkins c JOIN cohort ON cohort.id = c."userId"
                    WHERE c.status = 'completed') AS completed_checkins
        `,
    },
    {
        key: 'checkinCurve',
        title: '2. Check-in curve (users checking in, by days since their first check-in)',
        note: '`eligible` = users whose first check-in was long enough ago to reach the bucket, so recent '
            + 'starters do not read as churn.',
        sql: `
            WITH cohort AS (${COHORT_SQL}),
            days AS (${CHECKIN_DAYS_SQL}),
            firsts AS (SELECT "userId", min(d) AS first_day FROM days GROUP BY "userId"),
            offsets AS (
                SELECT days."userId", (days.d - firsts.first_day) AS day_offset
                FROM days JOIN firsts USING ("userId")
            ),
            buckets(bucket, lo, hi, ord) AS (VALUES
                ('day 0', 0, 0, 1), ('day 1-2', 1, 2, 2), ('day 3-6', 3, 6, 3),
                ('day 7-13', 7, 13, 4), ('day 14-29', 14, 29, 5), ('day 30+', 30, 1000000, 6)
            )
            SELECT b.bucket,
                   (SELECT count(*) FROM firsts f WHERE f.first_day <= CURRENT_DATE - b.lo) AS eligible,
                   count(DISTINCT o."userId") AS users_checking_in,
                   count(o."userId") AS user_days
            FROM buckets b
            LEFT JOIN offsets o ON o.day_offset BETWEEN b.lo AND b.hi
            GROUP BY b.bucket, b.ord, b.lo
            ORDER BY b.ord
        `,
    },
    {
        key: 'pairing',
        title: '3. Paired vs unpaired retention',
        note: '`paired` = a member of a pact where someone else also joined. `invited, nobody joined` = '
            + 'created a pact with a partner invite that no one ever accepted. Week 1 / week 4 = checked '
            + 'in 7+ / 28+ days after their own first check-in.',
        sql: `
            WITH cohort AS (${COHORT_SQL}),
            joined AS (
                SELECT pm."pactId", pm."userId" FROM habits.pact_members pm
                JOIN habits.pacts p ON p.id = pm."pactId"
                WHERE pm."joinedAt" IS NOT NULL AND NOT p."isSolo"
            ),
            paired AS (
                SELECT DISTINCT a."userId" FROM joined a
                JOIN joined b ON b."pactId" = a."pactId" AND b."userId" <> a."userId"
                JOIN cohort ON cohort.id = a."userId"
            ),
            invited_unpaired AS (
                SELECT DISTINCT p."creatorUserId" AS "userId" FROM habits.pacts p
                JOIN habits.pact_members pm ON pm."pactId" = p.id AND pm.role = 'partner'
                JOIN cohort ON cohort.id = p."creatorUserId"
                WHERE NOT p."isSolo" AND p."creatorUserId" NOT IN (SELECT "userId" FROM paired)
            ),
            grouped AS (
                SELECT 'paired' AS grp, "userId" FROM paired
                UNION ALL SELECT 'invited, nobody joined', "userId" FROM invited_unpaired
            ),
            days AS (${CHECKIN_DAYS_SQL}),
            per_user AS (
                SELECT "userId", count(*) AS checkin_days, max(d) - min(d) AS span_days
                FROM days GROUP BY "userId"
            )
            SELECT g.grp AS "group",
                   count(*) AS users,
                   count(pu."userId") AS checked_in,
                   round(avg(pu.checkin_days), 1) AS avg_checkin_days_of_checked_in,
                   count(*) FILTER (WHERE pu.span_days >= 7) AS still_checking_in_week_1,
                   count(*) FILTER (WHERE pu.span_days >= 28) AS still_checking_in_week_4
            FROM grouped g
            LEFT JOIN per_user pu ON pu."userId" = g."userId"
            GROUP BY g.grp
            ORDER BY g.grp DESC
        `,
    },
    {
        key: 'pacts',
        title: '4. Pact outcomes',
        note: 'renewal_rate = renewals / expired pacts.',
        sql: `
            WITH cohort AS (${COHORT_SQL}),
            pacts AS (SELECT p.* FROM habits.pacts p JOIN cohort ON cohort.id = p."creatorUserId")
            SELECT count(*) AS pacts,
                   count(*) FILTER (WHERE "isSolo") AS solo,
                   count(*) FILTER (WHERE status = 'pending') AS pending,
                   count(*) FILTER (WHERE status = 'active') AS active,
                   count(*) FILTER (WHERE status = 'expired') AS expired,
                   count(*) FILTER (WHERE status = 'abandoned') AS abandoned,
                   count(*) FILTER (WHERE "renewedFromPactId" IS NOT NULL) AS renewals,
                   round(count(*) FILTER (WHERE "renewedFromPactId" IS NOT NULL)::numeric
                         / NULLIF(count(*) FILTER (WHERE status = 'expired'), 0), 3) AS renewal_rate
            FROM pacts
        `,
    },
    {
        key: 'invites',
        title: '5. Partner invite -> join',
        sql: `
            WITH cohort AS (${COHORT_SQL}),
            invites AS (
                SELECT pm.*, invitee."lastLoginAt" AS invitee_last_login
                FROM habits.pact_members pm
                JOIN habits.pacts p ON p.id = pm."pactId"
                JOIN cohort ON cohort.id = p."creatorUserId"
                LEFT JOIN main.users invitee ON invitee.id = pm."userId"
                WHERE pm.role = 'partner'
            ),
            joined AS (
                SELECT extract(epoch FROM ("joinedAt" - "invitedAt")) / 60.0 AS minutes
                FROM invites WHERE "joinedAt" IS NOT NULL AND "invitedAt" IS NOT NULL
            )
            SELECT (SELECT count(*) FROM invites) AS partner_invites,
                   (SELECT count(*) FROM joined) AS joined,
                   (SELECT round(percentile_cont(0.5) WITHIN GROUP (ORDER BY minutes)::numeric, 1) FROM joined)
                       AS median_minutes_to_join,
                   (SELECT count(*) FROM joined WHERE minutes <= 60 * 24) AS joined_within_24h,
                   (SELECT count(*) FROM invites WHERE status = 'pending') AS still_pending,
                   (SELECT count(*) FROM invites
                       WHERE status = 'pending' AND invitee_last_login > "invitedAt") AS pending_invitee_opened_app_since
        `,
    },
    {
        key: 'pushByState',
        title: '6. Habits pushes by recipient state at send time',
        note: 'State is the recipient\'s last completed check-in before the row was queued. `opened` is '
            + 'only recorded from 2026-10-16 (main."notificationQueue"."openedAt").',
        sql: `
            WITH cohort AS (${COHORT_SQL}),
            q AS (
                SELECT n."userId", n.status, n."openedAt", n."createdAt",
                       (SELECT max(COALESCE(c."completedAt", c."createdAt")) FROM habits.habit_checkins c
                         WHERE c."userId" = n."userId" AND c.status = 'completed'
                           AND COALESCE(c."completedAt", c."createdAt") <= n."createdAt") AS last_checkin
                FROM main."notificationQueue" n
                JOIN cohort ON cohort.id = n."userId"
                WHERE n."brandVariation" = $1::text
                  AND n."createdAt" >= now() - make_interval(days => $3::int)
            ),
            stated AS (
                SELECT *,
                    CASE
                        WHEN last_checkin IS NULL THEN 'never checked in'
                        WHEN "createdAt" - last_checkin < interval '7 days' THEN 'checked in <7d'
                        WHEN "createdAt" - last_checkin < interval '30 days' THEN 'last check-in 7-30d'
                        ELSE 'last check-in >30d'
                    END AS state,
                    CASE
                        WHEN last_checkin IS NULL THEN 4
                        WHEN "createdAt" - last_checkin < interval '7 days' THEN 1
                        WHEN "createdAt" - last_checkin < interval '30 days' THEN 2
                        ELSE 3
                    END AS ord
                FROM q
            )
            SELECT state,
                   count(DISTINCT "userId") AS users,
                   count(*) AS queued,
                   count(*) FILTER (WHERE status = 'sent') AS sent,
                   count(*) FILTER (WHERE status = 'failed') AS failed,
                   count(*) FILTER (WHERE status = 'skipped') AS skipped,
                   count("openedAt") AS opened,
                   round(count(*) FILTER (WHERE status = 'sent')::numeric / NULLIF(count(DISTINCT "userId"), 0), 1)
                       AS sent_per_user
            FROM stated
            GROUP BY state, ord
            ORDER BY ord
        `,
    },
    {
        // The north-star metric (#3272): distinct users with a completed check-in in an ISO week.
        key: 'weeklyEngaged',
        title: '7. Weekly engaged users (distinct users with a completed check-in, by ISO week)',
        note: 'Last 12 ISO weeks, the current (partial) week last. `new` = first check-in week ever; '
            + '`retained` = also engaged the week before; `resurrected` = engaged before, but not the week '
            + 'before. `paired` = in a pact that week with another member who joined; `solo` = the rest.',
        sql: `
            WITH cohort AS (${COHORT_SQL}),
            days AS (${CHECKIN_DAYS_SQL}),
            weeks AS (SELECT DISTINCT "userId", date_trunc('week', d)::date AS wk FROM days),
            firsts AS (SELECT "userId", min(wk) AS first_wk FROM weeks GROUP BY "userId"),
            paired AS (
                SELECT DISTINCT w."userId", w.wk
                FROM weeks w
                JOIN habits.pact_members me ON me."userId" = w."userId" AND me."joinedAt" IS NOT NULL
                JOIN habits.pacts p ON p.id = me."pactId" AND NOT COALESCE(p."isSolo", false)
                    AND p."startDate" < w.wk + 7
                    AND COALESCE(p."endDate", 'infinity'::timestamptz) >= w.wk
                JOIN habits.pact_members other ON other."pactId" = me."pactId"
                    AND other."userId" <> me."userId" AND other."joinedAt" IS NOT NULL
            ),
            series AS (
                SELECT generate_series(
                    date_trunc('week', CURRENT_DATE)::date - 77,
                    date_trunc('week', CURRENT_DATE)::date,
                    interval '7 days'
                )::date AS wk
            )
            SELECT to_char(s.wk, 'IYYY-"W"IW') AS iso_week,
                   count(w."userId") AS engaged_users,
                   count(w."userId") FILTER (WHERE f.first_wk = s.wk) AS new_users,
                   count(w."userId") FILTER (WHERE prev."userId" IS NOT NULL) AS retained,
                   count(w."userId") FILTER (WHERE f.first_wk < s.wk AND prev."userId" IS NULL) AS resurrected,
                   count(pd."userId") AS paired,
                   count(w."userId") - count(pd."userId") AS solo
            FROM series s
            LEFT JOIN weeks w ON w.wk = s.wk
            LEFT JOIN firsts f ON f."userId" = w."userId"
            LEFT JOIN weeks prev ON prev."userId" = w."userId" AND prev.wk = s.wk - 7
            LEFT JOIN paired pd ON pd."userId" = w."userId" AND pd.wk = s.wk
            GROUP BY s.wk
            ORDER BY s.wk
        `,
    },
    {
        key: 'revenue',
        title: '8. Revenue (Play purchases by cohort accounts)',
        note: '`gross` sums each purchase row\'s list price (priceAmountMicros), in whatever currencies are '
            + 'listed; a subscription row is its first period only, not its renewals. `active` = status '
            + 'active today.',
        sql: `
            WITH cohort AS (${COHORT_SQL}),
            lt AS (SELECT l.* FROM habits.lifetime_purchases l JOIN cohort ON cohort.id = l."userId"),
            sb AS (SELECT s.* FROM habits.subscription_purchases s JOIN cohort ON cohort.id = s."userId")
            SELECT 'lifetime' AS product,
                   count(*) AS purchases,
                   count(DISTINCT "userId") AS buyers,
                   count(*) FILTER (WHERE status = 'active') AS active,
                   count(*) FILTER (WHERE COALESCE("purchasedAt", "createdAt") > now() - interval '30 days') AS last_30d,
                   round(COALESCE(sum("priceAmountMicros"), 0) / 1000000.0, 2) AS gross,
                   COALESCE(string_agg(DISTINCT "priceCurrencyCode", ','), '-') AS currencies
            FROM lt
            UNION ALL
            SELECT 'subscription',
                   count(*),
                   count(DISTINCT "userId"),
                   count(*) FILTER (WHERE status = 'active'),
                   count(*) FILTER (WHERE COALESCE("startTime", "createdAt") > now() - interval '30 days'),
                   round(COALESCE(sum("priceAmountMicros"), 0) / 1000000.0, 2),
                   COALESCE(string_agg(DISTINCT "priceCurrencyCode", ','), '-')
            FROM sb
        `,
    },
    {
        // IAP-02 (#3492): on which day do habit streaks end? Places the checkpoint rewards
        // (Phase 1 of the streak economy, #3490) just before the real drop-off days.
        key: 'streakSurvival',
        title: '9. Streak survival (daily habits: share of streak runs that reach day N)',
        note: 'A run is one streak from its first check-in to the check-in that reset it (the `missed` '
            + 'history row; a repair within 3 days undoes that end). `eligible` = runs that reached day N or '
            + 'have ended, so a live 5-day run does not count against day 6. A run with no reset is ended '
            + 'when its habit is archived or not completed for 3+ days (approximate: a freeze can still '
            + 'cover that gap). `ended_after` = ended runs whose last day was N; `drop_pct` = those as a '
            + 'share of runs that reached N, so the highest `drop_pct` rows are the drop-off days. `pact` = '
            + 'a streak on a habit in a non-solo pact. Weekly and custom cadences are left out.',
        sql: `
            WITH cohort AS (${COHORT_SQL}),
            s AS (
                SELECT st.id, st."lastCompletedDate", COALESCE(st."isActive", true) AS is_active,
                       (st."pactId" IS NOT NULL AND NOT COALESCE(p."isSolo", false)) AS is_pact
                FROM habits.streaks st
                JOIN cohort ON cohort.id = st."userId"
                JOIN habits.habit_goals g ON g.id = st."habitGoalId" AND g."frequencyType" = 'daily'
                LEFT JOIN habits.pacts p ON p.id = st."pactId"
            ),
            ev AS (
                SELECT h.id, h."streakId", h."eventType", h."eventDate", h."streakAfter", h."createdAt"
                FROM habits.streak_history h
                JOIN s ON s.id = h."streakId"
                WHERE h."eventType" IN ('completed', 'missed', 'repaired')
            ),
            flagged AS (
                SELECT e.*,
                       (e."eventType" = 'missed' AND NOT EXISTS (
                           SELECT 1 FROM ev r
                           WHERE r."streakId" = e."streakId" AND r."eventType" = 'repaired'
                             AND r."createdAt" > e."createdAt" AND r."eventDate" <= e."eventDate" + 3
                       )) AS ends_run,
                       -- The reset's missed row is written before the check-in's completed row;
                       -- the rank keeps that order if both carry one transaction's timestamp.
                       CASE e."eventType" WHEN 'missed' THEN 0 WHEN 'completed' THEN 1 ELSE 2 END AS type_rank
                FROM ev e
            ),
            numbered AS (
                SELECT "eventType", "streakId", "streakAfter",
                       sum(CASE WHEN ends_run THEN 1 ELSE 0 END)
                           OVER (PARTITION BY "streakId" ORDER BY "createdAt", type_rank, id) AS run_no
                FROM flagged
            ),
            runs AS (
                SELECT "streakId", run_no, max("streakAfter") AS len
                FROM numbered
                WHERE "eventType" IN ('completed', 'repaired')
                GROUP BY "streakId", run_no
            ),
            last_run AS (SELECT "streakId", max(run_no) AS run_no FROM numbered GROUP BY "streakId"),
            classified AS (
                SELECT r.len, s.is_pact,
                       (r.run_no < lr.run_no OR NOT s.is_active
                           OR COALESCE(s."lastCompletedDate", CURRENT_DATE) < CURRENT_DATE - 2) AS ended
                FROM runs r
                JOIN last_run lr ON lr."streakId" = r."streakId"
                JOIN s ON s.id = r."streakId"
                WHERE r.len >= 1
            ),
            days AS (SELECT generate_series(1, 60) AS n)
            SELECT d.n AS day,
                   count(c.len) FILTER (WHERE c.len >= d.n OR c.ended) AS eligible,
                   count(c.len) FILTER (WHERE c.len >= d.n) AS reached,
                   round(100.0 * count(c.len) FILTER (WHERE c.len >= d.n)
                       / NULLIF(count(c.len) FILTER (WHERE c.len >= d.n OR c.ended), 0), 1) AS reached_pct,
                   round(100.0 * count(c.len) FILTER (WHERE c.len >= d.n AND NOT c.is_pact)
                       / NULLIF(count(c.len) FILTER (WHERE (c.len >= d.n OR c.ended) AND NOT c.is_pact), 0), 1) AS solo_pct,
                   round(100.0 * count(c.len) FILTER (WHERE c.len >= d.n AND c.is_pact)
                       / NULLIF(count(c.len) FILTER (WHERE (c.len >= d.n OR c.ended) AND c.is_pact), 0), 1) AS pact_pct,
                   count(c.len) FILTER (WHERE c.ended AND c.len = d.n) AS ended_after,
                   round(100.0 * count(c.len) FILTER (WHERE c.ended AND c.len = d.n)
                       / NULLIF(count(c.len) FILTER (WHERE c.len >= d.n), 0), 1) AS drop_pct
            FROM days d
            LEFT JOIN classified c ON true
            GROUP BY d.n
            ORDER BY d.n
        `,
    },
    {
        // IAP-03 (#3493): the weekly inputs the monetization gates (section 11) are judged on that
        // section 7 does not already give. Same 12 ISO weeks as section 7, so the two join on iso_week.
        key: 'gateInputs',
        title: '10. Monetization gate inputs (by ISO week)',
        note: '`breaks` = streak resets (the `missed` history row, any cadence) not undone by a repair within 3 '
            + 'days; `breaks_7plus` = those ending a streak of 7+ days. `repairs` = streak repairs that week. '
            + '`leagues_closed` = leagues that held members at that week\'s league close (0 = the week closed '
            + 'without leagues); `leagues_5plus` = leagues with 5+ members, the size at which a league moves '
            + 'people (LEAGUE_MIN_SIZE_FOR_MOVEMENT); `smallest_league` = members in the smallest one. The '
            + 'current week has no close yet.',
        sql: `
            WITH cohort AS (${COHORT_SQL}),
            series AS (
                SELECT generate_series(
                    date_trunc('week', CURRENT_DATE)::date - 77,
                    date_trunc('week', CURRENT_DATE)::date,
                    interval '7 days'
                )::date AS wk
            ),
            breaks AS (
                SELECT date_trunc('week', h."eventDate")::date AS wk, h."streakBefore"
                FROM habits.streak_history h
                JOIN cohort ON cohort.id = h."userId"
                WHERE h."eventType" = 'missed' AND h."streakBefore" >= 1
                  AND h."eventDate" >= date_trunc('week', CURRENT_DATE)::date - 77
                  AND NOT EXISTS (
                      SELECT 1 FROM habits.streak_history r
                      WHERE r."streakId" = h."streakId" AND r."eventType" = 'repaired'
                        AND r."createdAt" > h."createdAt" AND r."eventDate" <= h."eventDate" + 3
                  )
            ),
            repairs AS (
                SELECT date_trunc('week', h."eventDate")::date AS wk
                FROM habits.streak_history h
                JOIN cohort ON cohort.id = h."userId"
                WHERE h."eventType" = 'repaired'
                  AND h."eventDate" >= date_trunc('week', CURRENT_DATE)::date - 77
            ),
            league_sizes AS (
                -- leagueFrom = the league a user competed in that week; NULL when the week
                -- closed brand-wide, without leagues.
                SELECT r."periodStart"::date AS wk, r."leagueFrom" AS league, count(*) AS members
                FROM main."leaderboardPeriodResults" r
                JOIN cohort ON cohort.id = r."userId"
                WHERE r."brandVariation" = $1 AND r."leagueFrom" IS NOT NULL
                  AND r."periodStart" >= date_trunc('week', CURRENT_DATE)::date - 77
                GROUP BY 1, 2
            )
            SELECT to_char(s.wk, 'IYYY-"W"IW') AS iso_week,
                   (SELECT count(*) FROM breaks b WHERE b.wk = s.wk) AS breaks,
                   (SELECT count(*) FROM breaks b WHERE b.wk = s.wk AND b."streakBefore" >= 7) AS breaks_7plus,
                   (SELECT count(*) FROM repairs rp WHERE rp.wk = s.wk) AS repairs,
                   (SELECT count(*) FROM league_sizes l WHERE l.wk = s.wk) AS leagues_closed,
                   (SELECT count(*) FROM league_sizes l WHERE l.wk = s.wk AND l.members >= 5) AS leagues_5plus,
                   (SELECT min(l.members) FROM league_sizes l WHERE l.wk = s.wk) AS smallest_league
            FROM series s
            ORDER BY s.wk
        `,
    },
    {
        // #2990: does a pledge keep people longer? The week rule follows judgePledgeWeek in users-service
        // (utilities/pledgeVerdict.ts) except that a freeze does not rescue a week here: freezes are only
        // weighed for pledged members, so counting them would favour one side of the comparison.
        key: 'pledges',
        title: '12. Charity pledges: pact habits with a pledge vs without (#2990)',
        note: `Habits members held in a non-solo pact that ran on or after ${PLEDGES_SINCE}. \`pledged\` = a pledge is on the `
            + 'membership now, so one that was removed counts as `no pledge`. `d30_retained` = checked in on that '
            + 'habit 30-36 days after their first day in the pact, out of those who started since then and are past day 36. '
            + '`weeks` = closed Mon-Sun weeks fully inside the pact; a week counts as pledged only if the pledge was '
            + 'set by its Monday. `weeks_hit` = the weekly amount or the cadence was met (pact-carried days count, a '
            + 'streak freeze does not). Weeks with a paused day or a mid-week cadence change are left out. People '
            + 'choose to pledge, so a gap here is not proof that pledging caused it.',
        sql: `
            WITH cohort AS (${COHORT_SQL}),
            days AS (
                SELECT c."userId", c."habitGoalId", COALESCE(c."localDate", c."scheduledDate") AS d,
                       sum(c."savedAmount") AS amount
                FROM habits.habit_checkins c
                JOIN cohort ON cohort.id = c."userId"
                WHERE c.status = 'completed'
                GROUP BY 1, 2, 3
            ),
            seats AS (
                SELECT pm."pactId", pm."userId", p."habitGoalId",
                       GREATEST(p."startDate", pm."joinedAt")::date AS from_day,
                       LEAST(p."endDate", pm."leftAt",
                             CASE WHEN p.status = 'abandoned' THEN p."updatedAt" END)::date AS until_day,
                       pm.pledge IS NOT NULL AS pledged,
                       (pm.pledge->>'pledgedAt')::timestamptz::date AS pledged_on
                FROM habits.pact_members pm
                JOIN habits.pacts p ON p.id = pm."pactId"
                JOIN cohort ON cohort.id = pm."userId"
                WHERE NOT COALESCE(p."isSolo", false)
                  AND pm."joinedAt" IS NOT NULL AND p."startDate" IS NOT NULL
            ),
            running AS (
                SELECT * FROM seats WHERE until_day IS NULL OR until_day >= date '${PLEDGES_SINCE}'
            ),
            habits_held AS (
                SELECT s."userId", s."habitGoalId", bool_or(r.pledged) AS pledged, min(s.from_day) AS started
                FROM seats s
                JOIN running r ON r."userId" = s."userId" AND r."habitGoalId" = s."habitGoalId"
                GROUP BY 1, 2
            ),
            retention AS (
                SELECT h.pledged,
                       h.started >= date '${PLEDGES_SINCE}' AND h.started < CURRENT_DATE - 36 AS eligible,
                       EXISTS (
                           SELECT 1 FROM days
                           WHERE days."userId" = h."userId" AND days."habitGoalId" = h."habitGoalId"
                             AND days.d BETWEEN h.started + 30 AND h.started + 36
                       ) AS retained
                FROM habits_held h
            ),
            weeks AS (
                SELECT wk::date AS wk
                FROM generate_series(date_trunc('week', date '${PLEDGES_SINCE}' + 6), CURRENT_DATE - 8, interval '7 days') wk
            ),
            member_weeks AS (
                SELECT r."userId", r."habitGoalId", w.wk,
                       bool_or(r.pledged AND r.pledged_on <= w.wk) AS pledged,
                       array_agg(r."pactId") AS pact_ids
                FROM running r
                JOIN weeks w ON r.from_day <= w.wk AND (r.until_day IS NULL OR r.until_day >= w.wk + 6)
                GROUP BY 1, 2, 3
            ),
            judged AS (
                SELECT mw.pledged,
                       CASE
                           WHEN g."amountUnit" IS NOT NULL AND g."goalType" IS DISTINCT FROM 'savings_goal'
                                AND g."targetAmount" > 0
                               THEN COALESCE((
                                   SELECT sum(days.amount) FROM days
                                   WHERE days."userId" = mw."userId" AND days."habitGoalId" = mw."habitGoalId"
                                     AND days.d BETWEEN mw.wk AND mw.wk + 6
                               ), 0) >= g."targetAmount"
                           WHEN cardinality(g."targetDaysOfWeek") > 0
                               THEN done.scheduled >= (
                                   SELECT count(DISTINCT t) FROM unnest(g."targetDaysOfWeek") t WHERE t BETWEEN 0 AND 6
                               )
                           WHEN COALESCE(g."frequencyType", 'daily') = 'daily' THEN done.total >= 7
                           ELSE done.total >= LEAST(7, GREATEST(1, COALESCE(g."frequencyCount", 1)))
                       END AS hit
                FROM member_weeks mw
                JOIN habits.habit_goals g ON g.id = mw."habitGoalId"
                CROSS JOIN LATERAL (
                    -- targetDaysOfWeek is Sunday-first (0 = Sunday), as extract(dow) is.
                    SELECT count(*) AS total,
                           count(*) FILTER (WHERE extract(dow FROM u.d)::int = ANY (g."targetDaysOfWeek")) AS scheduled
                    FROM (
                        SELECT days.d FROM days
                        WHERE days."userId" = mw."userId" AND days."habitGoalId" = mw."habitGoalId"
                        UNION
                        SELECT sd."streakDate" FROM habits.pact_streak_days sd
                        WHERE sd."pactId" = ANY (mw.pact_ids)
                    ) u
                    WHERE u.d BETWEEN mw.wk AND mw.wk + 6
                ) done
                WHERE (g."cadenceEffectiveFrom" IS NULL OR g."cadenceEffectiveFrom" <= mw.wk)
                  AND NOT EXISTS (
                      SELECT 1 FROM habits.habit_pauses hp
                      WHERE hp."userId" = mw."userId" AND hp."habitGoalId" = mw."habitGoalId"
                        AND hp."pausedOn" <= mw.wk + 6
                        AND (hp."resumedOn" IS NULL OR hp."resumedOn" > mw.wk)
                  )
            ),
            held AS (
                SELECT pledged, count(*) AS n,
                       count(*) FILTER (WHERE eligible) AS eligible,
                       count(*) FILTER (WHERE eligible AND retained) AS retained
                FROM retention GROUP BY pledged
            ),
            hits AS (
                SELECT pledged, count(*) AS n, count(*) FILTER (WHERE hit) AS hit FROM judged GROUP BY pledged
            )
            SELECT grp.label AS "group",
                   COALESCE(held.n, 0) AS habits,
                   round(100.0 * COALESCE(held.n, 0) / NULLIF((SELECT sum(n) FROM held), 0), 1) AS share_pct,
                   COALESCE(held.eligible, 0) AS d30_eligible,
                   COALESCE(held.retained, 0) AS d30_retained,
                   round(100.0 * held.retained / NULLIF(held.eligible, 0), 1) AS d30_pct,
                   COALESCE(hits.n, 0) AS weeks,
                   COALESCE(hits.hit, 0) AS weeks_hit,
                   round(100.0 * hits.hit / NULLIF(hits.n, 0), 1) AS hit_pct
            FROM (VALUES ('pledged', true), ('no pledge', false)) AS grp(label, pledged)
            LEFT JOIN held ON held.pledged = grp.pledged
            LEFT JOIN hits ON hits.pledged = grp.pledged
            ORDER BY grp.pledged DESC
        `,
    },
    {
        // Its own section because the table is newer than the pledges: section 12 must still run on a
        // database that does not have it yet.
        key: 'pledgeHonour',
        title: '13. Pledge honour rate (#2990)',
        requiresTable: 'habits.pledge_misses',
        note: '`misses` = pledged weeks the weekly verdict called missed. `honoured` = the member tapped "Done, I gave" '
            + '(self-reported). `honour_pct` includes recent misses, which may still be answered.',
        sql: `
            WITH cohort AS (${COHORT_SQL})
            SELECT count(*) AS misses,
                   count(DISTINCT pm."userId") AS members_with_a_miss,
                   count(pm."honouredAt") AS honoured,
                   round(100.0 * count(pm."honouredAt") / NULLIF(count(*), 0), 1) AS honour_pct,
                   count(*) FILTER (WHERE pm."honouredAt" IS NULL
                       AND pm."createdAt" > now() - interval '14 days') AS unanswered_last_14d
            FROM habits.pledge_misses pm
            JOIN cohort ON cohort.id = pm."userId"
        `,
    },
];

// ---------------------------------------------------------------------------
// Monetization gates (IAP-03, #3493)
// ---------------------------------------------------------------------------

/**
 * The gates of the streak economy roadmap (#3490), in one object so the thresholds can be tuned
 * without touching the evaluator. A gate passes when every criterion holds in each of the last
 * `holdWeeks` complete ISO weeks; the current, partial week is never judged.
 *
 * `liveSince` dates mark features the gates depend on. Set one (YYYY-MM-DD) when that feature
 * ships; until then its criteria read "not live" and the gate cannot pass.
 */
const GATE_CONFIG = {
    holdWeeks: 4,
    // Habits ladder length: therr-js-utilities/config LEADERBOARD_LEAGUES_BY_BRAND.habits.
    leagueCount: 6,
    // users-service utilities/leaderboardLeagues.ts LEAGUE_MIN_SIZE_FOR_MOVEMENT. Section 10's
    // `leagues_5plus` column is computed at this size.
    leagueMinMembers: 5,
    leagueStraightCloses: 3,
    liveSince: {
        survivalReport: '2026-12-16', // IAP-02 (#3492), section 9
        checkpointRewards: null, // IAP-05/06 (#3495, #3496)
        earnBack: null, // IAP-11 (#3501)
        oneOffPurchases: null, // IAP-14 (#3504)
    },
    g1: { survivalWeeks: 2 },
    g2: { checkpointWeeks: 4, breaks7PlusPerWeek: 10 },
    g3: { weeklyEngaged: 150, earnBackOffers: 100 },
    g4: { weeklyEngaged: 500, pactSharePct: 30, maxRefundPct: 5 },
    g5: { weeklyEngaged: 2000, itemsSellingPerWeek: 5 },
};

/** Monday (UTC) of the ISO week holding `isoDate`. */
const weekStart = (isoDate) => {
    const date = new Date(`${isoDate}T00:00:00Z`);
    date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7));
    return date;
};

/** Complete ISO weeks from the week after `sinceDate` up to, not including, `today`'s week. */
const completeWeeksSince = (sinceDate, today) => {
    if (!sinceDate) {
        return null;
    }
    const days = (weekStart(today) - weekStart(sinceDate)) / 86400000;
    return Math.max(0, Math.floor(days / 7) - 1);
};

/**
 * Join section 7 (weekly engaged) and section 10 (gate inputs) on iso_week, drop the current
 * partial week, and return complete weeks oldest first.
 */
const buildGateWeeks = (weeklyEngagedRows, gateInputRows) => {
    const inputsByWeek = new Map(gateInputRows.map((row) => [row.iso_week, row]));
    return weeklyEngagedRows.slice(0, -1).map((row) => {
        const inputs = inputsByWeek.get(row.iso_week) || {};
        return {
            isoWeek: row.iso_week,
            engaged: Number(row.engaged_users) || 0,
            paired: Number(row.paired) || 0,
            breaks7Plus: Number(inputs.breaks_7plus) || 0,
            leaguesClosed: Number(inputs.leagues_closed) || 0,
            leagues5Plus: Number(inputs.leagues_5plus) || 0,
        };
    });
};

const PASS = 'PASS';
const NOT_YET = 'not yet';

/**
 * Evaluate gates G0–G5 against complete weeks (oldest first, from `buildGateWeeks`). Returns one
 * row per gate: { gate, opens, status, detail }. A criterion that depends on a feature that is
 * not live yet is reported as such, and keeps its gate at "not yet".
 */
const evaluateGates = (weeks, { config = GATE_CONFIG, today = new Date().toISOString().slice(0, 10) } = {}) => {
    const hold = config.holdWeeks;
    const last = (n) => weeks.slice(-n);
    const series = (n, pick) => last(n).map(pick).join('/');
    const everyFor = (n, test) => last(n).length === n && last(n).every(test);
    const pactPct = (w) => (w.engaged ? (100 * w.paired) / w.engaged : 0);

    const weeklyEngaged = (min) => ({
        held: everyFor(hold, (w) => w.engaged >= min),
        detail: `WEU >= ${min} for ${hold} wk (${series(hold, (w) => w.engaged) || 'no data'})`,
    });
    // Criteria on features that have not shipped. Once one is live, this report still has no query
    // for it: it reads "not measured" until its ticket adds one, so the gate cannot pass unseen.
    const notLive = (feature, what) => ({
        held: false,
        detail: config.liveSince[feature] ? `${what}: not measured by this report yet` : `${what}: ${feature} not live`,
    });
    const liveFor = (key, weeksNeeded, what) => {
        const live = completeWeeksSince(config.liveSince[key], today);
        if (live === null) {
            return notLive(key, what);
        }
        return { held: live >= weeksNeeded, detail: `${what} (${live}/${weeksNeeded} wk)` };
    };

    const gates = [
        { gate: 'G0', opens: 'Phase 0 · Measure', criteria: [{ held: true, detail: 'none' }] },
        {
            gate: 'G1',
            opens: 'Phase 1 · Checkpoint rewards',
            criteria: [liveFor('survivalReport', config.g1.survivalWeeks, 'streak survival read')],
        },
        {
            gate: 'G2',
            opens: 'Phase 2 · Earn Back',
            criteria: [
                liveFor('checkpointRewards', config.g2.checkpointWeeks, 'checkpoint rewards live'),
                {
                    held: everyFor(hold, (w) => w.breaks7Plus >= config.g2.breaks7PlusPerWeek),
                    detail: `breaks of 7+ day streaks >= ${config.g2.breaks7PlusPerWeek}/wk for ${hold} wk `
                        + `(${series(hold, (w) => w.breaks7Plus) || 'no data'})`,
                },
            ],
        },
        {
            gate: 'G3',
            opens: 'Phase 3 · One-off purchases',
            criteria: [
                weeklyEngaged(config.g3.weeklyEngaged),
                {
                    held: everyFor(config.leagueStraightCloses, (w) => w.leagues5Plus >= config.leagueCount),
                    detail: `all ${config.leagueCount} leagues >= ${config.leagueMinMembers} members at `
                        + `${config.leagueStraightCloses} straight closes `
                        + `(${series(config.leagueStraightCloses, (w) => `${w.leagues5Plus}/${w.leaguesClosed}`) || 'no data'})`,
                },
                notLive('earnBack', `Earn Back offered on ${config.g3.earnBackOffers}+ breaks`),
            ],
        },
        {
            gate: 'G4',
            opens: 'Phase 4 · Social and cosmetic',
            criteria: [
                weeklyEngaged(config.g4.weeklyEngaged),
                {
                    held: everyFor(hold, (w) => pactPct(w) >= config.g4.pactSharePct),
                    detail: `>= ${config.g4.pactSharePct}% of WEU in a pact for ${hold} wk `
                        + `(${series(hold, (w) => `${Math.round(pactPct(w))}%`) || 'no data'})`,
                },
                notLive('oneOffPurchases', `one-off refund rate < ${config.g4.maxRefundPct}%`),
            ],
        },
        {
            gate: 'G5',
            opens: 'Phase 5 · Gems',
            criteria: [
                weeklyEngaged(config.g5.weeklyEngaged),
                notLive('oneOffPurchases', `${config.g5.itemsSellingPerWeek}+ items selling every week`),
            ],
        },
    ];

    return gates.map(({ gate, opens, criteria }) => ({
        gate,
        opens,
        status: criteria.every((c) => c.held) ? PASS : NOT_YET,
        detail: criteria.map((c) => `${c.held ? '✓' : '✗'} ${c.detail}`).join('; '),
    }));
};

/**
 * Section 11, derived from sections 7 and 10 rather than queried: the pass / not-yet line per gate.
 * Placed right after section 10, so the report prints in number order. Returns the sections unchanged when either input section is missing.
 */
const appendGateSection = (sections, { config = GATE_CONFIG, today } = {}) => {
    const engaged = sections.find((section) => section.key === 'weeklyEngaged');
    const inputs = sections.find((section) => section.key === 'gateInputs');
    if (!engaged || !inputs) {
        return sections;
    }
    const gates = {
        key: 'gates',
        title: '11. Monetization gates (streak economy roadmap #3490)',
        note: `A gate passes when every criterion held in each of the last ${config.holdWeeks} complete ISO weeks `
            + '(leagues: the last 3 closes). Thresholds: GATE_CONFIG in scripts/retention-report/index.js. When a '
            + 'gate passes, post these numbers on #3490.',
        rows: evaluateGates(buildGateWeeks(engaged.rows, inputs.rows), { config, today }),
    };
    const position = sections.indexOf(inputs) + 1;
    return [...sections.slice(0, position), gates, ...sections.slice(position)];
};

// ---------------------------------------------------------------------------
// Pure helpers (unit tested)
// ---------------------------------------------------------------------------

const PII_COLUMN_RE = /(email|phone|username|user_name|firstname|first_name|lastname|last_name|password|token|^id$|userid|user_id)/i;
const EMAIL_VALUE_RE = /[^\s@]+@[^\s@]+\.[^\s@]+/;

/** Throws when a result could carry personal data. Aggregates only, by construction and by check. */
const assertNoPii = (sectionKey, rows) => {
    rows.forEach((row) => {
        Object.entries(row).forEach(([column, value]) => {
            if (PII_COLUMN_RE.test(column)) {
                throw new Error(`[${sectionKey}] refusing to print column "${column}": it looks like an identity field`);
            }
            if (typeof value === 'string' && EMAIL_VALUE_RE.test(value)) {
                throw new Error(`[${sectionKey}] refusing to print a value that looks like an email address`);
            }
        });
    });
    return rows;
};

/** pg returns bigint/numeric as strings; turn the numeric-looking ones back into numbers. */
const normalizeRow = (row) => Object.fromEntries(Object.entries(row).map(([key, value]) => {
    if (typeof value === 'string' && /^-?\d+(\.\d+)?$/.test(value)) {
        return [key, Number(value)];
    }
    return [key, value];
}));

const formatCell = (value) => (value === null || value === undefined ? '-' : String(value));

/** A plain fixed-width table, readable in a terminal and pasteable into a PR. */
const renderTable = (rows) => {
    if (!rows.length) {
        return '(no rows)';
    }
    const columns = Object.keys(rows[0]);
    const widths = columns.map((column) => Math.max(
        column.length,
        ...rows.map((row) => formatCell(row[column]).length),
    ));
    const line = (cells) => cells.map((cell, i) => (i === 0 ? cell.padEnd(widths[i]) : cell.padStart(widths[i]))).join('  ');

    return [
        line(columns),
        line(widths.map((width) => '-'.repeat(width))),
        ...rows.map((row) => line(columns.map((column) => formatCell(row[column])))),
    ].join('\n');
};

/**
 * Postgres cannot infer the type of a parameter the statement never references, so each section
 * gets exactly the parameters it uses: $1 brand, $2 include-internal, $3 days.
 */
const sectionParams = (section, { days, includeInternal = false }) => {
    const params = [BRAND, includeInternal];
    if (section.sql.includes('$3')) {
        params.push(days);
    }
    return params;
};

const renderReport = ({
    generatedAt, days, includeInternal = false, sections,
}) => [
    `Friends with Habits retention report — ${generatedAt} (push window: last ${days} days)`,
    includeInternal
        ? 'INCLUDES superusers, bots and test.local accounts (--include-internal). Aggregates only.'
        : 'Excludes superusers, bots and test.local accounts. Aggregates only.',
    ...sections.map((section) => [
        '',
        section.title,
        ...(section.note ? [section.note] : []),
        renderTable(section.rows),
    ].join('\n')),
].join('\n');

const parseArgs = (argv) => {
    const args = {
        days: 30, json: false, envFile: '', allowWriteCredentials: false, includeInternal: false,
    };
    for (let i = 0; i < argv.length; i += 1) {
        const arg = argv[i];
        if (arg === '--json') {
            args.json = true;
        } else if (arg === '--include-internal') {
            args.includeInternal = true;
        } else if (arg === '--allow-write-credentials') {
            args.allowWriteCredentials = true;
        } else if (arg === '--days') {
            args.days = Number(argv[i += 1]);
        } else if (arg === '--env-file') {
            args.envFile = argv[i += 1] || '';
        } else if (arg === '--help' || arg === '-h') {
            args.help = true;
        } else {
            throw new Error(`Unknown argument: ${arg}`);
        }
    }
    if (!Number.isInteger(args.days) || args.days < 1 || args.days > 365) {
        throw new Error('--days must be an integer between 1 and 365');
    }
    return args;
};

/** KEY=value lines; quotes stripped. Values are never logged. */
const parseEnvFile = (text) => {
    const env = {};
    text.split('\n').forEach((line) => {
        const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
        if (match) {
            env[match[1]] = match[2].replace(/^['"]|['"]$/g, '');
        }
    });
    return env;
};

/**
 * Connection settings: the READ replica by default, the WRITE host only when explicitly allowed.
 * Returns the variable names that are missing rather than a half-built config.
 */
const resolveConnection = (env, { allowWriteCredentials = false } = {}) => {
    const pick = (suffix) => {
        const read = env[`DB_${suffix}_MAIN_READ`];
        if (read) {
            return { value: read, source: 'read' };
        }
        const write = allowWriteCredentials ? env[`DB_${suffix}_MAIN_WRITE`] : undefined;
        return write ? { value: write, source: 'write' } : { value: undefined, source: 'missing' };
    };
    const host = pick('HOST');
    const user = pick('USER');
    const password = pick('PASSWORD');
    const port = pick('PORT');
    const database = env.USERS_SERVICE_DATABASE;
    const missing = [
        !host.value && 'DB_HOST_MAIN_READ',
        !user.value && 'DB_USER_MAIN_READ',
        !password.value && 'DB_PASSWORD_MAIN_READ',
        !database && 'USERS_SERVICE_DATABASE',
    ].filter(Boolean);

    return {
        missing,
        usesWriteCredentials: [host, user, password].some((field) => field.source === 'write'),
        config: {
            host: host.value,
            user: user.value,
            password: password.value,
            port: Number(port.value || 5432),
            database,
            connectionTimeoutMillis: 10000,
            statement_timeout: 60000,
            // Read-only from the first statement, before any of ours runs.
            options: '-c default_transaction_read_only=on',
            application_name: 'therr-retention-report',
        },
    };
};

// ---------------------------------------------------------------------------
// I/O
// ---------------------------------------------------------------------------

const runSections = async (client, { days, includeInternal }) => {
    await client.query('SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY');
    await client.query('BEGIN READ ONLY');
    try {
        const results = [];
        // Sequential on purpose: one transaction, one snapshot-consistent read per section.
        for (const section of SECTIONS) {
            // A failed query aborts the whole transaction, so a table the database does not have yet is
            // checked for rather than caught.
            if (section.requiresTable) {
                // eslint-disable-next-line no-await-in-loop
                const probe = await client.query('SELECT to_regclass($1) IS NOT NULL AS found', [section.requiresTable]);
                if (!probe.rows[0].found) {
                    results.push({
                        key: section.key,
                        title: section.title,
                        note: `Skipped: ${section.requiresTable} does not exist in this database yet.`,
                        rows: [],
                    });
                    continue; // eslint-disable-line no-continue
                }
            }
            const params = sectionParams(section, { days, includeInternal });
            const { rows } = await client.query(section.sql, params); // eslint-disable-line no-await-in-loop
            results.push({
                key: section.key,
                title: section.title,
                note: section.note,
                rows: assertNoPii(section.key, rows.map(normalizeRow)),
            });
        }
        return results;
    } finally {
        await client.query('ROLLBACK');
    }
};

const main = async () => {
    const args = parseArgs(process.argv.slice(2));
    if (args.help) {
        process.stdout.write(`${fs.readFileSync(__filename, 'utf8').split('*/')[0]}*/\n`);
        return;
    }

    const env = { ...process.env };
    if (args.envFile) {
        Object.assign(env, parseEnvFile(fs.readFileSync(path.resolve(args.envFile), 'utf8')));
    }
    const { missing, usesWriteCredentials, config } = resolveConnection(env, args);
    if (missing.length) {
        throw new Error(`Missing env vars: ${missing.join(', ')}. Pass --env-file, or --allow-write-credentials `
            + 'to fall back to the DB_*_MAIN_WRITE variables (the session is read-only either way).');
    }
    if (usesWriteCredentials) {
        process.stderr.write('note: using DB_*_MAIN_WRITE credentials; the session is forced read-only.\n');
    }

    // Resolved from the repo root's node_modules, like the other scripts here. Required lazily:
    // the CI job that runs `test:harness` has no `npm ci`, and the tests load this module.
    const { Client } = require('pg'); // eslint-disable-line global-require
    const client = new Client(config);
    await client.connect();
    try {
        const generatedAt = new Date().toISOString().slice(0, 10);
        const sections = appendGateSection(
            await runSections(client, { days: args.days, includeInternal: args.includeInternal }),
            { today: generatedAt },
        );
        const report = {
            generatedAt,
            days: args.days,
            includeInternal: args.includeInternal,
            sections,
        };
        process.stdout.write(args.json
            ? `${JSON.stringify(report, null, 2)}\n`
            : `${renderReport(report)}\n`);
    } finally {
        await client.end();
    }
};

if (require.main === module) {
    main().catch((error) => {
        process.stderr.write(`retention-report: ${error.message}\n`);
        process.exit(1);
    });
}

module.exports = {
    COHORT_SQL,
    GATE_CONFIG,
    SECTIONS,
    appendGateSection,
    buildGateWeeks,
    completeWeeksSince,
    evaluateGates,
    assertNoPii,
    normalizeRow,
    parseArgs,
    parseEnvFile,
    renderReport,
    renderTable,
    resolveConnection,
    runSections,
    sectionParams,
};
