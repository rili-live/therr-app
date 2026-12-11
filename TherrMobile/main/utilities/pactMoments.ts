import AsyncStorage from '@react-native-async-storage/async-storage';
import { IPact, IPactMember } from 'therr-react/types';
import { toLocalDateKey } from './localDateKey';

/**
 * Pact partner moments (#3423): a partner's check-in arriving, and the day every member is done.
 *
 * The server says only *whether* a member checked in today (`checkedInToday`), not when that
 * changed. Playing the arrival on every render would make it noise; never playing it would hide
 * the one social reward a pact has. So the device remembers, per signed-in account and per local
 * day, which partners it has already shown as arrived and which pacts it has already celebrated.
 * Each moment plays once per day; later visits show the settled state.
 *
 * The record is pruned to today on every write, so it never grows past one day of pacts.
 */

export const PACT_MOMENTS_STORAGE_KEY = 'habitsPactMomentsSeen';

export interface IPactMomentsRecord {
    userId: string;
    /** Local calendar day (YYYY-MM-DD) the record is for. Any other day reads as empty. */
    day: string;
    /** pactId → partner user ids already shown as checked in today. */
    arrivals: { [pactId: string]: string[] };
    /** Pacts whose "everyone is done today" moment has already played today. */
    together: string[];
}

/** Read defensively: an older server omits `checkedInToday`, which must read as "unknown". */
const readCheckedInToday = (member: IPactMember): boolean | undefined => (
    member as IPactMember & { checkedInToday?: boolean }
).checkedInToday;

const getActiveMembers = (pact: IPact): IPactMember[] => (pact.members || [])
    .filter((member) => member.status === 'active');

/** Active partners (not the signed-in user) the server reports as checked in today. */
export const getCheckedInPartnerIds = (pact: IPact, currentUserId: string): string[] => getActiveMembers(pact)
    .filter((member) => member.userId !== currentUserId && readCheckedInToday(member) === true)
    .map((member) => member.userId);

/**
 * True only when the pact is active, has at least two active members, and the server reports
 * every one of them as checked in today. A member with `checkedInToday === undefined` (an older
 * server) makes this false: an unknown is never celebrated.
 */
export const isEveryoneCheckedInToday = (pact: IPact): boolean => {
    if (pact.status !== 'active') {
        return false;
    }
    const active = getActiveMembers(pact);
    return active.length > 1 && active.every((member) => readCheckedInToday(member) === true);
};

const emptyRecord = (userId: string, day: string): IPactMomentsRecord => ({
    userId, day, arrivals: {}, together: [],
});

/** The stored record if it is this account's and today's; otherwise a fresh one. */
export const normalizeRecord = (raw: any, userId: string, day: string): IPactMomentsRecord => {
    if (!raw || raw.userId !== userId || raw.day !== day) {
        return emptyRecord(userId, day);
    }
    const arrivals: { [pactId: string]: string[] } = {};
    Object.keys(raw.arrivals || {}).forEach((pactId) => {
        if (Array.isArray(raw.arrivals[pactId])) {
            arrivals[pactId] = raw.arrivals[pactId].filter((id: any) => typeof id === 'string');
        }
    });
    return {
        userId,
        day,
        arrivals,
        together: Array.isArray(raw.together) ? raw.together.filter((id: any) => typeof id === 'string') : [],
    };
};

const readRecord = async (userId: string, day: string): Promise<IPactMomentsRecord> => {
    try {
        const stored = await AsyncStorage.getItem(PACT_MOMENTS_STORAGE_KEY);
        return normalizeRecord(stored ? JSON.parse(stored) : null, userId, day);
    } catch {
        return emptyRecord(userId, day);
    }
};

/**
 * Several pact cards claim at once when the dashboard renders. Each claim is a read-modify-write
 * of one key, so they run one after another or the last write would drop the others' claims.
 */
let claimChain: Promise<unknown> = Promise.resolve();
const serialize = <T>(task: () => Promise<T>): Promise<T> => {
    const next = claimChain.then(task, task);
    claimChain = next.catch(() => undefined);
    return next;
};

export interface IPactMomentClaim {
    /** Partners whose arrival has not been shown before today. */
    newArrivalIds: string[];
    /** Whether the "everyone is done" moment should play now (first time today). */
    playTogether: boolean;
}

/**
 * Marks what this pact shows as seen for today and returns which parts are new. A storage failure
 * returns nothing new: a moment that does not play is better than one that replays on every visit.
 */
export const claimPactMoments = (
    pact: IPact,
    currentUserId: string,
    now: Date = new Date(),
): Promise<IPactMomentClaim> => serialize(async () => {
    const nothing: IPactMomentClaim = { newArrivalIds: [], playTogether: false };
    if (!currentUserId || !pact?.id) {
        return nothing;
    }

    const checkedInIds = getCheckedInPartnerIds(pact, currentUserId);
    const isTogether = isEveryoneCheckedInToday(pact);
    if (!checkedInIds.length && !isTogether) {
        return nothing;
    }

    const record = await readRecord(currentUserId, toLocalDateKey(now));
    const seen = record.arrivals[pact.id] || [];
    const newArrivalIds = checkedInIds.filter((id) => !seen.includes(id));
    const playTogether = isTogether && !record.together.includes(pact.id);

    if (!newArrivalIds.length && !playTogether) {
        return nothing;
    }

    record.arrivals[pact.id] = [...seen, ...newArrivalIds];
    if (playTogether) {
        record.together.push(pact.id);
    }

    try {
        await AsyncStorage.setItem(PACT_MOMENTS_STORAGE_KEY, JSON.stringify(record));
    } catch {
        return nothing;
    }

    return { newArrivalIds, playTogether };
});
