import KnexBuilder, { Knex } from 'knex';
import { IConnection } from './connection';
import { INVITE_SENT_BY_SQL } from './handOverSharedHabitsSql';
import {
    HABIT_CHECKINS_TABLE_NAME,
    HABIT_GOALS_TABLE_NAME,
    ONBOARDING_MESSAGES_TABLE_NAME,
    PACTS_TABLE_NAME,
    PACT_MEMBERS_TABLE_NAME,
    USER_HABITS_TABLE_NAME,
    USERS_TABLE_NAME,
} from './tableNames';
import { USER_DEVICE_TOKENS_TABLE_NAME } from './UserDeviceTokensStore';

const knexBuilder: Knex = KnexBuilder({ client: 'pg' });

export type OnboardingMessageChannel = 'push' | 'email';

/** A Habits account with no habit and no pact, a day or more after it joined. */
export interface INoHabitCandidateRow {
    userId: string;
    email: string | null;
    firstName: string | null;
    userName: string | null;
    isUnclaimed: boolean | null;
    settingsEmailReminders: boolean | null;
    settingsLocale: string | null;
}

/** A first solo habit whose grace week ends soon, with no invite shared yet (#3267). */
export interface ISoloGraceEndingCandidateRow {
    userId: string;
    userHabitId: string;
    habitGoalId: string;
    habitGoalName: string | null;
    soloGraceStartedAt: Date;
    email: string | null;
    firstName: string | null;
    userName: string | null;
    isUnclaimed: boolean | null;
    settingsEmailReminders: boolean | null;
    settingsLocale: string | null;
    accessLevels: string[] | null;
}

/** The claim key for the solo-grace day-6 reminder. Once per grace row, ever, so no date. */
export const soloGraceReminderMessageKey = (userHabitId: string) => `solo-grace:${userHabitId}:d6`;

/** A Habits account eligible for this year's New Year pact push (#3296). */
export interface INewYearPactCandidateRow {
    userId: string;
    settingsPushMarketing: boolean | null;
}

/** A Habits account that has earned the founder offer by checking in, still without a partner. */
export interface IFounderOfferCandidateRow {
    userId: string;
    accessLevels: string[] | null;
    completedCheckins: number;
    settingsPushMarketing: boolean | null;
}

/** An unanswered invite, as the inviter-side resend prompt reads it. */
export interface IUnclaimedSeatRow {
    pactMemberId: string;
    pactId: string;
    creatorUserId: string;
    inviteeUserId: string;
    habitGoalName: string | null;
}

/** An emailed claim-link invite still open, as the seat-expiry reminder reads it. */
export interface IExpiringSeatRow {
    pactMemberId: string;
    pactId: string;
    /** NULL when it is not known who sent it, or they deleted their account. */
    inviterUserId: string | null;
    inviteeUserId: string;
    habitGoalName: string | null;
    claimToken: string;
    claimCode: string | null;
    claimTokenExpiresAt: Date | string;
    email: string | null;
    firstName: string | null;
    isUnclaimed: boolean | null;
    settingsEmailInvites: boolean | null;
    settingsLocale: string | null;
}

/**
 * One user's check-in history and email reach, as the retention messages read them
 * (handlers/helpers/retentionMessaging.ts). Dates are YYYY-MM-DD strings.
 */
export interface IRetentionProfileRow {
    userId: string;
    lastCheckinDate: string | null;
    firstCheckinDate: string | null;
    firstHabitStartedDate: string | null;
    /** Completed (habit, local day) pairs in the Monday–Sunday week of `lastCheckinDate`, through it. */
    lastCheckinWeekCompletions: { habitGoalId: string; localDate: string }[];
    email: string | null;
    firstName: string | null;
    userName: string | null;
    isUnclaimed: boolean | null;
    settingsEmailReminders: boolean | null;
    settingsLocale: string | null;
}

// The brand entry's firstSeenAt, as a timestamp. Guarded by a shape check so one malformed entry
// cannot fail the cast for the whole read. `brand` is bound, never interpolated.
const brandFirstSeenSql = `(SELECT (e->>'firstSeenAt')::timestamptz FROM jsonb_array_elements(u."brandVariations") AS e
    WHERE e->>'brand' = ? AND e->>'firstSeenAt' ~ '^\\d{4}-\\d{2}-\\d{2}' LIMIT 1)`;

const notClaimedSql = (userColumn: string) => `NOT EXISTS (SELECT 1 FROM ${ONBOARDING_MESSAGES_TABLE_NAME} AS o`
    + ` WHERE o."userId" = ${userColumn} AND o."messageKey" = ?)`;

const notClaimedForSeatSql = (userColumn: string, suffix: string) => `NOT EXISTS (SELECT 1 FROM ${ONBOARDING_MESSAGES_TABLE_NAME} AS o`
    + ` WHERE o."userId" = ${userColumn} AND o."messageKey" = 'seat:' || pm."id" || ':${suffix}')`;

/**
 * The Habits onboarding nurture sequence's once-ever ledger and its candidate reads.
 * See migration 20261008000002 for why a ledger, and handlers/helpers/onboardingNurtureDigest.ts
 * for the sequence.
 *
 * Every candidate read leaves out users already claimed for that message, so a capped read is
 * never spent on rows that can never send.
 */
export default class OnboardingMessagesStore {
    db: IConnection;

    constructor(dbConnection: IConnection) {
        this.db = dbConnection;
    }

    /**
     * Claim a message for a user before sending it. False when it was already claimed — by an
     * earlier run, an overlapping one, or a retry — and the caller must then send nothing.
     */
    claim(userId: string, messageKey: string, channel: OnboardingMessageChannel): Promise<boolean> {
        const queryString = knexBuilder.raw(
            `INSERT INTO ${ONBOARDING_MESSAGES_TABLE_NAME} ("userId", "messageKey", "channel")
             VALUES (?::uuid, ?, ?)
             ON CONFLICT ("userId", "messageKey") DO NOTHING
             RETURNING "id"`,
            [userId, messageKey, channel],
        ).toString();

        return this.db.write.query(queryString).then((response) => response.rows.length > 0);
    }

    /**
     * Give back an e-mail claim the caller just won, so a later run can send the message. Only for
     * an e-mail SES refused: see handlers/helpers/sendClaimedEmail.ts.
     */
    releaseEmailClaim(userId: string, messageKey: string): Promise<void> {
        const queryString = knexBuilder(ONBOARDING_MESSAGES_TABLE_NAME)
            .where({ userId, messageKey, channel: 'email' })
            .delete()
            .toString();

        return this.db.write.query(queryString).then(() => undefined);
    }

    /**
     * Check-in history for a batch of users, in one read: last and first completed check-in (on
     * the check-in's own local day where recorded), when their earliest still-active habit began,
     * and the fields the email fallback needs. Users with no row in main.users are simply absent.
     *
     * The digest reads it once per run for everyone it might nudge, so it must stay one query —
     * the per-user aggregates are correlated subqueries over the (userId, …) indexes, not a scan.
     */
    getRetentionProfiles(userIds: string[]): Promise<IRetentionProfileRow[]> {
        if (!userIds.length) {
            return Promise.resolve([]);
        }
        const checkinDaySql = 'COALESCE(c."localDate", c."scheduledDate")';
        const queryString = knexBuilder.raw(
            `SELECT
                u."id" AS "userId",
                hist."lastCheckinDate"::text AS "lastCheckinDate",
                hist."firstCheckinDate"::text AS "firstCheckinDate",
                (SELECT MIN(h."startedAt")::date::text FROM ${USER_HABITS_TABLE_NAME} AS h
                    WHERE h."userId" = u."id" AND h."status" = 'active') AS "firstHabitStartedDate",
                -- What was done in the Monday-Sunday week of the last check-in, through it: a
                -- weekly quota needs it to know whether the rest of that week required anything.
                -- date_trunc('week') is Monday-based, matching getWeekStart.
                COALESCE((
                    SELECT jsonb_agg(DISTINCT jsonb_build_object(
                        'habitGoalId', c."habitGoalId",
                        'localDate', (${checkinDaySql})::date::text
                    ))
                    FROM ${HABIT_CHECKINS_TABLE_NAME} AS c
                    WHERE c."userId" = u."id" AND c."status" = 'completed'
                        AND (${checkinDaySql})::date >= date_trunc('week', hist."lastCheckinDate")::date
                        AND (${checkinDaySql})::date <= hist."lastCheckinDate"::date
                ), '[]'::jsonb) AS "lastCheckinWeekCompletions",
                u."email",
                u."firstName",
                u."userName",
                u."isUnclaimed",
                u."settingsEmailReminders",
                u."settingsLocale"
             FROM ${USERS_TABLE_NAME} AS u
             LEFT JOIN LATERAL (
                SELECT MAX(${checkinDaySql}) AS "lastCheckinDate", MIN(${checkinDaySql}) AS "firstCheckinDate"
                FROM ${HABIT_CHECKINS_TABLE_NAME} AS c
                WHERE c."userId" = u."id" AND c."status" = 'completed'
             ) AS hist ON TRUE
             WHERE u."id" IN (${userIds.map(() => '?::uuid').join(', ')})`,
            userIds,
        ).toString();

        return this.db.read.query(queryString).then((response) => response.rows.map((row: any) => ({
            ...row,
            lastCheckinWeekCompletions: (Array.isArray(row.lastCheckinWeekCompletions) ? row.lastCheckinWeekCompletions : [])
                .map((entry: any) => ({ habitGoalId: String(entry.habitGoalId), localDate: String(entry.localDate).slice(0, 10) })),
            lastCheckinDate: row.lastCheckinDate ? String(row.lastCheckinDate).slice(0, 10) : null,
            firstCheckinDate: row.firstCheckinDate ? String(row.firstCheckinDate).slice(0, 10) : null,
            firstHabitStartedDate: row.firstHabitStartedDate ? String(row.firstHabitStartedDate).slice(0, 10) : null,
        })));
    }

    /**
     * Accounts that joined `brand` inside the window and have neither a tracked habit nor any pact
     * membership — not even an incoming invite, which has its own reminder.
     */
    getNoHabitCandidates(
        brand: string,
        messageKey: string,
        joinedBefore: Date,
        joinedAfter: Date,
        limit: number,
    ): Promise<INoHabitCandidateRow[]> {
        const queryString = knexBuilder
            .select([
                'u.id as userId',
                'u.email',
                'u.firstName',
                'u.userName',
                'u.isUnclaimed',
                'u.settingsEmailReminders',
                'u.settingsLocale',
            ])
            .from(`${USERS_TABLE_NAME} as u`)
            .whereRaw('u."brandVariations" @> ?::jsonb', [JSON.stringify([{ brand }])])
            .andWhereRaw(`${brandFirstSeenSql} BETWEEN ? AND ?`, [brand, joinedAfter, joinedBefore])
            .andWhere((builder) => {
                builder.where('u.isBot', false).orWhereNull('u.isBot');
            })
            .andWhere((builder) => {
                builder.where('u.settingsIsAccountSoftDeleted', false).orWhereNull('u.settingsIsAccountSoftDeleted');
            })
            .andWhereRaw(`NOT EXISTS (SELECT 1 FROM ${USER_HABITS_TABLE_NAME} AS h WHERE h."userId" = u."id")`)
            .andWhereRaw(`NOT EXISTS (SELECT 1 FROM ${PACT_MEMBERS_TABLE_NAME} AS m WHERE m."userId" = u."id")`)
            .andWhereRaw(notClaimedSql('u."id"'), [messageKey])
            .orderBy('u.createdAt', 'asc')
            .limit(Math.max(1, limit))
            .toString();

        return this.db.read.query(queryString).then((response) => response.rows);
    }

    /**
     * Active solo-grace habits whose grace ends between `endsAfter` and `endsBefore` (both computed
     * by the caller from SOLO_GRACE_DAYS), with no shared invite and no day-6 reminder claimed yet.
     * Invites sent and entitlement are judged by the caller per user; a habit now backed by an
     * active pact is left out here, because the grace no longer applies to it.
     */
    getSoloGraceEndingCandidates(
        graceDays: number,
        endsAfter: Date,
        endsBefore: Date,
        limit: number,
    ): Promise<ISoloGraceEndingCandidateRow[]> {
        const endsAtSql = `h."soloGraceStartedAt" + make_interval(days => ${Math.trunc(Number(graceDays))})`;
        const queryString = knexBuilder
            .select([
                'h.userId',
                'h.id as userHabitId',
                'h.habitGoalId',
                'g.name as habitGoalName',
                'h.soloGraceStartedAt',
                'u.email',
                'u.firstName',
                'u.userName',
                'u.isUnclaimed',
                'u.settingsEmailReminders',
                'u.settingsLocale',
                'u.accessLevels',
            ])
            .from(`${USER_HABITS_TABLE_NAME} as h`)
            .innerJoin(`${USERS_TABLE_NAME} as u`, 'u.id', 'h.userId')
            .leftJoin(`${HABIT_GOALS_TABLE_NAME} as g`, 'g.id', 'h.habitGoalId')
            .where('h.status', 'active')
            .whereNotNull('h.soloGraceStartedAt')
            .whereNull('h.soloGraceInviteSharedAt')
            .andWhereRaw(`${endsAtSql} > ? AND ${endsAtSql} <= ?`, [endsAfter, endsBefore])
            .andWhere((builder) => {
                builder.where('u.settingsIsAccountSoftDeleted', false).orWhereNull('u.settingsIsAccountSoftDeleted');
            })
            .andWhereRaw(`NOT EXISTS (SELECT 1 FROM ${PACT_MEMBERS_TABLE_NAME} AS m`
                + ` INNER JOIN ${PACTS_TABLE_NAME} AS p ON p."id" = m."pactId" AND p."status" = 'active'`
                + ' WHERE m."userId" = h."userId" AND m."status" = \'active\' AND p."habitGoalId" = h."habitGoalId")')
            .andWhereRaw(`NOT EXISTS (SELECT 1 FROM ${ONBOARDING_MESSAGES_TABLE_NAME} AS o`
                + ' WHERE o."userId" = h."userId" AND o."messageKey" = \'solo-grace:\' || h."id" || \':d6\')')
            .orderBy('h.soloGraceStartedAt', 'asc')
            .limit(Math.max(1, limit))
            .toString();

        return this.db.read.query(queryString).then((response) => response.rows);
    }

    /**
     * Accounts on `brand` for at least the window, with `minCheckins` or more completed check-ins,
     * and no live partner: no active pact in which someone else is also active. Entitlement is
     * judged by the caller from `accessLevels`, which is where every entitlement check reads it.
     */
    getFounderOfferCandidates(
        brand: string,
        messageKey: string,
        joinedBefore: Date,
        minCheckins: number,
        limit: number,
    ): Promise<IFounderOfferCandidateRow[]> {
        const completedSql = `(SELECT COUNT(*) FROM ${HABIT_CHECKINS_TABLE_NAME} AS c WHERE c."userId" = u."id" AND c."status" = 'completed')`;
        const queryString = knexBuilder
            .select([
                'u.id as userId',
                'u.accessLevels',
                'u.settingsPushMarketing',
                knexBuilder.raw(`${completedSql}::int AS "completedCheckins"`),
            ])
            .from(`${USERS_TABLE_NAME} as u`)
            .whereRaw('u."brandVariations" @> ?::jsonb', [JSON.stringify([{ brand }])])
            .andWhereRaw(`${brandFirstSeenSql} <= ?`, [brand, joinedBefore])
            .andWhere((builder) => {
                builder.where('u.isBot', false).orWhereNull('u.isBot');
            })
            .andWhere((builder) => {
                builder.where('u.settingsIsAccountSoftDeleted', false).orWhereNull('u.settingsIsAccountSoftDeleted');
            })
            .andWhereRaw(`${completedSql} >= ?`, [minCheckins])
            .andWhereRaw(`NOT EXISTS (SELECT 1 FROM ${PACT_MEMBERS_TABLE_NAME} AS mine`
                + ` INNER JOIN ${PACTS_TABLE_NAME} AS p ON p."id" = mine."pactId" AND p."status" = 'active'`
                + ` INNER JOIN ${PACT_MEMBERS_TABLE_NAME} AS other ON other."pactId" = mine."pactId"`
                + ' AND other."userId" <> mine."userId" AND other."status" = \'active\''
                + ' WHERE mine."userId" = u."id" AND mine."status" = \'active\')')
            .andWhereRaw(notClaimedSql('u."id"'), [messageKey])
            .orderBy('u.createdAt', 'asc')
            .limit(Math.max(1, limit))
            .toString();

        return this.db.read.query(queryString).then((response) => response.rows.map((row: any) => ({
            ...row,
            completedCheckins: Number(row.completedCheckins) || 0,
        })));
    }

    /**
     * Everyone enrolled in the brand who has not had this year's New Year pact push (#3296) and can
     * receive it: real, live accounts with a device registered on this brand and neither habit nor
     * marketing pushes switched off. Oldest first.
     *
     * Reach is filtered here, not only in the pass, because the pass leaves an unreachable user
     * unclaimed: had they stayed in this list they would come back on every run, oldest first, and
     * enough of them would fill the row cap and keep newer, reachable accounts from ever being read.
     * The pass still re-checks the same three things against its own reads.
     */
    getNewYearPactCandidates(brand: string, messageKey: string, limit: number): Promise<INewYearPactCandidateRow[]> {
        const queryString = knexBuilder
            .select(['u.id as userId', 'u.settingsPushMarketing'])
            .from(`${USERS_TABLE_NAME} as u`)
            .whereRaw('u."brandVariations" @> ?::jsonb', [JSON.stringify([{ brand }])])
            .andWhere((builder) => {
                builder.where('u.isBot', false).orWhereNull('u.isBot');
            })
            .andWhere((builder) => {
                builder.where('u.settingsIsAccountSoftDeleted', false).orWhereNull('u.settingsIsAccountSoftDeleted');
            })
            .andWhere((builder) => {
                builder.where('u.settingsPushHabitReminders', true).orWhereNull('u.settingsPushHabitReminders');
            })
            .andWhere((builder) => {
                builder.where('u.settingsPushMarketing', true).orWhereNull('u.settingsPushMarketing');
            })
            .whereExists((builder) => {
                builder.select(knexBuilder.raw('1'))
                    .from(`${USER_DEVICE_TOKENS_TABLE_NAME} as t`)
                    .whereRaw('t."userId" = u."id"')
                    .andWhere('t.brandVariation', brand);
            })
            .andWhereRaw(notClaimedSql('u."id"'), [messageKey])
            .orderBy('u.createdAt', 'asc')
            .limit(Math.max(1, limit))
            .toString();

        return this.db.read.query(queryString).then((response) => response.rows);
    }

    /**
     * Invites unanswered inside the window, for the inviter's "they haven't joined yet" prompt.
     * Claimed against the inviter, keyed per seat. Only the pact's host is prompted, and only for
     * invites they sent: not for those that were waiting when the pact passed to them (#3918).
     */
    getUnclaimedSeatsForInviter(
        invitedBefore: Date,
        invitedAfter: Date,
        suffix: string,
        limit: number,
    ): Promise<IUnclaimedSeatRow[]> {
        const queryString = knexBuilder
            .select([
                'pm.id as pactMemberId',
                'pm.pactId',
                'p.creatorUserId',
                'pm.userId as inviteeUserId',
                'g.name as habitGoalName',
            ])
            .from(`${PACT_MEMBERS_TABLE_NAME} as pm`)
            .innerJoin(`${PACTS_TABLE_NAME} as p`, 'p.id', 'pm.pactId')
            .innerJoin(`${HABIT_GOALS_TABLE_NAME} as g`, 'g.id', 'p.habitGoalId')
            .innerJoin(`${USERS_TABLE_NAME} as creator`, 'creator.id', 'p.creatorUserId')
            .where('pm.role', 'partner')
            .andWhere('pm.status', 'pending')
            .whereIn('p.status', ['pending', 'active'])
            .andWhere('pm.invitedAt', '<=', invitedBefore)
            .andWhere('pm.invitedAt', '>=', invitedAfter)
            .andWhere((builder) => {
                builder.where('creator.settingsIsAccountSoftDeleted', false).orWhereNull('creator.settingsIsAccountSoftDeleted');
            })
            .andWhereRaw(`${INVITE_SENT_BY_SQL} = p."creatorUserId"`)
            .andWhereRaw(notClaimedForSeatSql('p."creatorUserId"', suffix))
            .orderBy('pm.invitedAt', 'asc')
            .limit(Math.max(1, limit))
            .toString();

        return this.db.read.query(queryString).then((response) => response.rows);
    }

    /**
     * Emailed claim-link invites — the invitee was not on the app — still open and inside the
     * window. Claimed against the invitee, keyed per seat and reminder (`suffix`).
     */
    getExpiringEmailSeats(
        now: Date,
        invitedBefore: Date,
        invitedAfter: Date,
        suffix: string,
        limit: number,
    ): Promise<IExpiringSeatRow[]> {
        const queryString = knexBuilder
            .select([
                'pm.id as pactMemberId',
                'pm.pactId',
                'inviter.id as inviterUserId',
                'pm.userId as inviteeUserId',
                'g.name as habitGoalName',
                'pm.claimToken',
                'pm.claimCode',
                'pm.claimTokenExpiresAt',
                'invitee.email',
                'invitee.firstName',
                'invitee.isUnclaimed',
                'invitee.settingsEmailInvites',
                'invitee.settingsLocale',
            ])
            .from(`${PACT_MEMBERS_TABLE_NAME} as pm`)
            .innerJoin(`${PACTS_TABLE_NAME} as p`, 'p.id', 'pm.pactId')
            .innerJoin(`${HABIT_GOALS_TABLE_NAME} as g`, 'g.id', 'p.habitGoalId')
            .innerJoin(`${USERS_TABLE_NAME} as invitee`, 'invitee.id', 'pm.userId')
            .joinRaw(`LEFT JOIN ${USERS_TABLE_NAME} AS inviter ON inviter.id = ${INVITE_SENT_BY_SQL}`)
            .where('pm.role', 'partner')
            .andWhere('pm.status', 'pending')
            .andWhere('pm.invitedVia', 'email')
            .whereNotNull('pm.claimToken')
            .andWhere('pm.claimTokenExpiresAt', '>', now)
            .whereIn('p.status', ['pending', 'active'])
            .andWhere('pm.invitedAt', '<=', invitedBefore)
            .andWhere('pm.invitedAt', '>=', invitedAfter)
            .andWhereRaw('invitee."settingsIsAccountSoftDeleted" IS NOT TRUE')
            .andWhereRaw(notClaimedForSeatSql('pm."userId"', suffix))
            .orderBy('pm.invitedAt', 'asc')
            .limit(Math.max(1, limit))
            .toString();

        return this.db.read.query(queryString).then((response) => response.rows);
    }
}
