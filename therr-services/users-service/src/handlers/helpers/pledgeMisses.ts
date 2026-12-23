import { IPledgeMiss } from 'therr-js-utilities/constants';
import logSpan from 'therr-js-utilities/log-or-update-span';
import Store from '../../store';
import { IPledgeMissRow } from '../../store/PledgeMissesStore';
import { addDays, getLocalDate } from '../../utilities/dailyStreak';
import { FALLBACK_TIME_ZONE } from '../../utilities/localReminderSchedule';
import { normalizeDateString } from '../../utilities/streakHelpers';

/**
 * How long a missed week stays on the pact, counted from its Monday. Long enough to answer, short
 * enough that the card fades instead of nagging someone who has decided not to.
 */
export const PLEDGE_MISS_VISIBLE_DAYS = 28;

/** Row to response shape. Leaves out the ids: the caller knows the pact and the member. */
export const toPledgeMiss = (row: IPledgeMissRow): IPledgeMiss => ({
    weekStartDate: normalizeDateString(row.weekStart),
    amount: row.amount,
    charityKey: row.charityKey,
    honouredAt: row.honouredAt ? new Date(row.honouredAt).toISOString() : null,
});

/**
 * Adds the outcome of missed pledge weeks to a pact detail (WORK_IN_PROGRESS § 2.8, #2990):
 *
 *   - `myPledgeMiss`: the viewer's own latest unanswered miss.
 *   - `members[].honouredPledge`: each member's latest week they gave for, which partners see.
 *
 * A partner's unanswered miss is deliberately left out. The app shows partners that someone kept
 * their word, and never that someone has not.
 *
 * Fails open: the pact renders without either field if the read fails, which includes the minutes
 * between a deploy and its migration.
 */
export const withPledgeOutcomes = async (pact: any, viewerUserId: string): Promise<any> => {
    try {
        const sinceDate = addDays(getLocalDate(FALLBACK_TIME_ZONE), -PLEDGE_MISS_VISIBLE_DAYS);
        const misses = await Store.pledgeMisses.getRecentByPact(pact.id, sinceDate);

        // Newest first, so the first match is the latest.
        const mine = misses.find((miss) => miss.userId === viewerUserId && !miss.honouredAt);
        return {
            ...pact,
            myPledgeMiss: mine ? toPledgeMiss(mine) : null,
            members: (pact.members || []).map((member: any) => {
                const honoured = misses.find((miss) => miss.userId === member.userId && miss.honouredAt);
                return { ...member, honouredPledge: honoured ? toPledgeMiss(honoured) : null };
            }),
        };
    } catch (err: any) {
        logSpan({
            level: 'error',
            messageOrigin: 'API_SERVER',
            messages: [err?.message, 'Failed to read pledge misses for a pact'],
            traceArgs: { 'pact.id': pact?.id },
        });
        return pact;
    }
};
