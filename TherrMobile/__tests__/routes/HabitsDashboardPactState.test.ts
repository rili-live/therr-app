import { it, describe, expect } from '@jest/globals';
import {
    countTodayProgress, getComparedMember, getOtherMemberNames, getRecentlyEndedPact, splitHabitsByPactState,
} from '../../main/routes/Habits/pactState';

/**
 * Habits dashboard pact-state regression tests.
 *
 * The dashboard used to render `habits.habitGoals` with no pact awareness at
 * all, which produced two visible bugs at once:
 *
 *   1. Goals whose pact was still awaiting an invitee's acceptance were shown
 *      with a live "Check In" button, as though the pact had started.
 *   2. Goals joined by accepting someone else's invite never appeared, because
 *      the goal row belongs to the inviter. The pact the user had actually
 *      committed to was the one habit they could not see or check into.
 *
 * `splitHabitsByPactState` is the fix's decision point: it pairs each goal
 * with the state of its pacts so live habits and pending ones render
 * differently. (The companion server fix makes joined goals appear in
 * `habitGoals` in the first place — see HabitGoalsStore.getByUserId.)
 */

const goal = (id: string): any => ({
    id,
    name: `Habit ${id}`,
    goalType: 'build_good',
    frequencyType: 'daily',
    frequencyCount: 1,
    createdByUserId: 'inviter-1',
    isTemplate: false,
    isPublic: false,
    usageCount: 0,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
});

const member = (userId: string, role: string, status: string, firstName?: string, userName?: string): any => ({
    id: `member-${userId}`,
    pactId: 'pact-x',
    userId,
    role,
    status,
    firstName,
    userName,
    totalCheckins: 0,
    completedCheckins: 0,
    currentStreak: 0,
    longestStreak: 0,
});

const pact = (id: string, habitGoalId: string, status: string, members: any[]): any => ({
    id,
    creatorUserId: 'inviter-1',
    habitGoalId,
    pactType: 'accountability',
    status,
    durationDays: 30,
    members,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
});

describe('splitHabitsByPactState', () => {
    it('lists a habit whose pact is active as live', () => {
        const activePact = pact('pact-1', 'goal-1', 'active', [
            member('me', 'creator', 'active'),
            member('friend', 'partner', 'active', 'Dana'),
        ]);

        const { live, pending } = splitHabitsByPactState(
            [goal('goal-1')],
            [activePact],
            [activePact],
            'me',
        );

        expect(pending).toHaveLength(0);
        expect(live).toHaveLength(1);
        expect(live[0].goal.id).toBe('goal-1');
        expect(live[0].partnerNames).toEqual(['Dana']);
        expect(live[0].awaitingPartnerNames).toEqual([]);
    });

    it('lists a habit whose only pact is awaiting acceptance as pending', () => {
        const pendingPact = pact('pact-1', 'goal-1', 'pending', [
            member('me', 'creator', 'active'),
            member('friend', 'partner', 'pending', 'Dana'),
        ]);

        const { live, pending } = splitHabitsByPactState(
            [goal('goal-1')],
            [],
            [pendingPact],
            'me',
        );

        expect(live).toHaveLength(0);
        expect(pending).toHaveLength(1);
        expect(pending[0].awaitingPartnerNames).toEqual(['Dana']);
    });

    // The reported bug: two outstanding invites rendered as checkin-able while
    // the pact the user had accepted was missing entirely.
    it('separates outstanding invites from the pact the user accepted', () => {
        const pendingA = pact('pact-a', 'goal-a', 'pending', [
            member('me', 'creator', 'active'),
            member('friend-a', 'partner', 'pending', 'Dana'),
        ]);
        const pendingB = pact('pact-b', 'goal-b', 'pending', [
            member('me', 'creator', 'active'),
            member('friend-b', 'partner', 'pending', undefined, 'sam99'),
        ]);
        const joined = pact('pact-c', 'goal-c', 'active', [
            member('inviter-1', 'creator', 'active', 'Riley'),
            member('me', 'partner', 'active'),
        ]);

        const { live, pending } = splitHabitsByPactState(
            [goal('goal-a'), goal('goal-b'), goal('goal-c')],
            [joined],
            [pendingA, pendingB, joined],
            'me',
        );

        expect(live.map((h) => h.goal.id)).toEqual(['goal-c']);
        expect(pending.map((h) => h.goal.id)).toEqual(['goal-a', 'goal-b']);
        expect(pending[0].awaitingPartnerNames).toEqual(['Dana']);
        // Falls back to the username when the invitee has no name on file.
        expect(pending[1].awaitingPartnerNames).toEqual(['sam99']);
    });

    it('keeps a habit live once any one of its pacts is active', () => {
        const pendingPact = pact('pact-1', 'goal-1', 'pending', [
            member('me', 'creator', 'active'),
            member('friend-b', 'partner', 'pending', 'Sam'),
        ]);
        const activePact = pact('pact-2', 'goal-1', 'active', [
            member('me', 'creator', 'active'),
            member('friend-a', 'partner', 'active', 'Dana'),
        ]);

        const { live, pending } = splitHabitsByPactState(
            [goal('goal-1')],
            [activePact],
            [pendingPact, activePact],
            'me',
        );

        expect(pending).toHaveLength(0);
        expect(live[0].partnerNames).toEqual(['Dana']);
    });

    // Defensive: never strand a habit behind a pact state we can't see.
    it('treats a habit with no pacts at all as live', () => {
        const { live, pending } = splitHabitsByPactState([goal('goal-1')], [], [], 'me');

        expect(pending).toHaveLength(0);
        expect(live).toHaveLength(1);
        expect(live[0].partnerNames).toEqual([]);
    });

    it('excludes the current user and non-partner roles from partner names', () => {
        const activePact = pact('pact-1', 'goal-1', 'active', [
            member('inviter-1', 'creator', 'active', 'Riley'),
            member('me', 'partner', 'active', 'Me'),
            member('friend', 'partner', 'active', 'Dana'),
        ]);

        const { live } = splitHabitsByPactState([goal('goal-1')], [activePact], [activePact], 'me');

        expect(live[0].partnerNames).toEqual(['Dana']);
    });

    it('does not name partners who have not accepted on an active pact', () => {
        const activePact = pact('pact-1', 'goal-1', 'active', [
            member('me', 'creator', 'active'),
            member('friend-a', 'partner', 'active', 'Dana'),
            member('friend-b', 'partner', 'pending', 'Sam'),
        ]);

        const { live } = splitHabitsByPactState([goal('goal-1')], [activePact], [activePact], 'me');

        expect(live[0].partnerNames).toEqual(['Dana']);
    });

    it('tolerates pacts that arrive without hydrated members', () => {
        const pendingPact = pact('pact-1', 'goal-1', 'pending', undefined as any);

        const { live, pending } = splitHabitsByPactState([goal('goal-1')], [], [pendingPact], 'me');

        expect(live).toHaveLength(0);
        expect(pending[0].awaitingPartnerNames).toEqual([]);
    });

    // The archive escape hatch: an archived habit is muted, so it must leave the
    // active dashboard entirely rather than keep firing its awaiting-partner card.
    const userHabit = (habitGoalId: string, status: string): any => ({
        id: `uh-${habitGoalId}`,
        userId: 'me',
        habitGoalId,
        status,
        startedAt: '2026-01-01T00:00:00.000Z',
        goalName: `Habit ${habitGoalId}`,
        goalType: 'build_good',
        frequencyType: 'daily',
        isSolo: true,
        activePactCount: 0,
        currentStreak: 0,
        longestStreak: 0,
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
    });

    it('drops an archived habit from both lists when the registry is supplied', () => {
        const pendingPact = pact('pact-1', 'goal-1', 'pending', [
            member('me', 'creator', 'active'),
            member('friend', 'partner', 'pending', 'Dana'),
        ]);

        const { live, pending } = splitHabitsByPactState(
            [goal('goal-1')],
            [],
            [pendingPact],
            'me',
            [userHabit('goal-1', 'archived')],
        );

        expect(live).toHaveLength(0);
        expect(pending).toHaveLength(0);
    });

    it('attaches the tracking row to an awaiting-partner entry so the card can act on it', () => {
        const pendingPact = pact('pact-1', 'goal-1', 'pending', [
            member('me', 'creator', 'active'),
            member('friend', 'partner', 'pending', 'Dana'),
        ]);

        const { pending } = splitHabitsByPactState(
            [goal('goal-1')],
            [],
            [pendingPact],
            'me',
            [userHabit('goal-1', 'active')],
        );

        expect(pending).toHaveLength(1);
        expect(pending[0].userHabit?.id).toBe('uh-goal-1');
    });

    it('never makes a habit vanish when its tracking row has not loaded', () => {
        const pendingPact = pact('pact-1', 'goal-1', 'pending', [
            member('me', 'creator', 'active'),
            member('friend', 'partner', 'pending', 'Dana'),
        ]);

        // Registry supplied but empty (e.g. mid-refresh): the goal stays, just
        // without a tracking row on the entry.
        const { pending } = splitHabitsByPactState([goal('goal-1')], [], [pendingPact], 'me', []);

        expect(pending).toHaveLength(1);
        expect(pending[0].userHabit).toBeUndefined();
    });
});

/** The ended-pact renew row on the Habits tab (#3271). */
describe('getRecentlyEndedPact', () => {
    const NOW = new Date('2026-11-30T12:00:00Z');
    const DAY = 24 * 60 * 60 * 1000;
    const endedPact = (overrides: any = {}): any => ({
        id: 'p-1',
        habitGoalId: 'g-1',
        status: 'expired',
        createdAt: '2026-10-01T00:00:00.000Z',
        endDate: new Date(NOW.getTime() - 3 * DAY).toISOString(),
        members: [
            { userId: 'me', role: 'creator', status: 'active', firstName: 'Me' },
            { userId: 'sam', role: 'partner', status: 'active', firstName: 'Sam' },
        ],
        ...overrides,
    });

    it('offers a pact that ended within two weeks', () => {
        expect(getRecentlyEndedPact('g-1', [], [endedPact()], NOW)?.id).toBe('p-1');
        // Still `active` until the nightly sweep, but past its end.
        expect(getRecentlyEndedPact('g-1', [], [endedPact({ status: 'active' })], NOW)?.id).toBe('p-1');
    });

    it('offers nothing once two weeks have passed', () => {
        expect(getRecentlyEndedPact('g-1', [], [endedPact({ endDate: new Date(NOW.getTime() - 15 * DAY).toISOString() })], NOW))
            .toBe(undefined);
    });

    it('offers nothing when a live pact backs the habit, or the cycle was already continued', () => {
        const live = endedPact({ id: 'p-2', status: 'active', endDate: new Date(NOW.getTime() + 20 * DAY).toISOString() });
        expect(getRecentlyEndedPact('g-1', [live], [endedPact()], NOW)).toBe(undefined);
        expect(getRecentlyEndedPact('g-1', [], [endedPact({ supersededByPactId: 'p-2' })], NOW)).toBe(undefined);
    });

    it('offers nothing for an abandoned pact or another habit', () => {
        expect(getRecentlyEndedPact('g-1', [], [endedPact({ status: 'abandoned' })], NOW)).toBe(undefined);
        expect(getRecentlyEndedPact('g-2', [], [endedPact()], NOW)).toBe(undefined);
    });

    it('names everyone but the viewer, whatever their role', () => {
        expect(getOtherMemberNames(endedPact(), 'me')).toEqual(['Sam']);
        expect(getOtherMemberNames(endedPact(), 'sam')).toEqual(['Me']);
    });
});

describe('people who declined or left a running pact', () => {
    const members = [
        member('me', 'creator', 'active', 'Me'),
        member('fiona', 'partner', 'left', 'Fiona'),
        member('george', 'partner', 'pending', 'George'),
        member('rob', 'partner', 'removed', 'Rob'),
    ];

    it('are not named as still invited on the habit card', () => {
        const waiting = pact('pact-1', 'goal-1', 'pending', members);
        const { pending } = splitHabitsByPactState([goal('goal-1')], [], [waiting], 'me');

        expect(pending[0].awaitingPartnerNames).toEqual(['George']);
    });

    it('are not named as partners in the pact list', () => {
        expect(getOtherMemberNames(pact('pact-1', 'goal-1', 'active', members), 'me')).toEqual(['George']);
    });

    it('are not who the progress comparison is with while somebody else is in the pact', () => {
        const [me, fiona, george] = members;
        const joined = { ...george, status: 'active' };

        expect(getComparedMember(pact('pact-1', 'goal-1', 'active', [me, fiona, joined]), 'me')?.userId).toBe('george');
        expect(getComparedMember(pact('pact-1', 'goal-1', 'pending', members), 'me')?.userId).toBe('george');
        expect(getComparedMember(pact('pact-1', 'goal-1', 'abandoned', [me, fiona]), 'me')?.userId).toBe('fiona');
        expect(getComparedMember(undefined, 'me')).toBe(undefined);
    });

    it('are still named once the pact has ended, when everyone may have left', () => {
        expect(getOtherMemberNames(pact('pact-1', 'goal-1', 'abandoned', members), 'me')).toEqual(['Fiona', 'George', 'Rob']);
    });
});

describe('countTodayProgress', () => {
    const liveHabits = [{ goal: { id: 'pull-ups' } }, { goal: { id: 'work-out' } }] as any;

    it('counts a habit once while its optimistic and server check-ins are both in the list', () => {
        // The server sends the day as a full timestamp, so the reducer's upsert does not match the
        // optimistic row until the next refetch.
        const todayCheckins = [
            { habitGoalId: 'pull-ups', status: 'completed', scheduledDate: '2026-12-10T00:00:00.000Z' },
            { habitGoalId: 'pull-ups', status: 'completed', scheduledDate: '2026-12-10' },
        ] as any;

        expect(countTodayProgress(liveHabits, todayCheckins)).toEqual({ done: 1, total: 2 });
    });

    it('ignores skipped check-ins and habits that are not live', () => {
        const todayCheckins = [
            { habitGoalId: 'pull-ups', status: 'skipped' },
            { habitGoalId: 'archived', status: 'completed' },
        ] as any;

        expect(countTodayProgress(liveHabits, todayCheckins)).toEqual({ done: 0, total: 2 });
        expect(countTodayProgress(liveHabits, null)).toEqual({ done: 0, total: 2 });
    });

    describe('habits that owe nothing today (#3425)', () => {
        const daily = { goal: { id: 'daily' }, userHabit: { weekProgress: { urgency: 'required', target: 7 } } };
        const paused = { goal: { id: 'paused' }, userHabit: { pause: { id: 'p-1', pausedOn: '2026-12-01' } } };
        const resting = { goal: { id: 'resting' }, userHabit: { weekProgress: { urgency: 'rest', target: 3 } } };
        const met = { goal: { id: 'met' }, userHabit: { weekProgress: { urgency: 'met', target: 3 } } };
        const flexible = { goal: { id: 'flexible' }, userHabit: { weekProgress: { urgency: 'flexible', target: 3 } } };
        const completed = (id: string) => ({ habitGoalId: id, status: 'completed' });

        it('leaves them out, so the day can be finished', () => {
            const live = [daily, paused, resting, met] as any;

            expect(countTodayProgress(live, [])).toEqual({ done: 0, total: 1 });
            expect(countTodayProgress(live, [completed('daily')] as any)).toEqual({ done: 1, total: 1 });
        });

        it('counts one that is checked in anyway, on both sides', () => {
            const live = [daily, resting] as any;

            expect(countTodayProgress(live, [completed('resting')] as any)).toEqual({ done: 1, total: 2 });
        });

        it('keeps a weekly-count habit that still has check-ins to make', () => {
            expect(countTodayProgress([flexible] as any, [])).toEqual({ done: 0, total: 1 });
        });

        it('is 0 of 0 when every habit is paused or resting', () => {
            expect(countTodayProgress([paused, resting] as any, [])).toEqual({ done: 0, total: 0 });
        });
    });
});
