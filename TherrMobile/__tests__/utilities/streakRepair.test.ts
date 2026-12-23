import AsyncStorage from '@react-native-async-storage/async-storage';
import {
    getRepairHoursLeft,
    isNothingToRepairError,
    loadPendingStreakRepair,
    MIN_REPAIR_OFFER_STREAK,
    PENDING_STREAK_REPAIR_STORAGE_KEY,
    readStreakBroken,
    rememberStreakBroken,
    savePendingStreakRepair,
} from '../../main/utilities/streakRepair';

const HOUR = 60 * 60 * 1000;
const NOW = Date.parse('2026-12-09T12:00:00.000Z');

const broken = (overrides: any = {}) => ({
    streakBroken: {
        streakId: 'streak-1',
        streakBefore: 12,
        repairableUntil: new Date(NOW + 48 * HOUR).toISOString(),
        ...overrides,
    },
});

describe('streakRepair', () => {
    beforeEach(async () => {
        await AsyncStorage.clear();
    });

    describe('readStreakBroken', () => {
        it('reads the break a check-in response reports', () => {
            expect(readStreakBroken(broken(), 'user-1', 'Read', NOW)).toEqual({
                userId: 'user-1',
                streakId: 'streak-1',
                streakBefore: 12,
                repairableUntil: new Date(NOW + 48 * HOUR).toISOString(),
                habitName: 'Read',
            });
        });

        it('reads nothing from a server that predates the field', () => {
            expect(readStreakBroken({ id: 'checkin-1', graceDaysConsumed: 0 }, 'user-1', 'Read', NOW)).toBeNull();
        });

        it('does not offer a repair for a run too short to be worth one', () => {
            expect(readStreakBroken(broken({ streakBefore: MIN_REPAIR_OFFER_STREAK - 1 }), 'user-1', 'Read', NOW)).toBeNull();
        });

        it('does not offer a repair the server would refuse as out of the window', () => {
            expect(readStreakBroken(broken({ repairableUntil: new Date(NOW - 1).toISOString() }), 'user-1', 'Read', NOW)).toBeNull();
        });
    });

    it('reports whole hours left, never zero while the window is open', () => {
        const repair = readStreakBroken(broken({ repairableUntil: new Date(NOW + 30 * 60 * 1000).toISOString() }), 'user-1', 'Read', NOW)!;
        expect(getRepairHoursLeft(repair, NOW)).toBe(1);
        expect(getRepairHoursLeft(readStreakBroken(broken(), 'user-1', 'Read', NOW)!, NOW)).toBe(48);
    });

    // The response interceptor rejects with the response body, not the axios error.
    it('recognises a refusal because there is nothing left to repair', () => {
        expect(isNothingToRepairError({ statusCode: 409, error: 'nothing-to-repair', message: 'x' })).toBe(true);
        expect(isNothingToRepairError({ statusCode: 409, message: 'x' })).toBe(true);
    });

    it('keeps the offer when the repair failed for any other reason', () => {
        expect(isNothingToRepairError({ statusCode: 402, error: 'plus-required' })).toBe(false);
        expect(isNothingToRepairError({ statusCode: 500, message: 'SQL:STREAKS_ROUTES:ERROR' })).toBe(false);
        expect(isNothingToRepairError(new Error('Network Error'))).toBe(false);
        expect(isNothingToRepairError(undefined)).toBe(false);
    });

    it('keeps the offer across a restart until it expires, then drops it', async () => {
        await savePendingStreakRepair(readStreakBroken(broken(), 'user-1', 'Read', NOW)!);

        expect((await loadPendingStreakRepair('user-1', NOW + HOUR))?.streakBefore).toBe(12);
        expect(await loadPendingStreakRepair('user-1', NOW + 49 * HOUR)).toBeNull();
        expect(await AsyncStorage.getItem(PENDING_STREAK_REPAIR_STORAGE_KEY)).toBeNull();
    });

    it('never shows one account the streak another account lost on the same device', async () => {
        await savePendingStreakRepair(readStreakBroken(broken(), 'user-1', 'Read', NOW)!);

        expect(await loadPendingStreakRepair('user-2', NOW + HOUR)).toBeNull();
        expect(await loadPendingStreakRepair(undefined, NOW + HOUR)).toBeNull();
        // Still there for its owner when they sign back in.
        expect((await loadPendingStreakRepair('user-1', NOW + HOUR))?.habitName).toBe('Read');
    });

    it('treats an unreadable stored value as no offer', async () => {
        await AsyncStorage.setItem(PENDING_STREAK_REPAIR_STORAGE_KEY, '{not json');
        expect(await loadPendingStreakRepair('user-1', NOW)).toBeNull();
    });

    it('stores a break seen on another check-in surface for the dashboard', async () => {
        jest.spyOn(Date, 'now').mockReturnValue(NOW);
        rememberStreakBroken(broken(), 'user-1', 'Read');
        await new Promise((resolve) => setImmediate(resolve));
        expect((await loadPendingStreakRepair('user-1', NOW))?.habitName).toBe('Read');
        (Date.now as jest.Mock).mockRestore();
    });
});
