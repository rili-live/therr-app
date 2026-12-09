import AsyncStorage from '@react-native-async-storage/async-storage';
import {
    getRepairHoursLeft,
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
            expect(readStreakBroken(broken(), 'Read', NOW)).toEqual({
                streakId: 'streak-1',
                streakBefore: 12,
                repairableUntil: new Date(NOW + 48 * HOUR).toISOString(),
                habitName: 'Read',
            });
        });

        it('reads nothing from a server that predates the field', () => {
            expect(readStreakBroken({ id: 'checkin-1', graceDaysConsumed: 0 }, 'Read', NOW)).toBeNull();
        });

        it('does not offer a repair for a run too short to be worth one', () => {
            expect(readStreakBroken(broken({ streakBefore: MIN_REPAIR_OFFER_STREAK - 1 }), 'Read', NOW)).toBeNull();
        });

        it('does not offer a repair the server would refuse as out of the window', () => {
            expect(readStreakBroken(broken({ repairableUntil: new Date(NOW - 1).toISOString() }), 'Read', NOW)).toBeNull();
        });
    });

    it('reports whole hours left, never zero while the window is open', () => {
        const repair = readStreakBroken(broken({ repairableUntil: new Date(NOW + 30 * 60 * 1000).toISOString() }), 'Read', NOW)!;
        expect(getRepairHoursLeft(repair, NOW)).toBe(1);
        expect(getRepairHoursLeft(readStreakBroken(broken(), 'Read', NOW)!, NOW)).toBe(48);
    });

    it('keeps the offer across a restart until it expires, then drops it', async () => {
        await savePendingStreakRepair(readStreakBroken(broken(), 'Read', NOW)!);

        expect((await loadPendingStreakRepair(NOW + HOUR))?.streakBefore).toBe(12);
        expect(await loadPendingStreakRepair(NOW + 49 * HOUR)).toBeNull();
        expect(await AsyncStorage.getItem(PENDING_STREAK_REPAIR_STORAGE_KEY)).toBeNull();
    });

    it('treats an unreadable stored value as no offer', async () => {
        await AsyncStorage.setItem(PENDING_STREAK_REPAIR_STORAGE_KEY, '{not json');
        expect(await loadPendingStreakRepair(NOW)).toBeNull();
    });

    it('stores a break seen on another check-in surface for the dashboard', async () => {
        jest.spyOn(Date, 'now').mockReturnValue(NOW);
        rememberStreakBroken(broken(), 'Read');
        await new Promise((resolve) => setImmediate(resolve));
        expect((await loadPendingStreakRepair(NOW))?.habitName).toBe('Read');
        (Date.now as jest.Mock).mockRestore();
    });
});
