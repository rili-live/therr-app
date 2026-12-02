import { describe, it, expect } from '@jest/globals';
import {
    drainCheckinQueue, enqueueCheckin, isRefusedCheckinError, isTransientCheckinError, readQueue,
} from '../../main/utilities/checkinQueue';
import { buildHabitsSnapshot, restoreHabitsSnapshot, toLocalDayKey } from '../../main/redux/habitsSnapshot';
import {
    applyOptimisticStreak, buildOptimisticCheckin, withoutOptimisticCheckin,
} from '../../main/routes/Habits/optimisticCheckin';

/** #3282 — an instant, offline-tolerant check-in. */

const memoryStorage = () => {
    const data: Record<string, string> = {};
    return {
        data,
        getItem: async (key: string) => data[key] ?? null,
        setItem: async (key: string, value: string) => { data[key] = value; },
    };
};

const USER = 'user-a';

const body = (habitGoalId: string, scheduledDate = '2026-11-30', userId = USER) => ({
    userId, habitGoalId, scheduledDate, localDate: scheduledDate, timeZone: 'Asia/Kolkata', status: 'completed' as const,
});

/** A stubbed check-in service: an upsert keyed on (habit, day), like the real one. */
const fakeServer = () => {
    const rows = new Map<string, any>();
    let online = false;
    return {
        rows,
        setOnline: (value: boolean) => { online = value; },
        createCheckin: async (request: any) => {
            if (!online) {
                throw new Error('Network Error'); // no response: what axios gives in airplane mode
            }
            rows.set(`${request.habitGoalId}|${request.scheduledDate}`, request);
            return { id: `row-${rows.size}` };
        },
    };
};

describe('offline check-in queue', () => {
    it('classifies failures: no response and gateway errors retry, a 500 and a refusal do not', () => {
        expect(isTransientCheckinError(new Error('Network Error'))).toBe(true);
        expect(isTransientCheckinError({ response: { status: 503 } })).toBe(true);
        expect(isTransientCheckinError({ statusCode: 500 })).toBe(false);
        expect(isTransientCheckinError({ statusCode: 402 })).toBe(false);
        expect(isRefusedCheckinError({ statusCode: 402 })).toBe(true);
        expect(isRefusedCheckinError({ response: { status: 403 } })).toBe(true);
    });

    it('a check-in in airplane mode syncs on reconnect and produces exactly one server row', async () => {
        const storage = memoryStorage();
        const server = fakeServer();

        // Tapped offline — twice, as people do when nothing seems to happen.
        await expect(server.createCheckin(body('read'))).rejects.toThrow();
        await enqueueCheckin(storage, body('read'), 1);
        await enqueueCheckin(storage, body('read'), 2);
        expect(await readQueue(storage)).toHaveLength(1);

        // Still offline: nothing is lost.
        let result = await drainCheckinQueue(storage, USER, server.createCheckin, 10);
        expect(result.remaining).toHaveLength(1);
        expect(server.rows.size).toBe(0);

        // Back online.
        server.setOnline(true);
        result = await drainCheckinQueue(storage, USER, server.createCheckin, 20);
        expect(result.sent).toHaveLength(1);
        expect(server.rows.size).toBe(1);
        expect(await readQueue(storage)).toHaveLength(0);

        // A second reconnect event replays nothing.
        await drainCheckinQueue(storage, USER, server.createCheckin, 30);
        expect(server.rows.size).toBe(1);
    });

    it('hands a refused check-in back instead of retrying it', async () => {
        const storage = memoryStorage();
        await enqueueCheckin(storage, body('meditate'), 1);
        const refusal = { statusCode: 402, error: 'habit-limit-reached' };

        const result = await drainCheckinQueue(storage, USER, async () => { throw refusal; }, 5);

        expect(result.refused).toEqual([{ entry: expect.objectContaining({ habitGoalId: 'meditate' }), error: refusal }]);
        expect(await readQueue(storage)).toHaveLength(0);
    });

    it('keeps a check-in queued while a drain is waiting on the network', async () => {
        const storage = memoryStorage();
        await enqueueCheckin(storage, body('read'), 1);

        // The drain's request for "read" is slow; while it waits, a tap on "run" fails and is
        // queued. The drain then finishes and must not write its stale snapshot over it.
        let releaseSend: () => void = () => {};
        let markSendStarted: () => void = () => {};
        const sendStarted = new Promise<void>((resolve) => { markSendStarted = resolve; });
        const draining = drainCheckinQueue(storage, USER, () => new Promise<void>((done) => {
            releaseSend = done;
            markSendStarted();
        }), 10);

        await sendStarted;
        await enqueueCheckin(storage, body('run'), 5);
        releaseSend();
        const drained = await draining;

        expect(drained.sent).toEqual([expect.objectContaining({ habitGoalId: 'read' })]);
        expect((await readQueue(storage)).map((entry) => entry.habitGoalId)).toEqual(['run']);
    });

    it('drops a queued check-in too old to matter', async () => {
        const storage = memoryStorage();
        await enqueueCheckin(storage, body('read'), 0);
        const sent: any[] = [];
        await drainCheckinQueue(storage, USER, async (b) => { sent.push(b); }, 4 * 24 * 60 * 60 * 1000);
        expect(sent).toHaveLength(0);
        expect(await readQueue(storage)).toHaveLength(0);
    });

    it('never replays one account\'s queued check-in under the next account to sign in (#3330)', async () => {
        const storage = memoryStorage();
        const server = fakeServer();
        server.setOnline(true);
        const sentAs: string[] = [];
        const sendAs = (userId: string) => async (request: any) => {
            sentAs.push(userId);
            expect(request).not.toHaveProperty('userId'); // the auth says who; the body never does
            return server.createCheckin(request);
        };

        // A taps offline, then logs out with it still queued; B signs in on the same phone.
        await enqueueCheckin(storage, body('read', '2026-11-30', 'user-a'), 1);
        await enqueueCheckin(storage, body('run', '2026-11-30', 'user-b'), 2);

        let result = await drainCheckinQueue(storage, 'user-b', sendAs('user-b'), 10);
        expect(result.sent.map((entry) => entry.habitGoalId)).toEqual(['run']);
        expect(server.rows.has('read|2026-11-30')).toBe(false);
        // A's entry is kept for A alone.
        expect((await readQueue(storage)).map((entry) => entry.userId)).toEqual(['user-a']);

        // A signs back in: their check-in is delivered, with their auth.
        result = await drainCheckinQueue(storage, 'user-a', sendAs('user-a'), 20);
        expect(result.sent.map((entry) => entry.habitGoalId)).toEqual(['read']);
        expect(sentAs).toEqual(['user-b', 'user-a']);
        expect(await readQueue(storage)).toHaveLength(0);
    });

    it('drops an entry with no owner, and sends nothing while nobody is signed in (#3330)', async () => {
        const storage = memoryStorage();
        const sent: any[] = [];
        // An entry from a build before owners were stamped.
        storage.data['habits.pendingCheckins.v1'] = JSON.stringify([{ ...body('read'), userId: undefined, queuedAt: 1 }]);
        await enqueueCheckin(storage, body('run'), 2);
        // Enqueueing without an owner is refused.
        await enqueueCheckin(storage, body('walk', '2026-11-30', ''), 3);

        let result = await drainCheckinQueue(storage, undefined, async (b) => { sent.push(b); }, 10);
        expect(sent).toHaveLength(0);
        expect(result.remaining).toHaveLength(2);

        result = await drainCheckinQueue(storage, USER, async (b) => { sent.push(b); }, 20);
        expect(sent.map((b) => b.habitGoalId)).toEqual(['run']);
        expect(await readQueue(storage)).toHaveLength(0);
    });
});

describe('optimistic check-in state', () => {
    const TODAY = '2026-11-30';

    it('marks the habit done and moves its streak at once, and rolls back cleanly', () => {
        const optimistic = buildOptimisticCheckin('read', TODAY);
        expect(optimistic).toMatchObject({ habitGoalId: 'read', scheduledDate: TODAY, status: 'completed' });

        const other = { id: 'c-2', habitGoalId: 'run', scheduledDate: TODAY, status: 'completed' } as any;
        expect(withoutOptimisticCheckin([optimistic, other], 'read', TODAY)).toEqual([other]);

        const streaks = [{ id: 's', habitGoalId: 'read', currentStreak: 4, longestStreak: 4, lastCompletedDate: '2026-11-29' }] as any;
        expect(applyOptimisticStreak(streaks, 'read', TODAY)[0]).toMatchObject({ currentStreak: 5, longestStreak: 5 });
        // Already counted today: no double bump.
        expect(applyOptimisticStreak([{ ...streaks[0], lastCompletedDate: TODAY }], 'read', TODAY)[0].currentStreak).toBe(4);
    });
});

describe('persisted habits snapshot', () => {
    const initial = {
        habitGoals: [], userHabits: [], todayCheckins: [], activeStreaks: [], activePacts: [], pacts: [], templates: [],
    };
    const goals = [{ id: 'read', name: 'Read' }, { id: 'run', name: 'Run' }];
    const userHabits = [{ id: 'uh-1', habitGoalId: 'read' }, { id: 'uh-2', habitGoalId: 'run' }];

    it('a cold start with no network still has every tracked habit to draw', () => {
        const now = new Date(2026, 10, 30, 7, 0);
        const saved = buildHabitsSnapshot({
            ...initial, habitGoals: goals, userHabits, templates: [{ id: 't' }], isLoading: true,
        }, now);

        // Not persisted: what the Dashboard does not need to draw the list.
        expect(saved).not.toHaveProperty('templates');
        expect(saved).not.toHaveProperty('isLoading');

        const restored = restoreHabitsSnapshot(JSON.parse(JSON.stringify(saved)), initial, now);
        expect(restored.habitGoals.map((g: any) => g.id)).toEqual(['read', 'run']);
        expect(restored.userHabits).toHaveLength(2);
        // The rest of the slice is the reducer's own initial state, never undefined.
        expect(restored.pacts).toEqual([]);
        expect(restored.templates).toEqual([]);
    });

    it('never restores yesterday\'s check-ins as today\'s', () => {
        const yesterday = new Date(2026, 10, 29, 22, 0);
        const saved = buildHabitsSnapshot({ ...initial, habitGoals: goals, todayCheckins: [{ id: 'c', habitGoalId: 'read' }] }, yesterday);
        expect(saved.snapshotDay).toBe(toLocalDayKey(yesterday));

        const restored = restoreHabitsSnapshot(saved, initial, new Date(2026, 10, 30, 7, 0));
        expect(restored.todayCheckins).toEqual([]);
        expect(restored.habitGoals).toHaveLength(2);
    });
});
