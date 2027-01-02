-- The 4-weekly notification review (HABITS_NOTIFICATION_VARIETY_PLAN.md § 6). Read-only, aggregates only.
--   npm run db:query -- --file docs/niche-sub-apps/habits/queries/notification_review.sql
--
-- One row per push type and copy variant over the last 28 days, REAL USERS ONLY: the exclusions are
-- COHORT_SQL's in scripts/retention-report/index.js, so keep the two the same.
--
--   sent                  rows the worker delivered to FCM
--   people                distinct recipients. Read this before any rate: 40 sends to 3 people is 3 people
--   tapped / tap_pct      first tap recorded on the row ("openedAt"). Inline sends have no row and are absent
--   checked_in_from_tray  taps on the Check In button, which never open the app
--   acted / acted_pct     a completed check-in within 12 hours after the send. The outcome that matters
--
-- The last 24 hours are left out because taps lag sends.
WITH cohort AS (
    SELECT u.id
    FROM main.users u
    WHERE u."brandVariations" @> '[{"brand": "habits"}]'::jsonb
      AND NOT (
          COALESCE(u."isSuperUser", false)
          OR COALESCE(u."isBot", false)
          OR COALESCE(u."accessLevels" ? 'user.admin.super', false)
          OR COALESCE(u.email, '') ILIKE '%test.local'
      )
),
sends AS (
    SELECT n."userId", n."type", n."sentAt", n."openedAt", n."openAction",
           COALESCE(n."payload"->>'messageVariant', '(default)') AS variant
    FROM main."notificationQueue" n
    JOIN cohort ON cohort.id = n."userId"
    WHERE n."brandVariation" = 'habits'
      AND n."status" = 'sent'
      AND n."sentAt" >= now() - interval '29 days'
      AND n."sentAt" < now() - interval '1 day'
),
scored AS (
    SELECT s.*,
           EXISTS (
               SELECT 1 FROM habits.habit_checkins c
               WHERE c."userId" = s."userId" AND c."status" = 'completed'
                 AND c."completedAt" > s."sentAt" AND c."completedAt" <= s."sentAt" + interval '12 hours'
           ) AS acted
    FROM sends s
)
SELECT CASE WHEN GROUPING("type") = 1 THEN 'ALL' ELSE "type" END AS "type",
       CASE WHEN GROUPING(variant) = 1 THEN '' ELSE variant END AS variant,
       COUNT(*) AS sent,
       COUNT(DISTINCT "userId") AS people,
       COUNT("openedAt") AS tapped,
       ROUND(100.0 * COUNT("openedAt") / NULLIF(COUNT(*), 0), 1) AS tap_pct,
       COUNT(*) FILTER (WHERE "openAction" = 'habit-checkin') AS checked_in_from_tray,
       COUNT(*) FILTER (WHERE acted) AS acted,
       ROUND(100.0 * COUNT(*) FILTER (WHERE acted) / NULLIF(COUNT(*), 0), 1) AS acted_pct
FROM scored
GROUP BY GROUPING SETS (("type", variant), ())
ORDER BY sent DESC, "type", variant
