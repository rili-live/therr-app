import { SocketClientActionTypes } from 'therr-js-utilities/constants';
import reducer from '../habits';
import { HabitsActionTypes } from '../../../types/redux/habits';

describe('habits reducer', () => {
    let initialState: any;

    beforeEach(() => {
        initialState = reducer(undefined, { type: '@@INIT' });
    });

    describe('creating a journal entry', () => {
        const entry = (id: string, body: string) => ({
            id, body, habitGoalId: null, entryDate: '2026-12-26', occurredAt: '2026-12-26T17:00:00.000Z',
        });
        const create = (state: any, data: any) => reducer(state, { type: HabitsActionTypes.CREATE_JOURNAL_ENTRY, data });

        it('puts a new entry on top', () => {
            const state = create(create(initialState, entry('a', 'one')), entry('b', 'one'));
            expect(state.journalFeed.map((item: any) => item.id)).toEqual(['b', 'a']);
        });

        it('lists an entry once when a save tried again answers with one the feed already has (#3818)', () => {
            const loaded = reducer(initialState, {
                type: HabitsActionTypes.GET_JOURNAL_FEED,
                data: { items: [{ ...entry('a', 'one'), type: 'note' }], nextCursor: null, hasMore: false },
            });
            const state = create(loaded, entry('a', 'one, and more'));
            expect(state.journalFeed.map((item: any) => item.body)).toEqual(['one, and more']);
        });
    });

    describe('daily streak isAtStakeToday', () => {
        const summary = (todayStatus: string, isAtStakeToday: boolean) => ({
            currentStreak: 4,
            longestStreak: 9,
            today: '2026-10-01',
            week: [
                {
                    date: '2026-09-30', dow: 2, status: 'upheld', isToday: false,
                },
                {
                    date: '2026-10-01', dow: 3, status: todayStatus, isToday: true,
                },
            ],
            pendingCelebration: null,
            pendingPlacements: [],
            isAtStakeToday,
        });
        // What a check-in response carries: the view, without the summary-only fields.
        const checkinStreak = (todayStatus: string) => {
            const streak: any = summary(todayStatus, false);
            delete streak.isAtStakeToday;
            delete streak.pendingPlacements;
            return streak;
        };

        it('takes the summary value as given', () => {
            const state = reducer(initialState, { type: HabitsActionTypes.GET_DAILY_STREAK, data: summary('pending', true) });
            expect(state.dailyStreak.isAtStakeToday).toBe(true);
        });

        it('clears it when a check-in response shows today upheld', () => {
            const atStake = reducer(initialState, { type: HabitsActionTypes.GET_DAILY_STREAK, data: summary('pending', true) });
            const state = reducer(atStake, { type: HabitsActionTypes.SET_DAILY_STREAK, data: checkinStreak('upheld') });
            expect(state.dailyStreak.isAtStakeToday).toBe(false);
        });

        it('keeps it when the check-in did not settle today, such as a backdated one', () => {
            const atStake = reducer(initialState, { type: HabitsActionTypes.GET_DAILY_STREAK, data: summary('pending', true) });
            const state = reducer(atStake, { type: HabitsActionTypes.SET_DAILY_STREAK, data: checkinStreak('pending') });
            expect(state.dailyStreak.isAtStakeToday).toBe(true);
        });
    });

    it('returns initial state with correct shape', () => {
        expect(Array.from(initialState.habitGoals)).toEqual([]);
        expect(Array.from(initialState.pacts)).toEqual([]);
        expect(Array.from(initialState.checkins)).toEqual([]);
        expect(Array.from(initialState.streaks)).toEqual([]);
        expect(initialState.isLoading).toBe(false);
    });

    // Loading
    it('handles HABITS_LOADING', () => {
        const result = reducer(initialState, { type: HabitsActionTypes.HABITS_LOADING });
        expect(result.isLoading).toBe(true);
    });

    it('handles HABITS_LOADED', () => {
        const loading = reducer(initialState, { type: HabitsActionTypes.HABITS_LOADING });
        const result = reducer(loading, { type: HabitsActionTypes.HABITS_LOADED });
        expect(result.isLoading).toBe(false);
    });

    // Habit Goals
    it('handles GET_USER_HABIT_GOALS', () => {
        const goals = [{ id: 'g1', name: 'Exercise' }];
        const result = reducer(initialState, {
            type: HabitsActionTypes.GET_USER_HABIT_GOALS,
            data: goals,
        });
        expect(result.habitGoals.length).toBe(1);
        expect(result.habitGoals[0].name).toBe('Exercise');
    });

    it('handles GET_USER_HABIT_GOALS with null data', () => {
        const result = reducer(initialState, {
            type: HabitsActionTypes.GET_USER_HABIT_GOALS,
            data: null,
        });
        expect(Array.from(result.habitGoals)).toEqual([]);
    });

    it('handles GET_HABIT_GOAL_TEMPLATES', () => {
        const result = reducer(initialState, {
            type: HabitsActionTypes.GET_HABIT_GOAL_TEMPLATES,
            data: [{ id: 't1', name: 'Template' }],
        });
        expect(result.templates.length).toBe(1);
    });

    it('handles CREATE_HABIT_GOAL by prepending', () => {
        const populated = reducer(initialState, {
            type: HabitsActionTypes.GET_USER_HABIT_GOALS,
            data: [{ id: 'g1' }],
        });
        const result = reducer(populated, {
            type: HabitsActionTypes.CREATE_HABIT_GOAL,
            data: { id: 'g2', name: 'New' },
        });
        expect(result.habitGoals.length).toBe(2);
        expect(result.habitGoals[0].id).toBe('g2');
    });

    it('handles UPDATE_HABIT_GOAL', () => {
        const populated = reducer(initialState, {
            type: HabitsActionTypes.GET_USER_HABIT_GOALS,
            data: [{ id: 'g1', name: 'Original' }],
        });
        const result = reducer(populated, {
            type: HabitsActionTypes.UPDATE_HABIT_GOAL,
            data: { id: 'g1', name: 'Updated' },
        });
        expect(result.habitGoals[0].name).toBe('Updated');
    });

    // Pacts
    it('handles GET_USER_PACTS', () => {
        const result = reducer(initialState, {
            type: HabitsActionTypes.GET_USER_PACTS,
            data: [{ id: 'p1' }],
        });
        expect(result.pacts.length).toBe(1);
    });

    it('handles GET_ACTIVE_PACTS', () => {
        const result = reducer(initialState, {
            type: HabitsActionTypes.GET_ACTIVE_PACTS,
            data: [{ id: 'p1' }],
        });
        expect(result.activePacts.length).toBe(1);
    });

    it('handles GET_PENDING_INVITES', () => {
        const result = reducer(initialState, {
            type: HabitsActionTypes.GET_PENDING_INVITES,
            data: [{ id: 'p1' }],
        });
        expect(result.pendingInvites.length).toBe(1);
    });

    it('handles CREATE_PACT by prepending', () => {
        const result = reducer(initialState, {
            type: HabitsActionTypes.CREATE_PACT,
            data: { id: 'p1', status: 'pending' },
        });
        expect(result.pacts.length).toBe(1);
        expect(result.pacts[0].id).toBe('p1');
    });

    it('does not list a created pact twice when the same request was sent again (#3773)', () => {
        const fetched = reducer(initialState, {
            type: HabitsActionTypes.GET_USER_PACTS,
            data: [{ id: 'p2', status: 'active' }, { id: 'p1', status: 'pending' }],
        });
        const result = reducer(fetched, {
            type: HabitsActionTypes.CREATE_PACT,
            data: { id: 'p1', status: 'pending' },
        });
        expect(result.pacts.map((p: any) => p.id)).toEqual(['p1', 'p2']);
    });

    // RENEW_PACT, not CREATE_PACT. A renewal is a new pact on the same habit goal, so
    // prepending it and leaving the cycle it continued in place is what made a re-commit
    // look like the app had duplicated the pact — with the old cycle still offering its
    // re-commit button.
    describe('RENEW_PACT', () => {
        const withPacts = (pacts: any[]) => reducer(reducer(undefined, { type: '@@INIT' }), {
            type: HabitsActionTypes.GET_USER_PACTS,
            data: pacts,
        });

        it('replaces the cycle it continues rather than joining it', () => {
            const result = reducer(withPacts([{ id: 'p1', status: 'expired' }]), {
                type: HabitsActionTypes.RENEW_PACT,
                data: { id: 'p2', status: 'pending', renewedFromPactId: 'p1' },
            });

            expect(result.pacts.length).toBe(1);
            expect(result.pacts[0].id).toBe('p2');
        });

        // Renewal is idempotent server-side: a second tap answers 200 with the successor
        // that already exists. Unshifting that would put one pact in the list twice, which
        // is the same symptom by another route.
        it('does not add the renewal twice when it is already in state', () => {
            const state = withPacts([{ id: 'p2', status: 'pending', renewedFromPactId: 'p1' }]);
            const result = reducer(state, {
                type: HabitsActionTypes.RENEW_PACT,
                data: {
                    id: 'p2', status: 'pending', renewedFromPactId: 'p1', durationDays: 30,
                },
            });

            expect(result.pacts.length).toBe(1);
            expect(result.pacts[0].durationDays).toBe(30);
        });

        it('drops a superseded cycle still sitting in activePacts unswept', () => {
            const state = reducer(withPacts([{ id: 'p1', status: 'active' }]), {
                type: HabitsActionTypes.GET_ACTIVE_PACTS,
                data: [{ id: 'p1', status: 'active' }],
            });
            const result = reducer(state, {
                type: HabitsActionTypes.RENEW_PACT,
                data: { id: 'p2', status: 'pending', renewedFromPactId: 'p1' },
            });

            expect(result.activePacts.length).toBe(0);
            expect(result.pacts.map((p) => p.id)).toEqual(['p2']);
        });

        // A renewal with nobody left to invite activates immediately, so it is
        // checkin-able now; a pending one joins activePacts through ACCEPT_PACT.
        it('puts an immediately-active renewal into activePacts', () => {
            const result = reducer(withPacts([{ id: 'p1', status: 'expired' }]), {
                type: HabitsActionTypes.RENEW_PACT,
                data: { id: 'p2', status: 'active', renewedFromPactId: 'p1' },
            });

            expect(result.activePacts.map((p) => p.id)).toEqual(['p2']);
        });

        it('leaves state alone when the payload carries no pact', () => {
            const state = withPacts([{ id: 'p1', status: 'expired' }]);
            const result = reducer(state, { type: HabitsActionTypes.RENEW_PACT, data: undefined });

            expect(result.pacts.map((p) => p.id)).toEqual(['p1']);
        });
    });

    it('handles ACCEPT_PACT (moves from pending to active)', () => {
        const withPending = reducer(initialState, {
            type: HabitsActionTypes.GET_PENDING_INVITES,
            data: [{ id: 'p1', status: 'pending' }],
        });
        const withPacts = reducer(withPending, {
            type: HabitsActionTypes.GET_USER_PACTS,
            data: [{ id: 'p1', status: 'pending' }],
        });
        const result = reducer(withPacts, {
            type: HabitsActionTypes.ACCEPT_PACT,
            data: { id: 'p1', status: 'active' },
        });
        expect(result.pendingInvites.length).toBe(0);
        expect(result.activePacts.length).toBe(1);
        expect(result.pacts[0].status).toBe('active');
    });

    it('handles DECLINE_PACT', () => {
        const withPending = reducer(initialState, {
            type: HabitsActionTypes.GET_PENDING_INVITES,
            data: [{ id: 'p1' }, { id: 'p2' }],
        });
        const result = reducer(withPending, {
            type: HabitsActionTypes.DECLINE_PACT,
            data: { id: 'p1' },
        });
        expect(result.pendingInvites.length).toBe(1);
        expect(result.pendingInvites[0].id).toBe('p2');
    });

    it('handles ABANDON_PACT', () => {
        const populated = reducer(initialState, {
            type: HabitsActionTypes.GET_ACTIVE_PACTS,
            data: [{ id: 'p1' }],
        });
        const withPacts = reducer(populated, {
            type: HabitsActionTypes.GET_USER_PACTS,
            data: [{ id: 'p1', status: 'active' }],
        });
        const result = reducer(withPacts, {
            type: HabitsActionTypes.ABANDON_PACT,
            data: { id: 'p1', status: 'abandoned' },
        });
        expect(result.activePacts.length).toBe(0);
        expect(result.pacts[0].status).toBe('abandoned');
    });

    it('drops a group pact the user left from every list, since it is still running without them', () => {
        const populated = reducer(initialState, {
            type: HabitsActionTypes.GET_ACTIVE_PACTS,
            data: [{ id: 'p1' }, { id: 'p2' }],
        });
        const withPacts = reducer(populated, {
            type: HabitsActionTypes.GET_USER_PACTS,
            data: [{ id: 'p1', status: 'active' }, { id: 'p2', status: 'active' }],
        });
        // A member leaving answers with the pact as it stands for everyone else: active.
        const result = reducer(withPacts, {
            type: HabitsActionTypes.ABANDON_PACT,
            data: { id: 'p1', status: 'active' },
        });
        expect(result.activePacts.map((p: any) => p.id)).toEqual(['p2']);
        expect(result.pacts.map((p: any) => p.id)).toEqual(['p2']);
    });

    describe('CHEER_PACT_MEMBER', () => {
        it('marks only that member as cheered today', () => {
            const withPacts = reducer(initialState, {
                type: HabitsActionTypes.GET_USER_PACTS,
                data: [{ id: 'p1', members: [{ userId: 'u1', cheeredToday: false }, { userId: 'u2', cheeredToday: false }] }],
            });
            const result = reducer(withPacts, {
                type: HabitsActionTypes.CHEER_PACT_MEMBER,
                data: { pactId: 'p1', userId: 'u2' },
            });
            expect(result.pacts[0].members?.map((m) => m.cheeredToday)).toEqual([false, true]);
        });
    });

    describe('SET_PACT_OPEN', () => {
        it('patches the flag in every list holding the pact, keeping its members', () => {
            const withPacts = reducer(initialState, {
                type: HabitsActionTypes.GET_USER_PACTS,
                data: [{ id: 'p1', members: [{ userId: 'me' }] }, { id: 'p2' }],
            });
            const populated = reducer(withPacts, {
                type: HabitsActionTypes.GET_ACTIVE_PACTS,
                data: [{ id: 'p1', members: [{ userId: 'me' }] }],
            });
            const result = reducer(populated, {
                type: HabitsActionTypes.SET_PACT_OPEN,
                data: { pactId: 'p1', isOpen: true },
            });
            expect(result.pacts[0].isOpen).toBe(true);
            expect(result.pacts[0].members).toHaveLength(1);
            expect(result.pacts[1].isOpen).toBeUndefined();
            expect(result.activePacts[0].isOpen).toBe(true);
        });
    });

    describe('SET_PACT_MEMBER_PLEDGE', () => {
        const pledge = { amount: 5, charityKey: 'give_directly', pledgedAt: '2026-09-29T12:00:00.000Z' };
        const members = () => [{ userId: 'me', pledge: null }, { userId: 'partner', pledge: null }];

        it('patches only the caller\'s member row, in every list holding the pact', () => {
            const withPacts = reducer(initialState, {
                type: HabitsActionTypes.GET_USER_PACTS,
                data: [{ id: 'p1', members: members() }, { id: 'p2', members: members() }],
            });
            const populated = reducer(withPacts, {
                type: HabitsActionTypes.GET_ACTIVE_PACTS,
                data: [{ id: 'p1', members: members() }],
            });
            const result = reducer(populated, {
                type: HabitsActionTypes.SET_PACT_MEMBER_PLEDGE,
                data: { pactId: 'p1', userId: 'me', pledge },
            });
            expect(result.pacts[0].members[0].pledge).toEqual(pledge);
            expect(result.pacts[0].members[1].pledge).toBeNull();
            expect(result.pacts[1].members[0].pledge).toBeNull();
            expect(result.activePacts[0].members[0].pledge).toEqual(pledge);
        });

        it('clears a pledge', () => {
            const withPledge = reducer(initialState, {
                type: HabitsActionTypes.GET_USER_PACTS,
                data: [{ id: 'p1', members: [{ userId: 'me', pledge }] }],
            });
            const result = reducer(withPledge, {
                type: HabitsActionTypes.SET_PACT_MEMBER_PLEDGE,
                data: { pactId: 'p1', userId: 'me', pledge: null },
            });
            expect(result.pacts[0].members[0].pledge).toBeNull();
        });

        it('ignores a pact that is not in state, or one with no members loaded', () => {
            const populated = reducer(initialState, {
                type: HabitsActionTypes.GET_USER_PACTS,
                data: [{ id: 'p1' }],
            });
            const result = reducer(populated, {
                type: HabitsActionTypes.SET_PACT_MEMBER_PLEDGE,
                data: { pactId: 'p1', userId: 'me', pledge },
            });
            expect(result.pacts[0].members).toBeUndefined();
            expect(reducer(populated, {
                type: HabitsActionTypes.SET_PACT_MEMBER_PLEDGE,
                data: { pactId: 'missing', userId: 'me', pledge },
            }).pacts).toEqual(populated.pacts);
        });
    });

    describe('HONOUR_PACT_PLEDGE', () => {
        const openMiss = {
            weekStartDate: '2026-12-14', amount: 5, charityKey: 'wwf', honouredAt: null,
        };
        const honoured = { ...openMiss, honouredAt: '2026-12-22T12:00:00.000Z' };
        const withPact = () => reducer(initialState, {
            type: HabitsActionTypes.GET_USER_PACTS,
            data: [{ id: 'p1', myPledgeMiss: openMiss, members: [{ userId: 'me' }, { userId: 'partner' }] }],
        });

        it('closes the caller\'s open miss and marks only their member row', () => {
            const result = reducer(withPact(), {
                type: HabitsActionTypes.HONOUR_PACT_PLEDGE,
                data: { pactId: 'p1', userId: 'me', miss: honoured },
            });
            expect(result.pacts[0].myPledgeMiss).toBeNull();
            expect(result.pacts[0].members[0].honouredPledge).toEqual(honoured);
            expect(result.pacts[0].members[1].honouredPledge).toBeUndefined();
        });

        it('leaves a different week\'s open miss alone', () => {
            const result = reducer(withPact(), {
                type: HabitsActionTypes.HONOUR_PACT_PLEDGE,
                data: { pactId: 'p1', userId: 'me', miss: { ...honoured, weekStartDate: '2026-12-07' } },
            });
            expect(result.pacts[0].myPledgeMiss).toEqual(openMiss);
        });

        it('changes nothing without a miss', () => {
            const before = withPact();
            const result = reducer(before, {
                type: HabitsActionTypes.HONOUR_PACT_PLEDGE,
                data: { pactId: 'p1', userId: 'me', miss: null },
            });
            expect(result.pacts).toEqual(before.pacts);
        });
    });

    // Checkins
    it('handles GET_TODAY_CHECKINS', () => {
        const result = reducer(initialState, {
            type: HabitsActionTypes.GET_TODAY_CHECKINS,
            data: [{ id: 'c1' }],
        });
        expect(result.todayCheckins.length).toBe(1);
    });

    it('handles CREATE_CHECKIN (new)', () => {
        const result = reducer(initialState, {
            type: HabitsActionTypes.CREATE_CHECKIN,
            data: { id: 'c1', habitGoalId: 'g1', scheduledDate: '2024-01-01' },
        });
        expect(result.todayCheckins.length).toBe(1);
    });

    it('handles CREATE_CHECKIN (updates existing by habitGoalId+scheduledDate)', () => {
        const populated = reducer(initialState, {
            type: HabitsActionTypes.GET_TODAY_CHECKINS,
            data: [{
                id: 'c1', habitGoalId: 'g1', scheduledDate: '2024-01-01', status: 'pending',
            }],
        });
        const result = reducer(populated, {
            type: HabitsActionTypes.CREATE_CHECKIN,
            data: {
                id: 'c1', habitGoalId: 'g1', scheduledDate: '2024-01-01', status: 'completed',
            },
        });
        expect(result.todayCheckins.length).toBe(1);
        expect(result.todayCheckins[0].status).toBe('completed');
    });

    it('handles UPDATE_CHECKIN', () => {
        const populated = reducer(initialState, {
            type: HabitsActionTypes.GET_TODAY_CHECKINS,
            data: [{ id: 'c1', status: 'pending' }],
        });
        const result = reducer(populated, {
            type: HabitsActionTypes.UPDATE_CHECKIN,
            data: { id: 'c1', status: 'completed' },
        });
        expect(result.todayCheckins[0].status).toBe('completed');
    });

    it('handles SHARE_CHECKIN by merging sharedThoughtId without dropping other fields', () => {
        const populated = reducer(initialState, {
            type: HabitsActionTypes.GET_TODAY_CHECKINS,
            data: [{ id: 'c1', status: 'completed', hasProof: true }],
        });
        const result = reducer(populated, {
            type: HabitsActionTypes.SHARE_CHECKIN,
            data: { id: 'c1', sharedThoughtId: 't1' },
        });
        expect(result.todayCheckins[0].sharedThoughtId).toBe('t1');
        expect(result.todayCheckins[0].status).toBe('completed');
        expect(result.todayCheckins[0].hasProof).toBe(true);
    });

    it('marks a range-loaded check-in shared, so the calendar updates without a refetch', () => {
        const populated = reducer(initialState, {
            type: HabitsActionTypes.GET_CHECKINS_BY_RANGE,
            data: [{ id: 'c-past', status: 'completed', scheduledDate: '2026-09-01' }],
        });
        const result = reducer(populated, {
            type: HabitsActionTypes.SHARE_CHECKIN,
            data: { id: 'c-past', sharedThoughtId: 't2' },
        });
        expect(result.checkins[0].sharedThoughtId).toBe('t2');
        expect(result.checkins[0].scheduledDate).toBe('2026-09-01');
    });

    it('leaves both check-in collections untouched when the shared id is not loaded', () => {
        const populated = reducer(initialState, {
            type: HabitsActionTypes.GET_TODAY_CHECKINS,
            data: [{ id: 'c1', status: 'completed' }],
        });
        const result = reducer(populated, {
            type: HabitsActionTypes.SHARE_CHECKIN,
            data: { id: 'unknown', sharedThoughtId: 't3' },
        });
        expect(result.todayCheckins[0].sharedThoughtId).toBeUndefined();
        expect(result.checkins.length).toBe(0);
    });

    // Streaks
    it('handles GET_USER_STREAKS', () => {
        const result = reducer(initialState, {
            type: HabitsActionTypes.GET_USER_STREAKS,
            data: [{ id: 's1', currentStreak: 5 }],
        });
        expect(result.streaks.length).toBe(1);
    });

    it('handles GET_ACTIVE_STREAKS', () => {
        const result = reducer(initialState, {
            type: HabitsActionTypes.GET_ACTIVE_STREAKS,
            data: [{ id: 's1' }],
        });
        expect(result.activeStreaks.length).toBe(1);
    });

    it('handles GET_MILESTONES', () => {
        const result = reducer(initialState, {
            type: HabitsActionTypes.GET_MILESTONES,
            data: [{ id: 'm1' }],
        });
        expect(result.milestones.length).toBe(1);
    });

    it('handles USE_GRACE_DAY (updates both streaks and activeStreaks)', () => {
        let state = reducer(initialState, {
            type: HabitsActionTypes.GET_USER_STREAKS,
            data: [{ id: 's1', graceDaysUsed: 0 }],
        });
        state = reducer(state, {
            type: HabitsActionTypes.GET_ACTIVE_STREAKS,
            data: [{ id: 's1', graceDaysUsed: 0 }],
        });
        const result = reducer(state, {
            type: HabitsActionTypes.USE_GRACE_DAY,
            data: { id: 's1', graceDaysUsed: 1 },
        });
        expect(result.streaks[0].graceDaysUsed).toBe(1);
        expect(result.activeStreaks[0].graceDaysUsed).toBe(1);
    });

    // Reset
    it('handles RESET_HABITS', () => {
        const populated = reducer(initialState, {
            type: HabitsActionTypes.GET_USER_HABIT_GOALS,
            data: [{ id: 'g1' }],
        });
        const result = reducer(populated, {
            type: HabitsActionTypes.RESET_HABITS,
        });
        expect(Array.from(result.habitGoals)).toEqual([]);
        expect(result.isLoading).toBe(false);
    });

    it('handles LOGOUT', () => {
        const populated = reducer(initialState, {
            type: HabitsActionTypes.GET_USER_PACTS,
            data: [{ id: 'p1' }],
        });
        const result = reducer(populated, {
            type: SocketClientActionTypes.LOGOUT,
        });
        expect(Array.from(result.pacts)).toEqual([]);
    });

    // Premium subscription
    //
    // A verify does not imply a preceding GET_PREMIUM_OFFER — restore-purchases, or a
    // store callback arriving after the paywall unmounted, both verify against an empty
    // slice. Guarding only on an existing offer made those paths silently no-op and left
    // the paywall up until the next refetch.
    it('handles VERIFY_PREMIUM_PURCHASE when the offer was already loaded', () => {
        const populated = reducer(initialState, {
            type: HabitsActionTypes.GET_PREMIUM_OFFER,
            data: {
                productId: 'habits_premium_monthly',
                isEntitled: false,
                subscription: null,
                isStoreConfigured: true,
            },
        });
        const result = reducer(populated, {
            type: HabitsActionTypes.VERIFY_PREMIUM_PURCHASE,
            data: { subscription: { id: 'sub-1', productId: 'habits_premium_monthly' } },
        });

        expect(result.premiumOffer?.isEntitled).toBe(true);
        expect(result.premiumOffer?.subscription?.id).toBe('sub-1');
        expect(result.premiumOffer?.productId).toBe('habits_premium_monthly');
    });

    it('builds the premium offer on verify when none had been fetched', () => {
        const result = reducer(initialState, {
            type: HabitsActionTypes.VERIFY_PREMIUM_PURCHASE,
            data: { subscription: { id: 'sub-1', productId: 'habits_premium_monthly' } },
        });

        expect(result.premiumOffer).not.toBe(null);
        expect(result.premiumOffer?.isEntitled).toBe(true);
        expect(result.premiumOffer?.subscription?.id).toBe('sub-1');
        expect(result.premiumOffer?.productId).toBe('habits_premium_monthly');
        expect(result.premiumOffer?.isStoreConfigured).toBe(true);
    });

    it('clears the habit-limit flag on verify so the paywall does not linger', () => {
        const populated = reducer(initialState, {
            type: HabitsActionTypes.GET_USER_HABIT_ELIGIBILITY,
            data: { isAtHabitLimit: true },
        });
        const result = reducer(populated, {
            type: HabitsActionTypes.VERIFY_PREMIUM_PURCHASE,
            data: { subscription: { id: 'sub-1' } },
        });

        expect(result.userHabitEligibility?.isAtHabitLimit).toBe(false);
    });

    // A paid account is exempt from the solo invite requirement too, so the "invite N more to
    // unlock solo habits" lock must not linger on the screen the user just bought from.
    [HabitsActionTypes.VERIFY_LIFETIME_PURCHASE, HabitsActionTypes.VERIFY_PREMIUM_PURCHASE].forEach((type) => {
        it(`unlocks solo habits on ${type}`, () => {
            const populated = reducer(initialState, {
                type: HabitsActionTypes.GET_USER_HABIT_ELIGIBILITY,
                data: {
                    canCreateSolo: false,
                    isSoloGraceAvailable: false,
                    soloGrace: { userHabitId: 'uh-g', isLocked: true },
                    invitedCount: 0,
                    soloUnlockInviteCount: 3,
                },
            });
            const result = reducer(populated, { type, data: {} });

            expect(result.userHabitEligibility).toMatchObject({
                canCreateSolo: true,
                isSoloUnlockedByEntitlement: true,
                soloGrace: null,
            });
        });
    });

    describe('UPDATE_USER_HABIT_NOTIFICATION_PREFERENCES', () => {
        const trackedHabit = {
            id: 'uh-1',
            habitGoalId: 'g1',
            goalName: 'Morning run',
            currentStreak: 12,
            notifyReminders: true,
            notifyPartnerActivity: true,
        };

        it('merges the returned row rather than replacing it', () => {
            // The endpoint returns the bare tracking row, not the joined detail
            // shape the list renders from. Replacing would drop goalName and the
            // streak, blanking the card the user just toggled a switch on.
            const populated = reducer(initialState, {
                type: HabitsActionTypes.GET_USER_HABITS,
                data: { userHabits: [trackedHabit] },
            });

            const result = reducer(populated, {
                type: HabitsActionTypes.UPDATE_USER_HABIT_NOTIFICATION_PREFERENCES,
                data: { id: 'uh-1', notifyPartnerActivity: false },
            });

            expect(result.userHabits[0].notifyPartnerActivity).toBe(false);
            expect(result.userHabits[0].goalName).toBe('Morning run');
            expect(result.userHabits[0].currentStreak).toBe(12);
            // Untouched categories survive a partial write.
            expect(result.userHabits[0].notifyReminders).toBe(true);
        });

        it('ignores a row it is not tracking', () => {
            const populated = reducer(initialState, {
                type: HabitsActionTypes.GET_USER_HABITS,
                data: { userHabits: [trackedHabit] },
            });

            const result = reducer(populated, {
                type: HabitsActionTypes.UPDATE_USER_HABIT_NOTIFICATION_PREFERENCES,
                data: { id: 'uh-unknown', notifyReminders: false },
            });

            expect(result.userHabits).toHaveLength(1);
            expect(result.userHabits[0].notifyReminders).toBe(true);
        });
    });

    it('returns state unchanged for unknown action', () => {
        const result = reducer(initialState, { type: 'UNKNOWN_ACTION' });
        expect(result).toBe(initialState);
    });
});
