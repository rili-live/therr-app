import { createTransform, Transform } from 'redux-persist';

/**
 * A slim, persisted snapshot of the habits slice — mobile only (#3282).
 *
 * The core session is "open, tap, leave", so time-to-tap is the whole session. The habits slice
 * was not persisted, so every cold start showed a loader until the Dashboard's requests settled,
 * and offline the interceptor's empty fallback rendered "No habits yet" with nothing to tap.
 *
 * Only what the Dashboard needs to draw a tappable list is kept: the goals, the tracking rows,
 * today's check-ins, the active streaks and the active pacts. Everything else (templates, history,
 * pending invites, loading flags) starts fresh, as before. Web is untouched: this transform and
 * the `habits` whitelist entry live in TherrMobile's getStore, not in therr-react's shared config.
 *
 * `todayCheckins` is only restored on the local day it was saved: yesterday's "done" must never
 * show today's habit as done. The rest is shown until the first refresh replaces it.
 */
export const HABITS_SNAPSHOT_KEYS = [
    'habitGoals',
    'userHabits',
    'todayCheckins',
    'activeStreaks',
    'activePacts',
] as const;

/** YYYY-MM-DD in the device's own zone. */
export const toLocalDayKey = (date: Date): string => {
    const pad = (n: number) => `${n}`.padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
};

export const buildHabitsSnapshot = (state: any, now: Date = new Date()) => {
    const snapshot: Record<string, any> = { snapshotDay: toLocalDayKey(now) };
    HABITS_SNAPSHOT_KEYS.forEach((key) => {
        if (Array.isArray(state?.[key])) {
            snapshot[key] = state[key];
        }
    });
    return snapshot;
};

export const restoreHabitsSnapshot = (snapshot: any, initialHabitsState: any, now: Date = new Date()) => {
    const restored: Record<string, any> = { ...(initialHabitsState || {}) };
    if (!snapshot || typeof snapshot !== 'object') {
        return restored;
    }
    HABITS_SNAPSHOT_KEYS.forEach((key) => {
        if (!Array.isArray(snapshot[key])) {
            return;
        }
        if (key === 'todayCheckins' && snapshot.snapshotDay !== toLocalDayKey(now)) {
            return;
        }
        restored[key] = snapshot[key];
    });
    return restored;
};

/**
 * The transform for the `habits` key. Outbound it rebuilds a full slice from the reducer's own
 * initial state, because the root persistReducer's level-1 merge *replaces* a rehydrated key
 * wholesale — a bare snapshot would leave `pacts`, `templates` and the rest undefined.
 */
export const createHabitsSnapshotTransform = (initialHabitsState: any): Transform<any, any, any, any> => createTransform(
    (inboundState: any) => buildHabitsSnapshot(inboundState),
    (outboundState: any) => restoreHabitsSnapshot(outboundState, initialHabitsState),
    { whitelist: ['habits'] },
);
