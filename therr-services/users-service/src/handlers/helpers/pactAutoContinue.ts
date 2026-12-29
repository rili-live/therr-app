/**
 * Auto-continue a pact into its next cycle when everyone in it is still showing up (#3271).
 *
 * Every pact ended at day 30. Partner pushes stopped, check-ins stopped crediting the pact, and
 * renewing put the partner back to `pending`, so both had to agree all over again. In production
 * (2026-11-11) 0 of 19 expired pacts were renewed and 0 of 22 paired pacts were still active at
 * week 4: the accountability loop ended without anyone deciding to end it.
 *
 * The rule: a pact the digest is about to expire continues, with every member still **active**,
 * when it has at least two active members and each of them completed at least one check-in on the
 * pact's habit in its final AUTO_CONTINUE_RECENT_DAYS days and still tracks it: someone who archived
 * the habit chose to stop, so the pact is not started again for them (#3742). Anything else ends
 * exactly as before (`pactEnded`, with its one-tap renew offer; renewing brings the habit back). The fixed cycle keeps its landmark — members get a
 * "Cycle N started — leave anytime" push instead of a second invitation to accept.
 *
 * The new cycle is built the way `renewPact` builds one: same habit goal, type, duration and
 * consequence; `renewedFromPactId` and `renewalCycleNumber + 1`; the streak untouched because it is
 * keyed on (user, habit), not on the pact. It starts at the old cycle's `endDate` so a check-in
 * between the end and the digest's run is not left crediting no pact.
 */

import logSpan from 'therr-js-utilities/log-or-update-span';
import Store from '../../store';
import { normalizeDateString } from '../../utilities/streakHelpers';

const MS_PER_DAY = 24 * 60 * 60 * 1000;

/** How far back from the end a member's last check-in may be for the pact to continue. */
export const AUTO_CONTINUE_RECENT_DAYS = 7;

/** A pact needs a partner to be continued "together"; a solo remainder just ends. */
export const AUTO_CONTINUE_MIN_ACTIVE_MEMBERS = 2;

/**
 * Kill switch. Defaults **on**. It stays a flag because it changes what happens to every pact at
 * the end of its cycle; HABIT_PACT_AUTO_CONTINUE_ENABLED=false restores the old "always end".
 */
export const isPactAutoContinueEnabled = (): boolean => process.env.HABIT_PACT_AUTO_CONTINUE_ENABLED !== 'false';

/** The inclusive [start, end] window of habit days the rule reads, as YYYY-MM-DD. */
export const getFinalWindow = (endDate: Date | string): { startDate: string; endDate: string } => {
    const end = new Date(endDate);
    return {
        startDate: normalizeDateString(new Date(end.getTime() - AUTO_CONTINUE_RECENT_DAYS * MS_PER_DAY)),
        endDate: normalizeDateString(end),
    };
};

/**
 * Whether this ending pact should continue. `activeMembers` are its member rows already filtered to
 * `status === 'active'`. Reads two rows per member, so only call it for pacts that are ending.
 */
export const shouldAutoContinuePact = async (pact: any, activeMembers: any[]): Promise<boolean> => {
    if (!isPactAutoContinueEnabled() || !pact?.endDate || !pact?.habitGoalId) {
        return false;
    }
    if (activeMembers.length < AUTO_CONTINUE_MIN_ACTIVE_MEMBERS) {
        return false;
    }

    // Only an archived row stops it. A member with no tracking row at all never archived anything.
    const trackingRows = await Promise.all(activeMembers.map((member) => Store.userHabits
        .getByUserAndHabit(member.userId, pact.habitGoalId)));
    if (trackingRows.some((row) => row?.status === 'archived')) {
        return false;
    }

    const { startDate, endDate } = getFinalWindow(pact.endDate);
    const counts = await Promise.all(activeMembers.map((member) => Store.habitCheckins
        .getCompletedCountForPeriod(member.userId, pact.habitGoalId, startDate, endDate)));

    return counts.every((count) => count > 0);
};

/**
 * Create the next cycle with every active member still active, then expire the old one. Returns the
 * new pact, or null when a successor already exists (a re-run, or a member renewed by hand first) —
 * in that case nothing is created and the caller should not announce a continuation.
 *
 * Successor first, expiry second, as in `renewPact`: a failure between the two leaves the old pact
 * `active` and past its end, so the next run sweeps it again and finds the successor (the digest
 * then ends the old pact quietly — see `getLiveSuccessor`).
 *
 * A failure while building the successor (its members, or activating it) deletes it again before
 * rethrowing. Otherwise a half-built `pending` successor would outlive the run: the digest would
 * end the old pact with a renew offer, and `renewPact` would refuse that renewal because a live
 * successor already exists.
 */
export const autoContinuePact = async (pact: any, activeMembers: any[]): Promise<any | null> => {
    const existing = await Store.pacts.getLatestRenewalOf(pact.id);
    if (existing) {
        return null;
    }

    const memberIds = activeMembers.map((member) => member.userId);
    // The creator stays the creator when still in; otherwise the longest-standing member hosts.
    const creatorUserId = memberIds.includes(pact.creatorUserId) ? pact.creatorUserId : memberIds[0];
    const partnerIds = memberIds.filter((id) => id !== creatorUserId);

    const created = await Store.pacts.create({
        creatorUserId,
        // Keep the 1:1 shape where there is one, exactly as renewPact does.
        partnerUserId: partnerIds.length === 1 ? partnerIds[0] : undefined,
        habitGoalId: pact.habitGoalId,
        pactType: pact.pactType,
        durationDays: pact.durationDays || 30,
        consequenceType: pact.consequenceType,
        consequenceDetails: pact.consequenceDetails,
        renewedFromPactId: pact.id,
        renewalCycleNumber: (pact.renewalCycleNumber || 1) + 1,
        ...(pact.isOpen === true ? { isOpen: true } : {}),
    } as any);

    let activated;
    try {
        // From the start of the cycle, not from this run a few hours later: they were in it all along.
        const joinedAt = new Date(pact.endDate);
        // Set for people invited by a host who has handed the pact over since: they still count for that host.
        const invitedBy = (userId: string) => {
            const { invitedByUserId } = activeMembers.find((member) => member.userId === userId) || {};
            return invitedByUserId ? { invitedByUserId } : {};
        };
        await Store.pactMembers.createBulk([
            {
                pactId: created.id, userId: creatorUserId, role: 'creator', status: 'active', joinedAt, ...invitedBy(creatorUserId),
            },
            ...partnerIds.map((userId) => ({
                pactId: created.id, userId, role: 'partner' as const, status: 'active', joinedAt, ...invitedBy(userId),
            })),
        ]);

        activated = await Store.pacts.activate(created.id, new Date(pact.endDate));
    } catch (err) {
        // Still `pending` (activation is the last write here), so the creator-scoped delete applies;
        // its member rows go with it (pact_members.pactId cascades).
        await Store.pacts.delete(created.id, creatorUserId).catch((deleteErr: any) => {
            logSpan({
                level: 'error',
                messageOrigin: 'API_SERVER',
                messages: [deleteErr?.message, 'Habits digest: failed to roll back a half-built auto-continued pact'],
                traceArgs: { pactId: pact.id, 'successor.id': created.id },
            });
        });
        throw err;
    }

    // The next cycle's host did not start it either, so they can still leave without ending it
    // (abandonPact). After the member rows, so nobody carried over counts as brought in by them.
    if (pact.handedOverAt || creatorUserId !== pact.creatorUserId) {
        await Store.pacts.markHandedOver(created.id).catch((err: any) => {
            logSpan({
                level: 'error',
                messageOrigin: 'API_SERVER',
                messages: [err?.message, 'Habits digest: failed to mark an auto-continued pact as handed over'],
                traceArgs: { pactId: pact.id, 'successor.id': created.id },
            });
        });
    }

    await Store.pacts.expire(pact.id).catch((err: any) => {
        logSpan({
            level: 'error',
            messageOrigin: 'API_SERVER',
            messages: [err?.message, 'Habits digest: failed to expire an auto-continued pact'],
            traceArgs: { pactId: pact.id, 'successor.id': created.id },
        });
    });

    return activated || created;
};

/**
 * The live cycle that already continues this pact (a hand renewal, or an auto-continue from an
 * earlier run whose expiry did not persist), or undefined. When there is one, the pact is history:
 * it should be expired without `pactEnded`, whose renew offer `renewPact` would refuse.
 */
export const getLiveSuccessor = (pactId: string): Promise<any | undefined> => Store.pacts.getLatestRenewalOf(pactId);
