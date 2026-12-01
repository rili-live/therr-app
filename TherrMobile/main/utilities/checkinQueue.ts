/**
 * The offline check-in queue (#3282).
 *
 * A check-in tapped on a flaky connection used to fail outright: a spinner, then an error toast,
 * and the user's one action for the day lost. Now the Dashboard marks it done at once and, when
 * the request fails for a *transient* reason, parks the request body here, in AsyncStorage, and
 * replays it when the connection comes back (`networkService.onReconnect`) or the screen next
 * mounts.
 *
 * Replaying is only safe because the server claims "first completion for the day" atomically
 * (#3284): the request is an upsert keyed on (user, habit, scheduledDate), and a replay that races
 * the original credits the streak once. The queue still keeps one entry per (habit, day), so a
 * user tapping twice offline never sends two.
 *
 * A refusal (402 habit cap, 403 solo grace ended) is not retried: it is handed back to the caller,
 * which rolls the optimistic state back and shows the paywall / invite path it always has.
 *
 * Pure apart from the storage adapter, which is injectable for tests.
 */

export interface IQueuedCheckin {
    habitGoalId: string;
    scheduledDate: string;
    localDate?: string;
    timeZone?: string;
    status: 'completed';
    /** When it was tapped, for the order of replay. */
    queuedAt: number;
}

export interface IQueueStorage {
    getItem: (key: string) => Promise<string | null>;
    setItem: (key: string, value: string) => Promise<void>;
}

export const CHECKIN_QUEUE_KEY = 'habits.pendingCheckins.v1';

/** Older than this, a queued check-in is for a day the server would no longer move the streak on. */
const MAX_QUEUE_AGE_MS = 3 * 24 * 60 * 60 * 1000;

const keyOf = (entry: Pick<IQueuedCheckin, 'habitGoalId' | 'scheduledDate'>) => `${entry.habitGoalId}|${entry.scheduledDate}`;

/**
 * True for a failure worth retrying later: no response at all (offline, timeout, DNS), a gateway
 * that could not reach the service (502–504), or 408 / 429. A 500 is the service's own answer —
 * the 2026-09-20 outage was one — so it is reported and rolled back, never shown as saved.
 */
export const isTransientCheckinError = (err: any): boolean => {
    const status = Number(err?.response?.status ?? err?.response?.data?.statusCode ?? err?.statusCode ?? err?.status);
    if (!Number.isFinite(status) || status === 0) {
        return true;
    }
    return (status >= 502 && status <= 504) || status === 429 || status === 408;
};

/** 402 (habit cap) or 403 (solo grace ended): the check-in was refused, not lost. */
export const isRefusedCheckinError = (err: any): boolean => {
    const status = Number(err?.response?.status ?? err?.response?.data?.statusCode ?? err?.statusCode ?? err?.status);
    return status === 402 || status === 403;
};

export const readQueue = async (storage: IQueueStorage): Promise<IQueuedCheckin[]> => {
    try {
        const raw = await storage.getItem(CHECKIN_QUEUE_KEY);
        const parsed = raw ? JSON.parse(raw) : [];
        return Array.isArray(parsed) ? parsed.filter((entry) => entry && entry.habitGoalId && entry.scheduledDate) : [];
    } catch {
        return [];
    }
};

const writeQueue = async (storage: IQueueStorage, entries: IQueuedCheckin[]) => {
    try {
        await storage.setItem(CHECKIN_QUEUE_KEY, JSON.stringify(entries));
    } catch {
        // Storage full or unavailable: the optimistic state stays, and the next refresh shows
        // the truth. Nothing to do here that would not make it worse.
    }
};

export const enqueueCheckin = async (
    storage: IQueueStorage,
    entry: Omit<IQueuedCheckin, 'queuedAt'>,
    now: number = Date.now(),
): Promise<IQueuedCheckin[]> => {
    const queue = await readQueue(storage);
    const next = queue.filter((existing) => keyOf(existing) !== keyOf(entry));
    next.push({ ...entry, queuedAt: now });
    await writeQueue(storage, next);
    return next;
};

export interface IDrainResult {
    sent: IQueuedCheckin[];
    refused: { entry: IQueuedCheckin; error: any }[];
    remaining: IQueuedCheckin[];
}

let isDraining = false;

/**
 * Replays the queue in tap order. Stops at the first transient failure (still offline) and keeps
 * it and everything after; drops what was sent, refused, or too old to matter. One drain at a
 * time per process, so a reconnect event and a screen mount cannot both replay an entry.
 */
export const drainCheckinQueue = async (
    storage: IQueueStorage,
    send: (body: Omit<IQueuedCheckin, 'queuedAt'>) => Promise<any>,
    now: number = Date.now(),
): Promise<IDrainResult> => {
    const result: IDrainResult = { sent: [], refused: [], remaining: [] };
    if (isDraining) {
        result.remaining = await readQueue(storage);
        return result;
    }
    isDraining = true;
    try {
        const queue = (await readQueue(storage)).sort((a, b) => a.queuedAt - b.queuedAt);
        // Entries this drain is done with (sent, refused or expired), by key *and* tap time, so a
        // re-tap of the same habit queued meanwhile is not mistaken for the one already sent.
        const handled = new Set<string>();
        const stampOf = (entry: IQueuedCheckin) => `${keyOf(entry)}|${entry.queuedAt}`;
        for (let i = 0; i < queue.length; i += 1) {
            const entry = queue[i];
            if (now - entry.queuedAt > MAX_QUEUE_AGE_MS) {
                handled.add(stampOf(entry));
                continue;
            }
            const body = {
                habitGoalId: entry.habitGoalId,
                scheduledDate: entry.scheduledDate,
                localDate: entry.localDate,
                timeZone: entry.timeZone,
                status: entry.status,
            };
            try {
                await send(body);
                result.sent.push(entry);
                handled.add(stampOf(entry));
            } catch (error) {
                if (isTransientCheckinError(error)) {
                    break;
                }
                result.refused.push({ entry, error });
                handled.add(stampOf(entry));
            }
        }
        // Written back against what storage holds now, not the snapshot read above: a check-in
        // whose request failed while this drain waited on the network was queued meanwhile, and
        // writing the snapshot's remainder would erase it — shown as done, never sent.
        const latest = await readQueue(storage);
        result.remaining = latest.filter((entry) => !handled.has(stampOf(entry)) && now - entry.queuedAt <= MAX_QUEUE_AGE_MS);
        await writeQueue(storage, result.remaining);
        return result;
    } finally {
        isDraining = false;
    }
};
