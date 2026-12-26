import KnexBuilder, { Knex } from 'knex';
import { IConnection } from './connection';
import { IHandedOverChallenge, PASS_CHALLENGE_ON_SQL } from './handOverSharedHabitsSql';
import {
    CHALLENGES_TABLE_NAME,
    CHALLENGE_MEMBERS_TABLE_NAME,
    HABIT_CHECKINS_TABLE_NAME,
    HABIT_GOALS_TABLE_NAME,
    USERS_TABLE_NAME,
} from './tableNames';

const knexBuilder: Knex = KnexBuilder({ client: 'pg' });

export type ChallengeStatus = 'active' | 'ended' | 'cancelled';
export type ChallengeMemberStatus = 'active' | 'left';

export interface IChallengeRow {
    id: string;
    creatorUserId: string;
    habitGoalId: string;
    title: string | null;
    joinToken: string;
    startDate: string;
    endDate: string;
    maxMembers: number;
    status: ChallengeStatus;
    createdAt: Date;
    updatedAt: Date;
}

/** A challenge with the goal and creator fields every reader of it renders. */
export interface IChallengeDetailRow extends IChallengeRow {
    goalName: string;
    goalEmoji: string | null;
    goalAmountUnit: string | null;
    /** Null for a social sign-in that never chose a username, or a deactivated account. */
    creatorUserName: string | null;
    /** Null unless the creator's profile is public. */
    creatorFirstName: string | null;
    /** Set when the creator took it over from somebody else, rather than starting it. */
    handedOverAt?: string | null;
    activeMemberCount: number;
}

export interface IChallengeMemberRow {
    id: string;
    challengeId: string;
    userId: string;
    status: ChallengeMemberStatus;
    joinedAt: Date;
    createdAt: Date;
    updatedAt: Date;
}

export interface IChallengeStandingRow {
    userId: string;
    /** Null for a social sign-in that never chose a username. */
    userName: string | null;
    /** Null unless the member's profile is public. */
    firstName: string | null;
    joinedAt: Date;
    /** Distinct days with a completed check-in on the challenge's goal, inside its window. */
    checkinDays: number;
    /** Sum of recorded amounts inside the window; 0 for a yes/no habit. */
    totalAmount: number;
    lastCheckinDate: string | null;
}

export interface ICreateChallengeParams {
    creatorUserId: string;
    habitGoalId: string;
    title?: string | null;
    joinToken: string;
    startDate: string;
    endDate: string;
    maxMembers?: number;
}

// A challenge is readable by anyone holding its link, signed in or not, and is drawn into the
// link's preview image. So a private profile's first name never leaves the database (the
// leaderboard's rule, #3033), and an account its owner deactivated is not shown at all.
const IS_NOT_DEACTIVATED = 'u."settingsIsAccountSoftDeleted" IS NOT TRUE';
const PUBLIC_FIRST_NAME = `CASE WHEN u."settingsIsProfilePublic" AND ${IS_NOT_DEACTIVATED} THEN u."firstName" END`;

// Dates are read back as 'YYYY-MM-DD' strings: node-postgres turns a DATE into a JS Date at
// server-local midnight, which is a different calendar day for every reader west of the server.
const DETAIL_COLUMNS = [
    'c.id',
    'c.creatorUserId',
    'c.habitGoalId',
    'c.title',
    'c.joinToken',
    knexBuilder.raw('to_char(c."startDate", \'YYYY-MM-DD\') as "startDate"'),
    knexBuilder.raw('to_char(c."endDate", \'YYYY-MM-DD\') as "endDate"'),
    'c.maxMembers',
    'c.status',
    'c.createdAt',
    'c.updatedAt',
    // Read through jsonb because new pods run before the migration that adds the column, and a
    // challenge must open in between.
    knexBuilder.raw('to_jsonb(c) ->> \'handedOverAt\' as "handedOverAt"'),
    'g.name as goalName',
    'g.emoji as goalEmoji',
    'g.amountUnit as goalAmountUnit',
    knexBuilder.raw(`CASE WHEN ${IS_NOT_DEACTIVATED} THEN u."userName" END as "creatorUserName"`),
    knexBuilder.raw(`${PUBLIC_FIRST_NAME} as "creatorFirstName"`),
    knexBuilder.raw(`(
        SELECT COUNT(*)::int FROM ${CHALLENGE_MEMBERS_TABLE_NAME} cm
        INNER JOIN ${USERS_TABLE_NAME} mu ON mu.id = cm."userId"
        WHERE cm."challengeId" = c.id AND cm.status = 'active'
            AND mu."settingsIsAccountSoftDeleted" IS NOT TRUE
    ) as "activeMemberCount"`),
];

/**
 * Join-by-link challenges. See migration 20261023000001_habits.challenges.js for why a
 * challenge is its own object rather than a large pact.
 */
export default class ChallengesStore {
    db: IConnection;

    constructor(dbConnection: IConnection) {
        this.db = dbConnection;
    }

    /** Returns the id only; read the challenge back with `getDetailById` for its string dates. */
    create(params: ICreateChallengeParams): Promise<Pick<IChallengeRow, 'id'>> {
        const queryString = knexBuilder
            .insert(params)
            .into(CHALLENGES_TABLE_NAME)
            .returning('id')
            .toString();

        return this.db.write.query(queryString).then((response) => response.rows[0]);
    }

    private getDetail(where: Record<string, string>): Promise<IChallengeDetailRow | undefined> {
        const queryString = knexBuilder
            .select(DETAIL_COLUMNS)
            .from(`${CHALLENGES_TABLE_NAME} as c`)
            .innerJoin(`${HABIT_GOALS_TABLE_NAME} as g`, 'g.id', 'c.habitGoalId')
            .innerJoin(`${USERS_TABLE_NAME} as u`, 'u.id', 'c.creatorUserId')
            .where(where)
            .toString();

        return this.db.read.query(queryString).then((response) => response.rows[0]);
    }

    getDetailById(id: string): Promise<IChallengeDetailRow | undefined> {
        return this.getDetail({ 'c.id': id });
    }

    getDetailByToken(joinToken: string): Promise<IChallengeDetailRow | undefined> {
        return this.getDetail({ 'c.joinToken': joinToken });
    }

    /** Challenges the user is an active member of (including ones they created), newest first. */
    getDetailsForMember(userId: string, limit = 50): Promise<IChallengeDetailRow[]> {
        const queryString = knexBuilder
            .select(DETAIL_COLUMNS)
            .from(`${CHALLENGES_TABLE_NAME} as c`)
            .innerJoin(`${HABIT_GOALS_TABLE_NAME} as g`, 'g.id', 'c.habitGoalId')
            .innerJoin(`${USERS_TABLE_NAME} as u`, 'u.id', 'c.creatorUserId')
            .innerJoin(`${CHALLENGE_MEMBERS_TABLE_NAME} as me`, 'me.challengeId', 'c.id')
            .where('me.userId', userId)
            .andWhere('me.status', 'active')
            .whereNot('c.status', 'cancelled')
            .orderBy('c.startDate', 'desc')
            .limit(limit)
            .toString();

        return this.db.read.query(queryString).then((response) => response.rows);
    }

    /**
     * The running challenge on this habit that the user is already on the board of, created by
     * them or joined from someone's link. Guards *starting* a challenge only: a second board the
     * user starts would split the same friends across two scoreboards counting the same check-ins.
     * Joining from a link is deliberately not guarded (it is the growth action), so a user can
     * still sit on more than one running board for a habit by joining a friend's (#3171).
     */
    getRunningForMemberAndGoal(userId: string, habitGoalId: string, today: string): Promise<IChallengeDetailRow | undefined> {
        const queryString = knexBuilder
            .select(DETAIL_COLUMNS)
            .from(`${CHALLENGES_TABLE_NAME} as c`)
            .innerJoin(`${HABIT_GOALS_TABLE_NAME} as g`, 'g.id', 'c.habitGoalId')
            .innerJoin(`${USERS_TABLE_NAME} as u`, 'u.id', 'c.creatorUserId')
            .innerJoin(`${CHALLENGE_MEMBERS_TABLE_NAME} as me`, 'me.challengeId', 'c.id')
            .where('me.userId', userId)
            .andWhere('me.status', 'active')
            .andWhere('c.habitGoalId', habitGoalId)
            .andWhere('c.status', 'active')
            .andWhere('c.endDate', '>=', today)
            .orderBy('c.startDate', 'desc')
            .limit(1)
            .toString();

        return this.db.read.query(queryString).then((response) => response.rows[0]);
    }

    /** Running challenges this user created — the anti-spam cap reads it. */
    countActiveCreatedBy(creatorUserId: string, today: string): Promise<number> {
        const queryString = knexBuilder
            .from(CHALLENGES_TABLE_NAME)
            .where({ creatorUserId, status: 'active' })
            .andWhere('endDate', '>=', today)
            .count('id as count')
            .toString();

        return this.db.read.query(queryString)
            .then((response) => parseInt(response.rows[0]?.count ?? '0', 10));
    }

    getMember(challengeId: string, userId: string): Promise<IChallengeMemberRow | undefined> {
        const queryString = knexBuilder
            .from(CHALLENGE_MEMBERS_TABLE_NAME)
            .where({ challengeId, userId })
            .toString();

        return this.db.read.query(queryString).then((response) => response.rows[0]);
    }

    /**
     * Add a member, or revive one who left. Returns the row and whether this call is what made
     * them an active member, so a double-tapped join (or a retry) notifies the creator once.
     */
    upsertActiveMember(challengeId: string, userId: string): Promise<{ member: IChallengeMemberRow; wasJustJoined: boolean }> {
        const queryString = knexBuilder.raw(
            `INSERT INTO ${CHALLENGE_MEMBERS_TABLE_NAME} ("challengeId", "userId", status)
            VALUES (?, ?, 'active')
            ON CONFLICT ("challengeId", "userId") DO UPDATE
                SET status = 'active', "joinedAt" = now(), "updatedAt" = now()
                WHERE ${CHALLENGE_MEMBERS_TABLE_NAME}.status <> 'active'
            RETURNING *`,
            [challengeId, userId],
        ).toString();

        return this.db.write.query(queryString).then(async (response) => {
            if (response.rows[0]) {
                return { member: response.rows[0], wasJustJoined: true };
            }
            // Already active: the conditional DO UPDATE wrote nothing and returned nothing.
            const existing = await this.getMember(challengeId, userId);
            return { member: existing as IChallengeMemberRow, wasJustJoined: false };
        });
    }

    setMemberStatus(challengeId: string, userId: string, status: ChallengeMemberStatus) {
        const queryString = knexBuilder
            .update({ status, updatedAt: new Date() })
            .into(CHALLENGE_MEMBERS_TABLE_NAME)
            .where({ challengeId, userId })
            .returning('*')
            .toString();

        return this.db.write.query(queryString).then((response) => response.rows[0]);
    }

    /**
     * A host who took the challenge over (`handedOverAt`) leaves it to the next member. Returns the
     * challenge under its new host, or undefined when nothing was written (see PASS_CHALLENGE_ON_SQL).
     */
    passToNextMember(id: string, leavingHostId: string): Promise<IHandedOverChallenge | undefined> {
        return this.db.write.query(PASS_CHALLENGE_ON_SQL, [id, leavingHostId]).then((response) => response.rows[0]);
    }

    setStatus(id: string, status: ChallengeStatus) {
        const queryString = knexBuilder
            .update({ status, updatedAt: new Date() })
            .into(CHALLENGES_TABLE_NAME)
            .where({ id })
            .returning('*')
            .toString();

        return this.db.write.query(queryString).then((response) => response.rows[0]);
    }

    /**
     * Every active member's tally inside the challenge window, unsorted — ranking is the
     * caller's rule (`utilities/challengeStandings.ts`), not the query's.
     *
     * Counts *distinct days* rather than rows so a check-in edited or re-saved on the same day
     * never counts twice, and reads `scheduledDate`, the user's own calendar day, which is what
     * the window's dates are in. Deactivated accounts are left out, as in `activeMemberCount`.
     */
    getStandings(challenge: Pick<IChallengeRow, 'id' | 'habitGoalId' | 'startDate' | 'endDate'>): Promise<IChallengeStandingRow[]> {
        const queryString = knexBuilder.raw(
            `SELECT
                m."userId",
                u."userName",
                ${PUBLIC_FIRST_NAME} AS "firstName",
                m."joinedAt",
                COUNT(DISTINCT ch."scheduledDate")::int AS "checkinDays",
                COALESCE(SUM(ch."savedAmount"), 0)::float AS "totalAmount",
                to_char(MAX(ch."scheduledDate"), 'YYYY-MM-DD') AS "lastCheckinDate"
            FROM ${CHALLENGE_MEMBERS_TABLE_NAME} m
            INNER JOIN ${USERS_TABLE_NAME} u ON u.id = m."userId"
            LEFT JOIN ${HABIT_CHECKINS_TABLE_NAME} ch
                ON ch."userId" = m."userId"
                AND ch."habitGoalId" = ?
                AND ch.status = 'completed'
                AND ch."scheduledDate" >= ?::date
                AND ch."scheduledDate" <= ?::date
            WHERE m."challengeId" = ? AND m.status = 'active' AND ${IS_NOT_DEACTIVATED}
            GROUP BY m."userId", u.id, m."joinedAt"`,
            [challenge.habitGoalId, challenge.startDate, challenge.endDate, challenge.id],
        ).toString();

        return this.db.read.query(queryString).then((response) => response.rows.map((row: any) => ({
            ...row,
            checkinDays: Number(row.checkinDays) || 0,
            totalAmount: Number(row.totalAmount) || 0,
        })));
    }
}
