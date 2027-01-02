import { isDeepStrictEqual } from 'util';
import KnexBuilder, { Knex } from 'knex';
import { AccessLevels } from 'therr-js-utilities/constants';
import { IConnection } from './connection';
import { CREDIT_INVITES_TO_HOST_SQL, HAND_PACT_TO_MEMBER_SQL, PASS_PACT_ON_SQL } from './handOverSharedHabitsSql';
import {
    PACTS_TABLE_NAME,
    HABIT_GOALS_TABLE_NAME,
    PACT_BUDDY_REQUESTS_TABLE_NAME,
    PACT_JOIN_REQUESTS_TABLE_NAME,
    PACT_MEMBERS_TABLE_NAME,
    USER_HABITS_TABLE_NAME,
    USERS_TABLE_NAME,
} from './tableNames';
import {
    IHabitMatchKey,
    JOINABLE_PACT_STATUSES,
    MAX_OPEN_PACT_MEMBERS,
    OPEN_PACTS_LIST_LIMIT,
} from '../utilities/openPacts';

const knexBuilder: Knex = KnexBuilder({ client: 'pg' });

/** Postgres `undefined_column`: new pods serve traffic before migrations run. */
const PG_UNDEFINED_COLUMN = '42703';

const DEFAULT_PACT_TYPE = 'accountability';
const DEFAULT_PACT_DURATION_DAYS = 30;

/** How long after a pact is created the same request counts as that one sent again (#3773). */
export const RESENT_PACT_WINDOW_MINUTES = 5;

export interface ICreatePactParams {
    creatorUserId: string;
    partnerUserId?: string;
    habitGoalId: string;
    pactType?: string;
    durationDays?: number;
    startDate?: Date;
    endDate?: Date;
    consequenceType?: string;
    consequenceDetails?: object;
    /** The pact this one continues — set only by the renew path. */
    renewedFromPactId?: string;
    /** 1 for a first cycle; the predecessor's value plus one for a renewal. */
    renewalCycleNumber?: number;
    /** Whether people outside the pact may ask to join it. See utilities/openPacts.ts. */
    isOpen?: boolean;
}

/**
 * A renewal that has not been walked away from.
 *
 * `abandoned` is the one status that un-supersedes a predecessor: declining a 1:1 renewal
 * invite abandons it (see handlers/pacts.ts § declinePact), and the cycle it continued must
 * come back into the list with its re-commit CTA rather than staying hidden behind a pact
 * that will never run. Every other status — including `expired`, a cycle that ran and
 * finished — means the predecessor is genuinely history.
 */
const LIVE_SUCCESSOR_STATUSES = ['pending', 'active', 'completed', 'expired'];

/** `hostWarnedAt` says when the host was last quiet, and pact rows are sent to every member. */
const withoutHostWarning = (pact: any) => {
    if (!pact) {
        return pact;
    }
    const { hostWarnedAt, ...rest } = pact;
    return rest;
};

/**
 * `supersededByPactId` — the newest cycle that continues this pact, or null.
 *
 * Derived rather than stored. The forward edge is what the list filter and the "continued
 * as" link both key off, and keeping it as a second column on the parent would mean two
 * writes that can disagree about the same fact — on the very row a concurrent double-tap of
 * re-commit races on. The subquery is index-backed
 * (`idx_pacts_renewed_from_pact_id`) and single-valued, which a LEFT JOIN would not be: a
 * pact whose first renewal was declined and then renewed again has two successor rows, and
 * joining would silently double that pact's row in every list.
 */
const supersededByPactIdSelect = () => knexBuilder.raw(
    `(SELECT successor."id" FROM ${PACTS_TABLE_NAME} AS successor`
    + ` WHERE successor."renewedFromPactId" = ${PACTS_TABLE_NAME}."id"`
    + ` AND successor."status" IN (${LIVE_SUCCESSOR_STATUSES.map(() => '?').join(', ')})`
    + ' ORDER BY successor."createdAt" DESC LIMIT 1) as "supersededByPactId"',
    LIVE_SUCCESSOR_STATUSES,
);

export interface IUpdatePactParams {
    partnerUserId?: string | null;
    status?: string;
    startDate?: Date;
    endDate?: Date;
    consequenceType?: string;
    consequenceDetails?: object;
    endReason?: string;
    winnerId?: string;
    creatorCompletionRate?: number;
    partnerCompletionRate?: number;
    currentPactStreak?: number;
    longestPactStreak?: number;
    lastPactStreakDate?: string;
    isSolo?: boolean;
    isOpen?: boolean;
}

/**
 * One open pact as a prospective member sees it — enough to decide whether to ask, and nothing
 * about the members beyond how many there are. See `getOpenPacts`.
 */
export interface IOpenPactRow {
    id: string;
    status: string;
    habitGoalId: string;
    durationDays: number;
    startDate: Date | null;
    endDate: Date | null;
    createdAt: Date;
    creatorUserId: string;
    creatorUserName: string;
    habitGoalName: string;
    habitGoalEmoji: string | null;
    habitGoalCategory: string | null;
    habitGoalFrequencyType: string | null;
    habitGoalFrequencyCount: number | null;
    memberCount: number;
    /** Every seat is taken. Only ever true when the listing was asked to `includeFull`. */
    isFull: boolean;
    hasPendingJoinRequest: boolean;
}

export interface IGetOpenPactsOptions {
    /**
     * List pacts with no seat left too, after every pact with one. Opt-in, because an installed
     * build that predates `isFull` would offer "Ask to join" on a full pact and meet a 400.
     */
    includeFull?: boolean;
}

/**
 * Someone who may want to join a newly opened pact: they track the same habit, are in no pact on
 * it, and can be pushed to. See `getInterestedUsersForOpenPact`.
 */
export interface IOpenPactProspectRow {
    userId: string;
    settingsLocale: string | null;
    settingsTimezone: string | null;
    settingsQuietHoursStart: string | null;
    settingsQuietHoursEnd: string | null;
    settingsPreferredReminderTime: string | null;
    settingsPreferredEveningReminderTime: string | null;
}

/**
 * One unanswered pact the open-pact suggestion pass may prompt about, with what the prompt needs
 * about its creator. See `getStalePendingForOpenSuggestion`.
 */
export interface IStalePendingPactRow {
    pactId: string;
    creatorUserId: string;
    habitGoalId: string;
    habitGoalName: string;
    templateKey: string | null;
    sourceTemplateKey: string | null;
    userName: string | null;
    firstName: string | null;
    email: string | null;
    isUnclaimed: boolean | null;
    settingsEmailReminders: boolean | null;
    settingsLocale: string | null;
}

// A pact's occupied seats: every member who is in it or has been asked and not yet answered. Left,
// removed and declined members free their seat.
const seatCountSql = () => `(SELECT COUNT(*) FROM ${PACT_MEMBERS_TABLE_NAME} AS seat`
    + ` WHERE seat."pactId" = ${PACTS_TABLE_NAME}."id" AND seat."status" IN ('pending', 'active'))`;

// Members who have joined (accepted) the pact, so an invite can say "3 joined". Pending invitees,
// including the viewer, are not counted.
const activeMemberCountSql = () => `(SELECT COUNT(*) FROM ${PACT_MEMBERS_TABLE_NAME} AS joined`
    + ` WHERE joined."pactId" = ${PACTS_TABLE_NAME}."id" AND joined."status" = 'active')::int`;

// Must stay the SQL twin of `normalizeHabitName` in utilities/openPacts.ts.
const normalizedGoalNameSql = (table: string = HABIT_GOALS_TABLE_NAME) => `LOWER(REGEXP_REPLACE(TRIM(${table}."name"), '\\s+', ' ', 'g'))`;

export default class PactsStore {
    db: IConnection;

    constructor(dbConnection: IConnection) {
        this.db = dbConnection;
    }

    get(conditions: any, orderBy?: string, limit?: number, offset?: number) {
        let queryString = knexBuilder
            .from(PACTS_TABLE_NAME)
            .where(conditions);

        if (orderBy) {
            queryString = queryString.orderBy(orderBy, 'desc');
        }

        if (limit) {
            queryString = queryString.limit(limit);
        }

        if (offset) {
            queryString = queryString.offset(offset);
        }

        return this.db.read.query(queryString.toString())
            .then((response) => response.rows.map(withoutHostWarning));
    }

    getById(id: string) {
        return this.get({ id }).then((results) => results[0]);
    }

    getByIdWithDetails(id: string) {
        const queryString = knexBuilder
            .select([
                `${PACTS_TABLE_NAME}.*`,
                `${HABIT_GOALS_TABLE_NAME}.name as habitGoalName`,
                `${HABIT_GOALS_TABLE_NAME}.emoji as habitGoalEmoji`,
                `${HABIT_GOALS_TABLE_NAME}.category as habitGoalCategory`,
                `${HABIT_GOALS_TABLE_NAME}.frequencyType as habitGoalFrequencyType`,
                `${HABIT_GOALS_TABLE_NAME}.frequencyCount as habitGoalFrequencyCount`,
                // So the pact screen knows to offer an amount field without a goal fetch.
                `${HABIT_GOALS_TABLE_NAME}.amountUnit as habitGoalAmountUnit`,
                supersededByPactIdSelect(),
            ])
            .from(PACTS_TABLE_NAME)
            .leftJoin(HABIT_GOALS_TABLE_NAME, `${PACTS_TABLE_NAME}.habitGoalId`, `${HABIT_GOALS_TABLE_NAME}.id`)
            .where(`${PACTS_TABLE_NAME}.id`, id);

        return this.db.read.query(queryString.toString())
            .then((response) => withoutHostWarning(response.rows[0]));
    }

    /**
     * The pacts a user can see, newest first.
     *
     * `includeSuperseded` defaults to false, which is the whole reason the renewal lineage
     * exists. A renewal is a new row on the same habit goal, so before this the list showed
     * every cycle a user had ever run side by side — and a re-commit read as the app having
     * duplicated the pact rather than continued it. The predecessor is reachable from its
     * successor's "extended from" link instead; pass `includeSuperseded` for the history
     * view that wants the whole chain.
     */
    getByUserId(userId: string, status?: string, limit?: number, offset?: number, includeSuperseded = false) {
        // Membership is the source of truth: a user "is in" a pact if they
        // appear in pact_members. Falls back to creator/partnerUserId on
        // pacts for any historical pact whose member rows are missing.
        let queryString = knexBuilder
            .distinct([
                `${PACTS_TABLE_NAME}.*`,
                `${HABIT_GOALS_TABLE_NAME}.name as habitGoalName`,
                `${HABIT_GOALS_TABLE_NAME}.emoji as habitGoalEmoji`,
                `${HABIT_GOALS_TABLE_NAME}.category as habitGoalCategory`,
                supersededByPactIdSelect(),
            ])
            .from(PACTS_TABLE_NAME)
            .leftJoin(HABIT_GOALS_TABLE_NAME, `${PACTS_TABLE_NAME}.habitGoalId`, `${HABIT_GOALS_TABLE_NAME}.id`)
            .leftJoin(PACT_MEMBERS_TABLE_NAME, function joinMembers() {
                this.on(`${PACT_MEMBERS_TABLE_NAME}.pactId`, '=', `${PACTS_TABLE_NAME}.id`)
                    .andOn(`${PACT_MEMBERS_TABLE_NAME}.userId`, '=', knexBuilder.raw('?', [userId]));
            })
            .where((builder) => {
                builder.where(`${PACTS_TABLE_NAME}.creatorUserId`, userId)
                    .orWhere(`${PACTS_TABLE_NAME}.partnerUserId`, userId)
                    .orWhereNotNull(`${PACT_MEMBERS_TABLE_NAME}.id`);
            })
            // A pact the user left (or was removed from) while it carries on for everyone else
            // is not theirs any more. Listed, it came back with the pact's own status — still
            // `active` — so the app went on showing a pact they had walked out of as running.
            // Once the pact itself has ended it is history, and stays listed: the 1:1 abandoner's
            // own row is `left` too, and their abandoned pact must not vanish from their list.
            // Spelled out rather than `whereNot`, which a missing member row (NULL status) would
            // turn into NULL and drop every legacy pact with no pact_members rows.
            .andWhere((visible) => {
                visible.whereNull(`${PACT_MEMBERS_TABLE_NAME}.id`)
                    .orWhereNotIn(`${PACT_MEMBERS_TABLE_NAME}.status`, ['left', 'removed'])
                    .orWhereNotIn(`${PACTS_TABLE_NAME}.status`, ['pending', 'active']);
            })
            .orderBy(`${PACTS_TABLE_NAME}.createdAt`, 'desc');

        if (status) {
            queryString = queryString.andWhere(`${PACTS_TABLE_NAME}.status`, status);
        }

        // Superseded cycles are excluded here rather than filtered after the read, so
        // `limit`/`offset` page over what the caller actually gets back. Filtering a page
        // afterwards returns short pages and makes "load more" skip rows.
        if (!includeSuperseded) {
            queryString = queryString.andWhereRaw(
                `NOT EXISTS (SELECT 1 FROM ${PACTS_TABLE_NAME} AS successor`
                + ` WHERE successor."renewedFromPactId" = ${PACTS_TABLE_NAME}."id"`
                + ` AND successor."status" IN (${LIVE_SUCCESSOR_STATUSES.map(() => '?').join(', ')}))`,
                LIVE_SUCCESSOR_STATUSES,
            );
        }

        if (limit) {
            queryString = queryString.limit(limit);
        }

        if (offset) {
            queryString = queryString.offset(offset);
        }

        return this.db.read.query(queryString.toString())
            .then((response) => response.rows.map(withoutHostWarning));
    }

    getActivePactsByUserId(userId: string) {
        return this.getByUserId(userId, 'active');
    }

    /**
     * The active pacts a user's check-in on a given habit goal counts toward.
     *
     * Clients log a check-in against a habit goal, never a pact — the pact is
     * a property of the goal — so this is how the check-in flow finds the
     * pacts to credit and the partners to notify. A goal can back more than
     * one active pact (a group pact plus a 1:1, say), hence the plural.
     *
     * Membership is the source of truth, with the same creator/partner
     * fallback as getByUserId — but only for 1:1 pacts that pre-date
     * pact_members and so have no member row to consult. Where a member row
     * does exist it decides on its own, because the creator/partner columns
     * outlive membership: declining an already-active 1:1 pact marks the
     * member `left` while `pacts.partnerUserId` keeps pointing at them, and
     * consulting the column as an alternative would go on crediting their
     * check-ins to the pact they left (and pushing "your partner checked in"
     * to the creator). The join is already scoped to this user, so a null
     * member id means "no row for them", not "no rows at all".
     *
     * Ordered by startDate so callers that must pick a single pact (the
     * singular habit_checkins.pactId column) pick deterministically.
     *
     * "Active" means the cycle is genuinely still running, not merely that the
     * status column says `active`. Nothing closed a finished pact until the
     * habits digest gained its expiry sweep, and even now the sweep runs
     * nightly, so a pact sits `active` for up to a day after its endDate has
     * passed. Without the date predicate that window leaks a finished pact back
     * to every caller: renewal refused it as a still-live cycle, and a check-in
     * logged the morning after a pact ended was attributed to it. The predicate
     * makes the read agree with the state the sweep will put the row in anyway.
     *
     * A null endDate is treated as still running, matching `shouldExpirePact` —
     * an open-ended pact has no cycle to have finished.
     */
    getActiveByUserAndHabitGoal(userId: string, habitGoalId: string) {
        const queryString = knexBuilder
            .distinct(`${PACTS_TABLE_NAME}.*`)
            .from(PACTS_TABLE_NAME)
            .leftJoin(PACT_MEMBERS_TABLE_NAME, function joinMembers() {
                this.on(`${PACT_MEMBERS_TABLE_NAME}.pactId`, '=', `${PACTS_TABLE_NAME}.id`)
                    .andOn(`${PACT_MEMBERS_TABLE_NAME}.userId`, '=', knexBuilder.raw('?', [userId]));
            })
            .where(`${PACTS_TABLE_NAME}.habitGoalId`, habitGoalId)
            .andWhere(`${PACTS_TABLE_NAME}.status`, 'active')
            .andWhere((builder) => {
                builder.where(`${PACT_MEMBERS_TABLE_NAME}.status`, 'active')
                    .orWhere((legacy) => {
                        legacy.whereNull(`${PACT_MEMBERS_TABLE_NAME}.id`)
                            .andWhere((participant) => {
                                participant.where(`${PACTS_TABLE_NAME}.creatorUserId`, userId)
                                    .orWhere(`${PACTS_TABLE_NAME}.partnerUserId`, userId);
                            });
                    });
            })
            .andWhere((builder) => {
                builder.whereNull(`${PACTS_TABLE_NAME}.endDate`)
                    .orWhere(`${PACTS_TABLE_NAME}.endDate`, '>', new Date());
            })
            .orderBy(`${PACTS_TABLE_NAME}.startDate`, 'asc');

        return this.db.read.query(queryString.toString())
            .then((response) => response.rows);
    }

    /**
     * The pacts whose won days protect this person's own streak on a habit: the ones running now and
     * the ones that ended while they were still in them (#3832). A pact that ends, is renewed or
     * continues as a new cycle keeps its won days, so a day it carried goes on counting.
     *
     * Someone who left or was removed is not covered by that pact any more. The member row stays
     * `active` when a pact ends, which is what tells the two apart.
     */
    getCoveringByUserAndHabitGoal(userId: string, habitGoalId: string): Promise<{ id: string; joinedAt: Date | null }[]> {
        const queryString = knexBuilder
            .distinct([`${PACTS_TABLE_NAME}.id`, `${PACT_MEMBERS_TABLE_NAME}.joinedAt`])
            .from(PACTS_TABLE_NAME)
            .leftJoin(PACT_MEMBERS_TABLE_NAME, function joinMembers() {
                this.on(`${PACT_MEMBERS_TABLE_NAME}.pactId`, '=', `${PACTS_TABLE_NAME}.id`)
                    .andOn(`${PACT_MEMBERS_TABLE_NAME}.userId`, '=', knexBuilder.raw('?', [userId]));
            })
            .where(`${PACTS_TABLE_NAME}.habitGoalId`, habitGoalId)
            .andWhereNot(`${PACTS_TABLE_NAME}.status`, 'pending')
            .andWhere((builder) => {
                builder.where(`${PACT_MEMBERS_TABLE_NAME}.status`, 'active')
                    .orWhere((legacy) => {
                        legacy.whereNull(`${PACT_MEMBERS_TABLE_NAME}.id`)
                            .andWhere((participant) => {
                                participant.where(`${PACTS_TABLE_NAME}.creatorUserId`, userId)
                                    .orWhere(`${PACTS_TABLE_NAME}.partnerUserId`, userId);
                            });
                    });
            })
            .toString();

        return this.db.read.query(queryString).then((response) => response.rows);
    }

    /**
     * `getCoveringByUserAndHabitGoal` for many (user, habit goal) pairs in one read, keyed
     * `${userId}:${habitGoalId}`. The two must agree on who is in a pact
     * (tests/integration/liveStreakBatch.integration.test.ts).
     */
    getCoveringByUserHabitPairs(
        pairs: { userId: string; habitGoalId: string }[],
    ): Promise<Record<string, { id: string; joinedAt: Date | string | null }[]>> {
        if (!pairs.length) {
            return Promise.resolve({});
        }

        const values = pairs.map(() => '(?::uuid, ?::uuid)').join(', ');
        const bindings = pairs.flatMap((pair) => [pair.userId, pair.habitGoalId]);
        const queryString = knexBuilder.raw(
            `WITH pairs("userId", "habitGoalId") AS (VALUES ${values})
            SELECT DISTINCT pairs."userId" AS "forUserId", p."habitGoalId", p."id", m."joinedAt"
            FROM pairs
            JOIN ${PACTS_TABLE_NAME} p ON p."habitGoalId" = pairs."habitGoalId"
            LEFT JOIN ${PACT_MEMBERS_TABLE_NAME} m ON m."pactId" = p."id" AND m."userId" = pairs."userId"
            WHERE p."status" <> 'pending'
                AND (m."status" = 'active'
                    OR (m."id" IS NULL AND pairs."userId" IN (p."creatorUserId", p."partnerUserId")))`,
            bindings,
        ).toString();

        return this.db.read.query(queryString).then((response) => response.rows.reduce((acc: Record<string, any[]>, row: any) => {
            const key = `${row.forUserId}:${row.habitGoalId}`;
            acc[key] = acc[key] || [];
            acc[key].push({ id: row.id, joinedAt: row.joinedAt });
            return acc;
        }, {}));
    }

    /**
     * The cycle that already continues `pactId`, if one does.
     *
     * This is the check that makes re-commit idempotent. The "one live pact per habit goal"
     * guard cannot do that job on its own, because a renewal with partners is created
     * `pending` and only activates on the first acceptance — so it is invisible to any
     * predicate keyed on `status = 'active'`, and every further tap on the ended pact's CTA
     * created another parallel pending cycle. Which is exactly what the bug report described:
     * one tap per apparent duplicate.
     *
     * Newest first, and `abandoned` successors are skipped (see LIVE_SUCCESSOR_STATUSES), so
     * a renewal the partner declined leaves the predecessor renewable again.
     */
    getLatestRenewalOf(pactId: string) {
        const queryString = knexBuilder
            .from(PACTS_TABLE_NAME)
            .where('renewedFromPactId', pactId)
            .whereIn('status', LIVE_SUCCESSOR_STATUSES)
            .orderBy('createdAt', 'desc')
            .limit(1);

        return this.db.read.query(queryString.toString())
            .then((response) => withoutHostWarning(response.rows[0]));
    }

    /**
     * Every cycle on a habit goal that has not finished — `pending` invites included.
     *
     * Deliberately separate from `getActiveByUserAndHabitGoal` rather than a flag on it.
     * That method answers "which pacts does this check-in credit", and a pending pact must
     * never be one of them; this one answers "is there already a cycle in flight for this
     * habit", where a pending renewal counts for as much as a running one. Sharing a
     * predicate between the two questions is how one of them ends up wrong.
     */
    getUnfinishedByUserAndHabitGoal(userId: string, habitGoalId: string) {
        const queryString = knexBuilder
            .distinct(`${PACTS_TABLE_NAME}.*`)
            .from(PACTS_TABLE_NAME)
            .leftJoin(PACT_MEMBERS_TABLE_NAME, function joinMembers() {
                this.on(`${PACT_MEMBERS_TABLE_NAME}.pactId`, '=', `${PACTS_TABLE_NAME}.id`)
                    .andOn(`${PACT_MEMBERS_TABLE_NAME}.userId`, '=', knexBuilder.raw('?', [userId]));
            })
            .where(`${PACTS_TABLE_NAME}.habitGoalId`, habitGoalId)
            .whereIn(`${PACTS_TABLE_NAME}.status`, ['pending', 'active'])
            .andWhere((builder) => {
                // Same membership rule as getActiveByUserAndHabitGoal: a member row decides
                // on its own where one exists, and the creator/partner columns are consulted
                // only for 1:1 pacts that pre-date pact_members. A `pending` member row
                // counts here — an unanswered invite is a cycle in flight.
                builder.whereIn(`${PACT_MEMBERS_TABLE_NAME}.status`, ['pending', 'active'])
                    .orWhere((legacy) => {
                        legacy.whereNull(`${PACT_MEMBERS_TABLE_NAME}.id`)
                            .andWhere((participant) => {
                                participant.where(`${PACTS_TABLE_NAME}.creatorUserId`, userId)
                                    .orWhere(`${PACTS_TABLE_NAME}.partnerUserId`, userId);
                            });
                    });
            })
            .andWhere((builder) => {
                builder.whereNull(`${PACTS_TABLE_NAME}.endDate`)
                    .orWhere(`${PACTS_TABLE_NAME}.endDate`, '>', new Date());
            })
            .orderBy(`${PACTS_TABLE_NAME}.createdAt`, 'asc');

        return this.db.read.query(queryString.toString())
            .then((response) => response.rows);
    }

    getPendingInvitesForUser(userId: string) {
        // 1:1 invites match on pacts.partnerUserId; group invites match on a
        // pact_members row with role=partner, status=pending. The pact
        // itself may already be 'active' if another invitee accepted first.
        const queryString = knexBuilder
            .distinct([
                `${PACTS_TABLE_NAME}.*`,
                `${HABIT_GOALS_TABLE_NAME}.name as habitGoalName`,
                `${HABIT_GOALS_TABLE_NAME}.emoji as habitGoalEmoji`,
                // What the invitee is agreeing to, shown on the invite card before they answer (#3461).
                `${HABIT_GOALS_TABLE_NAME}.frequencyType as habitGoalFrequencyType`,
                `${HABIT_GOALS_TABLE_NAME}.frequencyCount as habitGoalFrequencyCount`,
                // A weekday schedule outranks frequencyType (utilities/habitCadence.ts), so the label needs it too.
                `${HABIT_GOALS_TABLE_NAME}.targetDaysOfWeek as habitGoalTargetDaysOfWeek`,
                knexBuilder.raw(`${activeMemberCountSql()} as "activeMemberCount"`),
            ])
            .from(PACTS_TABLE_NAME)
            .leftJoin(HABIT_GOALS_TABLE_NAME, `${PACTS_TABLE_NAME}.habitGoalId`, `${HABIT_GOALS_TABLE_NAME}.id`)
            .leftJoin(PACT_MEMBERS_TABLE_NAME, function joinMembers() {
                this.on(`${PACT_MEMBERS_TABLE_NAME}.pactId`, '=', `${PACTS_TABLE_NAME}.id`)
                    .andOn(`${PACT_MEMBERS_TABLE_NAME}.userId`, '=', knexBuilder.raw('?', [userId]));
            })
            .where((builder) => {
                builder.where((b1) => {
                    // The column can outlive the invite: a decline that leaves the pact to others
                    // closes the member row, and that row decides where one exists.
                    b1.where(`${PACTS_TABLE_NAME}.partnerUserId`, userId)
                        .andWhere(`${PACTS_TABLE_NAME}.status`, 'pending')
                        .andWhere((invite) => {
                            invite.whereNull(`${PACT_MEMBERS_TABLE_NAME}.id`)
                                .orWhere(`${PACT_MEMBERS_TABLE_NAME}.status`, 'pending');
                        });
                }).orWhere((b2) => {
                    b2.where(`${PACT_MEMBERS_TABLE_NAME}.userId`, userId)
                        .andWhere(`${PACT_MEMBERS_TABLE_NAME}.role`, 'partner')
                        .andWhere(`${PACT_MEMBERS_TABLE_NAME}.status`, 'pending')
                        .whereIn(`${PACTS_TABLE_NAME}.status`, ['pending', 'active']);
                });
            })
            .orderBy(`${PACTS_TABLE_NAME}.createdAt`, 'desc');

        return this.db.read.query(queryString.toString())
            .then((response) => response.rows.map(withoutHostWarning));
    }

    getExpiredPacts() {
        const queryString = knexBuilder
            .from(PACTS_TABLE_NAME)
            .where('status', 'active')
            .andWhere('endDate', '<', new Date());

        return this.db.read.query(queryString.toString())
            .then((response) => response.rows);
    }

    /**
     * The pact an identical request created in the last few minutes, if one did (#3773). The app sends
     * the request again when the first answer never reached it.
     *
     * Only an exact match counts: same settings, and the same people still invited or in. Someone who
     * declined is no longer on the pact, so they can be invited again at once. A pact whose first
     * attempt failed before its invites were written doesn't match either, so the retry makes a whole one.
     *
     * A pact made by the buddy search doesn't count: it is waiting for a match, not for an invite.
     *
     * Reads from the primary, because a replica may not have the first pact yet. There is no lock, so
     * two copies that run at the same moment still make two pacts. That is unlikely: the app sends the
     * second one only after the first failed or went unanswered for 25 seconds.
     */
    async getResentPact(params: ICreatePactParams, invitedUserIds: string[]) {
        const candidatesQuery = knexBuilder
            .from(PACTS_TABLE_NAME)
            .where({
                creatorUserId: params.creatorUserId,
                habitGoalId: params.habitGoalId,
                pactType: params.pactType || DEFAULT_PACT_TYPE,
                durationDays: params.durationDays || DEFAULT_PACT_DURATION_DAYS,
            })
            .whereNull('renewedFromPactId')
            .whereIn('status', ['pending', 'active'])
            .where('createdAt', '>', knexBuilder.raw(`NOW() - INTERVAL '${RESENT_PACT_WINDOW_MINUTES} minutes'`))
            .whereNotExists(knexBuilder
                .select(knexBuilder.raw('1'))
                .from(PACT_BUDDY_REQUESTS_TABLE_NAME)
                .whereRaw(`${PACT_BUDDY_REQUESTS_TABLE_NAME}."pactId" = ${PACTS_TABLE_NAME}."id"`))
            .orderBy('createdAt', 'desc')
            .toString();
        const { rows } = await this.db.write.query(candidatesQuery);
        const candidates = rows.filter((pact) => (pact.partnerUserId || null) === (params.partnerUserId || null)
            && (pact.isOpen === true) === (params.isOpen === true)
            && (pact.consequenceType || null) === (params.consequenceType || null)
            && isDeepStrictEqual(pact.consequenceDetails || null, params.consequenceDetails || null));
        if (!candidates.length) {
            return undefined;
        }

        const membersQuery = knexBuilder
            .select(['pactId', 'userId', 'role'])
            .from(PACT_MEMBERS_TABLE_NAME)
            .whereIn('pactId', candidates.map((pact) => pact.id))
            .whereIn('status', ['pending', 'active'])
            .toString();
        const { rows: members } = await this.db.write.query(membersQuery);
        const invited = Array.from(new Set(invitedUserIds)).sort();

        return candidates.find((pact) => {
            const pactMembers = members.filter((member) => member.pactId === pact.id);
            const partners = pactMembers.filter((member) => member.role !== 'creator').map((member) => member.userId).sort();
            return pactMembers.some((member) => member.role === 'creator') && isDeepStrictEqual(partners, invited);
        });
    }

    create(params: ICreatePactParams) {
        const endDate = params.endDate || (params.startDate
            ? new Date(new Date(params.startDate).getTime() + (params.durationDays || 30) * 24 * 60 * 60 * 1000)
            : null);

        const queryString = knexBuilder
            .insert({
                ...params,
                pactType: params.pactType || DEFAULT_PACT_TYPE,
                durationDays: params.durationDays || DEFAULT_PACT_DURATION_DAYS,
                endDate,
                consequenceDetails: params.consequenceDetails ? JSON.stringify(params.consequenceDetails) : null,
            })
            .into(PACTS_TABLE_NAME)
            .returning('*')
            .toString();

        return this.db.write.query(queryString).then((response) => response.rows[0]);
    }

    update(id: string, params: IUpdatePactParams) {
        const modifiedParams: any = { ...params };

        if (params.consequenceDetails) {
            modifiedParams.consequenceDetails = JSON.stringify(params.consequenceDetails);
        }

        const queryString = knexBuilder
            .where({ id })
            .update({
                ...modifiedParams,
                updatedAt: new Date(),
            })
            .into(PACTS_TABLE_NAME)
            .returning('*')
            .toString();

        return this.db.write.query(queryString).then((response) => withoutHostWarning(response.rows[0]));
    }

    /**
     * Ends a pact because its invitee said no. Only from the status the caller read: another person
     * can accept in between, and that pact has started. Undefined when nothing was ended.
     */
    abandonDeclined(id: string, fromStatus: string) {
        const queryString = knexBuilder
            .where({ id, status: fromStatus })
            .update({ status: 'abandoned', endReason: 'abandoned_partner', updatedAt: new Date() })
            .into(PACTS_TABLE_NAME)
            .returning('*')
            .toString();

        return this.db.write.query(queryString).then((response) => withoutHostWarning(response.rows[0]));
    }

    activate(id: string, startDate?: Date) {
        const start = startDate || new Date();
        const pactPromise = this.getById(id);

        return pactPromise.then((pact) => {
            if (!pact) {
                return null;
            }

            const endDate = new Date(start.getTime() + pact.durationDays * 24 * 60 * 60 * 1000);

            return this.update(id, {
                status: 'active',
                startDate: start,
                endDate,
            });
        });
    }

    complete(id: string, winnerId?: string, creatorCompletionRate?: number, partnerCompletionRate?: number) {
        return this.update(id, {
            status: 'completed',
            endReason: 'completed',
            winnerId,
            creatorCompletionRate,
            partnerCompletionRate,
        });
    }

    abandon(id: string, abandoningUserId: string, isCreator: boolean) {
        return this.update(id, {
            status: 'abandoned',
            endReason: isCreator ? 'abandoned_creator' : 'abandoned_partner',
        });
    }

    expire(id: string) {
        return this.update(id, {
            status: 'expired',
            endReason: 'expired',
        });
    }

    /**
     * Write the derived shared-streak counters after a day is credited. Kept separate from the
     * general `update` so the check-in path expresses intent ("advance the pact streak") rather
     * than assembling a column bag, and so a streak write never accidentally rides along with a
     * status/completion update.
     */
    updatePactStreak(
        id: string,
        params: { currentPactStreak: number; longestPactStreak: number; lastPactStreakDate: string },
    ) {
        return this.update(id, params);
    }

    /**
     * Convert an active pact to solo — the last remaining member chose to continue alone. The
     * pact stays `active` with its one member; `isSolo` is what distinguishes it from a group
     * pact still waiting on partners to accept.
     */
    setSolo(id: string) {
        return this.update(id, { isSolo: true });
    }

    setOpen(id: string, isOpen: boolean) {
        return this.update(id, { isOpen });
    }

    /**
     * Open pacts someone outside them could ask to join, optionally only those on the same habit as
     * `matchKey` (see `getHabitMatchKey`). Never the viewer's own, never one they are already in or
     * invited to, never a full or finished one, never one whose creator deleted their account.
     *
     * `hasPendingJoinRequest` is the viewer's own request state, so the list can show "Requested"
     * instead of offering the button twice.
     *
     * Store-review / QA accounts (AccessLevels.TEST_ACCOUNT) and real users are kept apart in both
     * directions: a reviewer's open pact is never offered to a real user, and a reviewer is only
     * offered other test accounts' pacts, so their join request can never land on a stranger.
     *
     * With `includeFull`, a pact with no seat left is listed too (`isFull`), but always after every
     * pact that still has one — it is there so the list does not silently lose a pact someone was
     * looking at, not to compete with the ones they can actually ask to join.
     */
    getOpenPacts(
        viewerUserId: string,
        matchKey?: IHabitMatchKey,
        limit = OPEN_PACTS_LIST_LIMIT,
        viewerIsTestAccount = false,
        { includeFull = false }: IGetOpenPactsOptions = {},
    ): Promise<IOpenPactRow[]> {
        let queryString = knexBuilder
            .select([
                `${PACTS_TABLE_NAME}.id`,
                `${PACTS_TABLE_NAME}.status`,
                `${PACTS_TABLE_NAME}.habitGoalId`,
                `${PACTS_TABLE_NAME}.durationDays`,
                `${PACTS_TABLE_NAME}.startDate`,
                `${PACTS_TABLE_NAME}.endDate`,
                `${PACTS_TABLE_NAME}.createdAt`,
                `${PACTS_TABLE_NAME}.creatorUserId`,
                `${USERS_TABLE_NAME}.userName as creatorUserName`,
                `${HABIT_GOALS_TABLE_NAME}.name as habitGoalName`,
                `${HABIT_GOALS_TABLE_NAME}.emoji as habitGoalEmoji`,
                `${HABIT_GOALS_TABLE_NAME}.category as habitGoalCategory`,
                `${HABIT_GOALS_TABLE_NAME}.frequencyType as habitGoalFrequencyType`,
                `${HABIT_GOALS_TABLE_NAME}.frequencyCount as habitGoalFrequencyCount`,
                knexBuilder.raw(`${seatCountSql()} as "memberCount"`),
                knexBuilder.raw(`(${seatCountSql()} >= ?) as "isFull"`, [MAX_OPEN_PACT_MEMBERS]),
                knexBuilder.raw(
                    `EXISTS (SELECT 1 FROM ${PACT_JOIN_REQUESTS_TABLE_NAME} AS jr`
                    + ` WHERE jr."pactId" = ${PACTS_TABLE_NAME}."id" AND jr."requesterUserId" = ? AND jr."status" = 'pending')`
                    + ' as "hasPendingJoinRequest"',
                    [viewerUserId],
                ),
            ])
            .from(PACTS_TABLE_NAME)
            .innerJoin(HABIT_GOALS_TABLE_NAME, `${PACTS_TABLE_NAME}.habitGoalId`, `${HABIT_GOALS_TABLE_NAME}.id`)
            .innerJoin(USERS_TABLE_NAME, `${PACTS_TABLE_NAME}.creatorUserId`, `${USERS_TABLE_NAME}.id`)
            .where(`${PACTS_TABLE_NAME}.isOpen`, true)
            .whereIn(`${PACTS_TABLE_NAME}.status`, JOINABLE_PACT_STATUSES)
            .andWhere((builder) => {
                builder.whereNull(`${PACTS_TABLE_NAME}.endDate`)
                    .orWhere(`${PACTS_TABLE_NAME}.endDate`, '>', new Date());
            })
            .andWhereNot(`${PACTS_TABLE_NAME}.creatorUserId`, viewerUserId)
            .andWhere((builder) => {
                builder.where(`${USERS_TABLE_NAME}.settingsIsAccountSoftDeleted`, false)
                    .orWhereNull(`${USERS_TABLE_NAME}.settingsIsAccountSoftDeleted`);
            })
            .andWhereRaw(
                `NOT EXISTS (SELECT 1 FROM ${PACT_MEMBERS_TABLE_NAME} AS mine`
                + ` WHERE mine."pactId" = ${PACTS_TABLE_NAME}."id" AND mine."userId" = ? AND mine."status" IN ('pending', 'active'))`,
                [viewerUserId],
            )
            .andWhereRaw(
                `(COALESCE(${USERS_TABLE_NAME}."accessLevels", '[]'::jsonb) @> '["${AccessLevels.TEST_ACCOUNT}"]'::jsonb) = ?`,
                [viewerIsTestAccount],
            );

        if (matchKey) {
            const { templateKey, normalizedName } = matchKey;
            if (!templateKey && !normalizedName) {
                return Promise.resolve([]);
            }
            queryString = queryString.andWhere((builder) => {
                if (templateKey) {
                    builder.where(`${HABIT_GOALS_TABLE_NAME}.templateKey`, templateKey)
                        .orWhere(`${HABIT_GOALS_TABLE_NAME}.sourceTemplateKey`, templateKey);
                }
                if (normalizedName) {
                    builder.orWhereRaw(`${normalizedGoalNameSql()} = ?`, [normalizedName]);
                }
            });
        }

        if (includeFull) {
            // Full pacts last. Ordered here rather than after the fact so the limit keeps the pacts
            // with room, and a page of twenty full pacts can never crowd out one that is joinable.
            queryString = queryString.orderByRaw(`(${seatCountSql()} >= ?) ASC`, [MAX_OPEN_PACT_MEMBERS]);
        } else {
            queryString = queryString.andWhereRaw(`${seatCountSql()} < ?`, [MAX_OPEN_PACT_MEMBERS]);
        }

        queryString = queryString
            .orderBy(`${PACTS_TABLE_NAME}.updatedAt`, 'desc')
            .limit(Math.max(1, Math.min(limit, OPEN_PACTS_LIST_LIMIT)));

        return this.db.read.query(queryString.toString())
            .then((response) => response.rows.map((row: any) => ({
                ...row,
                memberCount: parseInt(row.memberCount ?? '0', 10),
                isFull: !!row.isFull,
                hasPendingJoinRequest: !!row.hasPendingJoinRequest,
            })));
    }

    /**
     * Keeps the people a host invited counting for them once the pact passes on (#3906). A statement
     * of its own, because new pods run before the migration that adds the column, and a pact has to
     * be able to pass on in between.
     */
    private creditInvitesToHost(id: string, hostId: string) {
        return this.db.write.query(CREDIT_INVITES_TO_HOST_SQL, [id, hostId]).catch((err) => {
            if (err?.code !== PG_UNDEFINED_COLUMN) {
                throw err;
            }
        });
    }

    /**
     * Makes `toUserId` the pact's creator — its host, the one who answers join requests. Conditional
     * on `fromUserId` still being the creator, so an overlapping digest run (or anything else that
     * moved the pact first) gets undefined back and hands nothing off twice. `partnerUserId` is the
     * legacy 1:1 column; it is cleared if it named the new host, who cannot be both.
     * Used only by helpers/openPactHandoff.ts.
     */
    async transferCreator(id: string, fromUserId: string, toUserId: string): Promise<any | undefined> {
        await this.creditInvitesToHost(id, fromUserId);

        const queryString = knexBuilder
            .where({ id, creatorUserId: fromUserId })
            .update({
                creatorUserId: toUserId,
                partnerUserId: knexBuilder.raw('CASE WHEN "partnerUserId" = ? THEN NULL ELSE "partnerUserId" END', [toUserId]),
                handedOverAt: new Date(), // keeps them from being rewarded for the former host's invitees
                updatedAt: new Date(),
            })
            .into(PACTS_TABLE_NAME)
            .returning('*')
            .toString();

        return this.db.write.query(queryString).then((response) => response.rows[0]);
    }

    /** Records that the pact's host took it over rather than starting it. See `passToNextMember`. */
    markHandedOver(id: string) {
        // The database's clock, because ReferralRewardsStore compares it with the members' createdAt.
        const queryString = knexBuilder
            .where({ id })
            .update({ handedOverAt: knexBuilder.raw('NOW()') })
            .into(PACTS_TABLE_NAME)
            .toString();

        return this.db.write.query(queryString);
    }

    /**
     * A host who took the pact over (`handedOverAt`) leaves it to the next member. Returns the pact
     * under its new host, or undefined when nothing was written (see PASS_PACT_ON_SQL).
     */
    async passToNextMember(id: string, leavingHostId: string): Promise<any | undefined> {
        await this.creditInvitesToHost(id, leavingHostId);

        return this.db.write.query(PASS_PACT_ON_SQL, [id, leavingHostId]).then((response) => withoutHostWarning(response.rows[0]));
    }

    /**
     * The host hands the pact to a member they chose and stays in it. Returns the pact under its new
     * host, or undefined when nothing was written (see HAND_PACT_TO_MEMBER_SQL).
     */
    handToMember(id: string, hostId: string, memberId: string): Promise<any | undefined> {
        return this.db.write.query(HAND_PACT_TO_MEMBER_SQL, [id, hostId, memberId]).then((response) => withoutHostWarning(response.rows[0]));
    }

    /** Occupied seats on one pact — see `seatCountSql`. Checked again at approval time. */
    countSeats(id: string): Promise<number> {
        const queryString = knexBuilder
            .from(PACT_MEMBERS_TABLE_NAME)
            .where({ pactId: id })
            .whereIn('status', ['pending', 'active'])
            .count('id as count')
            .toString();

        return this.db.read.query(queryString)
            .then((response) => parseInt(response.rows[0]?.count ?? '0', 10));
    }

    /**
     * First-cycle pacts nobody has accepted, created inside the suggestion window, that have not
     * been prompted about yet — the population of the digest's open-pact suggestion pass.
     *
     * `status = 'pending'` already means no invitee accepted (the first acceptance activates the
     * pact); the EXISTS keeps out a pending pact with no invitees left to wait on. Renewals are
     * excluded: their invitees are past partners, a different situation from strangers who never
     * answered.
     */
    getStalePendingForOpenSuggestion(createdBefore: Date, createdAfter: Date, limit: number): Promise<IStalePendingPactRow[]> {
        const queryString = knexBuilder
            .select([
                `${PACTS_TABLE_NAME}.id as pactId`,
                `${PACTS_TABLE_NAME}.creatorUserId`,
                `${PACTS_TABLE_NAME}.habitGoalId`,
                `${HABIT_GOALS_TABLE_NAME}.name as habitGoalName`,
                `${HABIT_GOALS_TABLE_NAME}.templateKey`,
                `${HABIT_GOALS_TABLE_NAME}.sourceTemplateKey`,
                `${USERS_TABLE_NAME}.userName`,
                `${USERS_TABLE_NAME}.firstName`,
                `${USERS_TABLE_NAME}.email`,
                `${USERS_TABLE_NAME}.isUnclaimed`,
                `${USERS_TABLE_NAME}.settingsEmailReminders`,
                `${USERS_TABLE_NAME}.settingsLocale`,
            ])
            .from(PACTS_TABLE_NAME)
            .innerJoin(HABIT_GOALS_TABLE_NAME, `${PACTS_TABLE_NAME}.habitGoalId`, `${HABIT_GOALS_TABLE_NAME}.id`)
            .innerJoin(USERS_TABLE_NAME, `${PACTS_TABLE_NAME}.creatorUserId`, `${USERS_TABLE_NAME}.id`)
            .where(`${PACTS_TABLE_NAME}.status`, 'pending')
            .whereNull(`${PACTS_TABLE_NAME}.renewedFromPactId`)
            .whereNull(`${PACTS_TABLE_NAME}.openSuggestionSentAt`)
            .andWhere(`${PACTS_TABLE_NAME}.createdAt`, '<=', createdBefore)
            .andWhere(`${PACTS_TABLE_NAME}.createdAt`, '>=', createdAfter)
            .andWhere((builder) => {
                builder.where(`${USERS_TABLE_NAME}.settingsIsAccountSoftDeleted`, false)
                    .orWhereNull(`${USERS_TABLE_NAME}.settingsIsAccountSoftDeleted`);
            })
            .andWhereRaw(
                `EXISTS (SELECT 1 FROM ${PACT_MEMBERS_TABLE_NAME} AS invitee`
                + ` WHERE invitee."pactId" = ${PACTS_TABLE_NAME}."id" AND invitee."role" = 'partner' AND invitee."status" = 'pending')`,
            )
            .orderBy(`${PACTS_TABLE_NAME}.createdAt`, 'asc')
            .limit(Math.max(1, limit))
            .toString();

        return this.db.read.query(queryString).then((response) => response.rows);
    }

    /**
     * Claims the once-per-pact open-pact suggestion. Conditional on it being unclaimed, so two
     * overlapping digest runs cannot both send; the loser gets false. Claimed *before* sending —
     * a crash between claim and send costs one suggestion, which is the right way round for a
     * nice-to-have prompt.
     */
    claimOpenSuggestion(id: string): Promise<boolean> {
        const queryString = knexBuilder
            .where({ id })
            .whereNull('openSuggestionSentAt')
            .update({ openSuggestionSentAt: new Date() })
            .into(PACTS_TABLE_NAME)
            .returning('id')
            .toString();

        return this.db.write.query(queryString).then((response) => response.rows.length > 0);
    }

    /**
     * Claims a pact's first opening (see migration 20261113000001). Conditional on it being
     * unclaimed, so a pact toggled closed and open again — or two racing requests — claims once;
     * the loser gets false. Whatever is paid for opening a pact is paid only on a true.
     */
    claimFirstOpen(id: string): Promise<boolean> {
        const queryString = knexBuilder
            .where({ id, isOpen: true })
            .whereNull('firstOpenedAt')
            .update({ firstOpenedAt: new Date() })
            .into(PACTS_TABLE_NAME)
            .returning('id')
            .toString();

        return this.db.write.query(queryString).then((response) => response.rows.length > 0);
    }

    /**
     * People who may want to join a newly opened pact on the habit `matchKey` describes: they
     * actively track the same habit (see `getHabitMatchKey`), and are in no pending or active pact
     * on it — someone who already has partners for this habit is not looking for more. "On it"
     * means any pact whose goal matches the same key, not only one on the very goal row the match
     * came through: a user tracking their own "Morning run" while in a pact on the template one
     * is already partnered for that habit. Never the
     * pact's own members, never a soft-deleted account, never someone who muted habit reminders.
     *
     * Test accounts and real users are kept apart exactly as `getOpenPacts` keeps them, so a store
     * reviewer's pact is never announced to a real user and a real user's never to a reviewer.
     *
     * Most recently started tracking first: the freshest intent is the likeliest to act. Whether
     * they have the Habits app to receive the push is decided by the caller, from the brand-scoped
     * device-token store, which this table may not reference directly.
     */
    getInterestedUsersForOpenPact(
        pactId: string,
        matchKey: IHabitMatchKey,
        isTestAccountPact: boolean,
        limit: number,
    ): Promise<IOpenPactProspectRow[]> {
        const { templateKey, normalizedName } = matchKey;
        if (!templateKey && !normalizedName) {
            return Promise.resolve([]);
        }

        // The same habit match, applied to the goal behind each pact the user is already in.
        const busyGoalMatch: string[] = [`busyPact."habitGoalId" = ${USER_HABITS_TABLE_NAME}."habitGoalId"`];
        const busyGoalBindings: string[] = [];
        if (templateKey) {
            busyGoalMatch.push('busyGoal."templateKey" = ?', 'busyGoal."sourceTemplateKey" = ?');
            busyGoalBindings.push(templateKey, templateKey);
        }
        if (normalizedName) {
            busyGoalMatch.push(`${normalizedGoalNameSql('busyGoal')} = ?`);
            busyGoalBindings.push(normalizedName);
        }

        const queryString = knexBuilder
            .select([
                `${USER_HABITS_TABLE_NAME}.userId`,
                knexBuilder.raw(`MAX(${USER_HABITS_TABLE_NAME}."startedAt") as "lastStartedAt"`),
                `${USERS_TABLE_NAME}.settingsLocale`,
                `${USERS_TABLE_NAME}.settingsTimezone`,
                `${USERS_TABLE_NAME}.settingsQuietHoursStart`,
                `${USERS_TABLE_NAME}.settingsQuietHoursEnd`,
                `${USERS_TABLE_NAME}.settingsPreferredReminderTime`,
                `${USERS_TABLE_NAME}.settingsPreferredEveningReminderTime`,
            ])
            .from(USER_HABITS_TABLE_NAME)
            .innerJoin(HABIT_GOALS_TABLE_NAME, `${USER_HABITS_TABLE_NAME}.habitGoalId`, `${HABIT_GOALS_TABLE_NAME}.id`)
            .innerJoin(USERS_TABLE_NAME, `${USER_HABITS_TABLE_NAME}.userId`, `${USERS_TABLE_NAME}.id`)
            .where(`${USER_HABITS_TABLE_NAME}.status`, 'active')
            .andWhere((builder) => {
                if (templateKey) {
                    builder.where(`${HABIT_GOALS_TABLE_NAME}.templateKey`, templateKey)
                        .orWhere(`${HABIT_GOALS_TABLE_NAME}.sourceTemplateKey`, templateKey);
                }
                if (normalizedName) {
                    builder.orWhereRaw(`${normalizedGoalNameSql()} = ?`, [normalizedName]);
                }
            })
            .andWhere((builder) => {
                builder.where(`${USERS_TABLE_NAME}.settingsIsAccountSoftDeleted`, false)
                    .orWhereNull(`${USERS_TABLE_NAME}.settingsIsAccountSoftDeleted`);
            })
            .andWhere((builder) => {
                builder.where(`${USERS_TABLE_NAME}.settingsPushHabitReminders`, true)
                    .orWhereNull(`${USERS_TABLE_NAME}.settingsPushHabitReminders`);
            })
            .andWhereRaw(
                `NOT EXISTS (SELECT 1 FROM ${PACT_MEMBERS_TABLE_NAME} AS own`
                + ` WHERE own."pactId" = ? AND own."userId" = ${USER_HABITS_TABLE_NAME}."userId")`,
                [pactId],
            )
            .andWhereRaw(
                `NOT EXISTS (SELECT 1 FROM ${PACT_MEMBERS_TABLE_NAME} AS busy`
                + ` INNER JOIN ${PACTS_TABLE_NAME} AS busyPact ON busyPact."id" = busy."pactId"`
                + ` INNER JOIN ${HABIT_GOALS_TABLE_NAME} AS busyGoal ON busyGoal."id" = busyPact."habitGoalId"`
                + ` WHERE busy."userId" = ${USER_HABITS_TABLE_NAME}."userId"`
                + ` AND (${busyGoalMatch.join(' OR ')})`
                + ' AND busy."status" IN (\'pending\', \'active\')'
                + ' AND busyPact."status" IN (\'pending\', \'active\'))',
                busyGoalBindings,
            )
            .andWhereRaw(
                `(COALESCE(${USERS_TABLE_NAME}."accessLevels", '[]'::jsonb) @> '["${AccessLevels.TEST_ACCOUNT}"]'::jsonb) = ?`,
                [isTestAccountPact],
            )
            .groupBy([
                `${USER_HABITS_TABLE_NAME}.userId`,
                `${USERS_TABLE_NAME}.settingsLocale`,
                `${USERS_TABLE_NAME}.settingsTimezone`,
                `${USERS_TABLE_NAME}.settingsQuietHoursStart`,
                `${USERS_TABLE_NAME}.settingsQuietHoursEnd`,
                `${USERS_TABLE_NAME}.settingsPreferredReminderTime`,
                `${USERS_TABLE_NAME}.settingsPreferredEveningReminderTime`,
            ])
            .orderBy('lastStartedAt', 'desc')
            .limit(Math.max(1, limit))
            .toString();

        return this.db.read.query(queryString).then((response) => response.rows);
    }

    delete(id: string, userId: string) {
        // Only allow deletion of pending pacts by creator
        const queryString = knexBuilder
            .where({ id, creatorUserId: userId, status: 'pending' })
            .delete()
            .into(PACTS_TABLE_NAME)
            .returning('*')
            .toString();

        return this.db.write.query(queryString).then((response) => response.rows[0]);
    }
}
