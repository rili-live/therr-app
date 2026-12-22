"""The product-side funnel, read from the users-service Postgres replica.

WHY THIS EXISTS
Google Ads reports what it sold you (impressions, clicks, installs). GA4 reports
what happened on web pages. NEITHER can answer the question the business
actually has, which is whether the users bought with money go on to do the thing
the app is for, and then pay for it. That answer only exists in our own database.

THE JOIN
main."userAcquisition".utmCampaign is written at registration by the client-side
attribution utility in therr-react, from the UTM parameters on the landing URL.
That column IS the campaign spec's tracking.utm_campaign, verbatim. Everything
below groups on it.

  utmCampaign -> userId
    -> habits.pacts + habits.pact_members                      did they activate?
    -> habits.pact_members + main.invites                      did they spread it?
    -> habits.habit_checkins  (userId)                         did they stay?
    -> habits.lifetime_purchases (userId)                      did they pay $20?

THE HOLE YOU MUST KNOW ABOUT
This only covers users who arrived through a WEB page carrying UTMs — the
web_landing arm. A user who installed straight from a Play Store ad has no
userAcquisition row with a campaign, so the app_install arm's users appear here
as "unattributed" and every rate computed for them is wrong, not merely missing.
Closing that needs the Play Install Referrer wired into the Android app; it is
the single highest-value measurement task outstanding and is tracked in
docs/WORK_IN_PROGRESS.md. Until then: the web arm is measured, the app arm is
estimated, and this module refuses to pretend otherwise — see `unattributed` in
the returned payload.

READ-ONLY. Uses the READ replica env vars, issues SELECTs only, and is not
wired to any write path. Do not add one.
"""

from __future__ import annotations

from dataclasses import asdict, dataclass, field
from decimal import Decimal

from therr_ads.reporting import date_range
from therr_ads.settings import ProductDbSettings, SettingsError

# One query, one CTE per funnel stage, grouped by campaign. Written as a single
# statement rather than five round trips so every stage sees exactly the same
# cohort — running them separately lets a signup registered mid-query appear in
# one stage and not another.
FUNNEL_SQL = """
WITH cohort AS (
    SELECT ua."userId",
           COALESCE(NULLIF(ua."utmCampaign", ''), '(unattributed)') AS campaign,
           COALESCE(NULLIF(ua."utmSource",   ''), '(none)')         AS source,
           COALESCE(NULLIF(ua."utmMedium",   ''), '(none)')         AS medium,
           ua."createdAt"
    FROM main."userAcquisition" ua
    WHERE ua."createdAt" >= %(start)s::timestamptz
      AND ua."createdAt" <  (%(end)s::date + INTERVAL '1 day')
      AND (%(brand)s = '' OR ua."brandVariation" = %(brand)s)
),
pacted AS (
    -- Created a pact, or joined one. Read from pact_members because bulk and
    -- group pacts leave pacts."partnerUserId" empty. An invite nobody answered
    -- is a member row too, so a partner counts only once they have joined.
    SELECT c."userId"
    FROM cohort c
    JOIN habits.pacts p ON p."creatorUserId" = c."userId"
    UNION
    SELECT c."userId"
    FROM cohort c
    JOIN habits.pact_members pm ON pm."userId" = c."userId"
    WHERE pm."joinedAt" IS NOT NULL OR pm.status IN ('active', 'completed')
),
invitees AS (
    -- One row per (inviter, invited PERSON), over both ways to invite. Someone
    -- invited to three pacts, or to a pact and by a friend invite, is one person.
    SELECT "userId",
           invitee,
           BOOL_OR(via_pact)    AS via_pact,
           BOOL_OR(is_accepted) AS is_accepted
    FROM (
        SELECT c."userId",
               pm."userId"::text AS invitee,
               TRUE              AS via_pact,
               (pm."joinedAt" IS NOT NULL OR pm.status IN ('active', 'completed')) AS is_accepted
        FROM cohort c
        JOIN habits.pacts p         ON p."creatorUserId" = c."userId"
        JOIN habits.pact_members pm ON pm."pactId" = p.id AND pm.role = 'partner'
        UNION ALL
        SELECT c."userId",
               COALESCE(friend.id::text, LOWER(i.email), i."phoneNumber") AS invitee,
               FALSE                             AS via_pact,
               COALESCE(i."isAccepted", FALSE)   AS is_accepted
        FROM cohort c
        JOIN main.invites i ON i."requestingUserId" = c."userId"
        LEFT JOIN LATERAL (
            SELECT u.id
            FROM main.users u
            WHERE LOWER(u.email) = LOWER(i.email) OR u."phoneNumber" = i."phoneNumber"
            ORDER BY u."createdAt"
            LIMIT 1
        ) friend ON TRUE
        WHERE %(brand)s = '' OR i."brandVariation" = %(brand)s
    ) every_invite
    GROUP BY "userId", invitee
),
invited AS (
    -- pact_invitee_count is the backend's solo-unlock count (users-service
    -- PactMembersStore.countDistinctInvitedByCreator): pact partners in any
    -- state. Friend invites do not unlock anything, so they stay out of it.
    SELECT "userId",
           COUNT(*) FILTER (WHERE via_pact)    AS pact_invitee_count,
           COUNT(*)                            AS invitee_count,
           COUNT(*) FILTER (WHERE is_accepted) AS accepted_count
    FROM invitees
    GROUP BY "userId"
),
checked_in AS (
    SELECT c."userId", COUNT(*) AS checkin_count
    FROM cohort c
    JOIN habits.habit_checkins hc
      ON hc."userId" = c."userId" AND hc.status = 'completed'
    GROUP BY c."userId"
),
paid AS (
    SELECT c."userId", SUM(lp."priceAmountMicros") AS revenue_micros
    FROM cohort c
    JOIN habits.lifetime_purchases lp
      ON lp."userId" = c."userId" AND lp.status = 'active'
    GROUP BY c."userId"
)
SELECT c.campaign,
       c.source,
       c.medium,
       COUNT(*)                                             AS signups,
       COUNT(pacted."userId")                               AS activated,
       COUNT(*) FILTER (WHERE invited.pact_invitee_count >= %(unlock_threshold)s) AS unlocked,
       COALESCE(SUM(invited.invitee_count), 0)              AS invites_sent,
       COALESCE(SUM(invited.accepted_count), 0)             AS invites_accepted,
       COUNT(checked_in."userId")                           AS checked_in,
       COALESCE(SUM(checked_in.checkin_count), 0)           AS checkins,
       COUNT(paid."userId")                                 AS payers,
       COALESCE(SUM(paid.revenue_micros), 0)                AS revenue_micros
FROM cohort c
LEFT JOIN pacted     ON pacted."userId"     = c."userId"
LEFT JOIN invited    ON invited."userId"    = c."userId"
LEFT JOIN checked_in ON checked_in."userId" = c."userId"
LEFT JOIN paid       ON paid."userId"       = c."userId"
GROUP BY c.campaign, c.source, c.medium
ORDER BY signups DESC
"""

# HABITS_SOLO_UNLOCK_INVITE_COUNT default. Solo habit tracking unlocks at three
# distinct people invited to a pact; the same threshold defines "unlocked" here so
# this report and the app agree on what activation means. Paid accounts skip the
# threshold in the app but are not counted as unlocked here: `payers` has them.
DEFAULT_UNLOCK_THRESHOLD = 3


@dataclass
class FunnelRow:
    campaign: str
    source: str
    medium: str
    signups: int = 0
    activated: int = 0
    unlocked: int = 0
    checked_in: int = 0
    checkins: int = 0
    payers: int = 0
    revenue: Decimal = Decimal("0")
    # Distinct people, not invitations. See the `invitees` CTE.
    invites_sent: int = 0
    invites_accepted: int = 0

    @property
    def activation_rate(self) -> Decimal:
        return _rate(self.activated, self.signups)

    @property
    def unlock_rate(self) -> Decimal:
        return _rate(self.unlocked, self.signups)

    @property
    def invite_accept_rate(self) -> Decimal:
        return _rate(self.invites_accepted, self.invites_sent)

    @property
    def viral_coefficient(self) -> Decimal:
        """Accepted invitees per signup (k).

        An upper bound: it includes friends who already had an account, and
        joiners the creator let into an open pact, who are partner rows as well.
        """
        return _rate(self.invites_accepted, self.signups)

    @property
    def retention_proxy(self) -> Decimal:
        """Share of signups with at least one completed check-in.

        A proxy, not retention: it says they used the app once, not that they
        came back. Real retention needs a cohort-by-day query, which is the
        obvious next iteration of this module.
        """
        return _rate(self.checked_in, self.signups)

    @property
    def payer_rate(self) -> Decimal:
        return _rate(self.payers, self.signups)

    @property
    def is_attributed(self) -> bool:
        return self.campaign != "(unattributed)"

    def to_dict(self) -> dict:
        data = {k: (float(v) if isinstance(v, Decimal) else v) for k, v in asdict(self).items()}
        data.update(
            activation_rate=float(self.activation_rate),
            unlock_rate=float(self.unlock_rate),
            invite_accept_rate=float(self.invite_accept_rate),
            viral_coefficient=float(self.viral_coefficient),
            retention_proxy=float(self.retention_proxy),
            payer_rate=float(self.payer_rate),
        )
        return data


@dataclass
class FunnelReport:
    start_date: str
    end_date: str
    rows: list[FunnelRow] = field(default_factory=list)
    notes: list[str] = field(default_factory=list)

    @property
    def attributed(self) -> list[FunnelRow]:
        return [r for r in self.rows if r.is_attributed]

    @property
    def unattributed(self) -> FunnelRow | None:
        for row in self.rows:
            if not row.is_attributed:
                return row
        return None

    def by_campaign(self, campaign: str) -> FunnelRow | None:
        for row in self.rows:
            if row.campaign == campaign:
                return row
        return None

    def to_dict(self) -> dict:
        return {
            "start_date": self.start_date,
            "end_date": self.end_date,
            "rows": [r.to_dict() for r in self.rows],
            "notes": self.notes,
        }


def _rate(numerator, denominator) -> Decimal:
    if not denominator:
        return Decimal("0")
    return (Decimal(numerator) / Decimal(denominator)).quantize(Decimal("0.0001"))


def fetch(
    db: ProductDbSettings,
    days: int = 14,
    unlock_threshold: int = DEFAULT_UNLOCK_THRESHOLD,
) -> FunnelReport:
    start, end = date_range(days)
    report = FunnelReport(start_date=start, end_date=end)

    if not db.enabled:
        report.notes.append(
            "product_db.enabled is false in settings.yaml, so the product funnel was not read. "
            "Ads and GA4 alone cannot tell you whether paid users activate or pay — enable it "
            "against the READ replica to get the half of the picture that matters."
        )
        return report

    try:
        import psycopg
    except ImportError:
        report.notes.append(
            "psycopg is not installed. Uncomment the psycopg line in requirements.txt and reinstall, "
            "or set product_db.enabled: false."
        )
        return report

    try:
        dsn = db.dsn()
    except SettingsError as exc:
        report.notes.append(str(exc))
        return report

    params = {
        "start": start,
        "end": end,
        "brand": db.brand_variation or "",
        "unlock_threshold": unlock_threshold,
    }

    with psycopg.connect(dsn, autocommit=True) as connection:
        # Belt and braces: the credentials should already be read-only, but a
        # read-only session makes an accidental write impossible rather than
        # merely unlikely. Session-level, not SET TRANSACTION: under autocommit
        # each statement is its own transaction, so SET TRANSACTION only ever
        # applied to itself and the query after it ran read-write.
        with connection.cursor() as cursor:
            cursor.execute("SET default_transaction_read_only = on")
            cursor.execute(FUNNEL_SQL, params)
            for record in cursor.fetchall():
                (campaign, source, medium, signups, activated, unlocked,
                 invites_sent, invites_accepted, checked_in, checkins, payers, revenue_micros) = record
                report.rows.append(
                    FunnelRow(
                        campaign=campaign,
                        source=source,
                        medium=medium,
                        signups=int(signups or 0),
                        activated=int(activated or 0),
                        unlocked=int(unlocked or 0),
                        invites_sent=int(invites_sent or 0),
                        invites_accepted=int(invites_accepted or 0),
                        checked_in=int(checked_in or 0),
                        checkins=int(checkins or 0),
                        payers=int(payers or 0),
                        revenue=(Decimal(revenue_micros or 0) / Decimal(1_000_000)).quantize(Decimal("0.01")),
                    )
                )

    unattributed = report.unattributed
    if unattributed and unattributed.signups:
        attributed_total = sum(r.signups for r in report.attributed)
        report.notes.append(
            f"{unattributed.signups} of {unattributed.signups + attributed_total} signups in this window "
            "carry no utmCampaign. Expected sources: organic, in-app invite links, and — critically — "
            "every install driven by the app_install arm, because a Play Store install never touches a "
            "web page that could set a UTM. Do not read this bucket as 'organic growth' while an App "
            "campaign is running."
        )

    return report
