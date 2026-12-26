import {
    it, describe, expect, jest, beforeEach,
} from '@jest/globals';

/**
 * The create-pact wizard at the free-tier habit cap (#2922).
 *
 * The wizard used to fetch `isAtHabitLimit` on mount and never read it. A capped user
 * built the whole habit, tapped create, and only then found out. By that point
 * `resolveHabitGoalId` had already written a `habits.habit_goals` row, so each attempt
 * left an orphaned goal behind. The final actions now re-check the cap before creating
 * anything, and fail open so the server stays the authority.
 */

const mockToastShow = jest.fn();
let mockLifetimeOfferEnabled = true;

// Platform.OS is 'ios' under Jest, where nothing is for sale (see utilities/storePlatform).
let mockIsStorePlatform = true;
jest.mock('../../main/utilities/storePlatform', () => ({
    __esModule: true,
    isStorePlatform: () => mockIsStorePlatform,
}));

jest.mock('react-native-toast-message', () => ({
    __esModule: true,
    default: { show: (...args: any[]) => mockToastShow(...args) },
}));

jest.mock('../../main/utilities/permissionsOrchestrator', () => ({
    __esModule: true,
    default: { requestIfAppropriate: jest.fn() },
}));

jest.mock('@react-native-firebase/analytics', () => ({
    getAnalytics: jest.fn(() => ({})),
    logEvent: jest.fn(() => Promise.resolve()),
}));

jest.mock('../../main/utilities/getConfig', () => {
    const actual: any = jest.requireActual('../../main/utilities/getConfig');
    const getActualConfig = actual.default || actual;
    return {
        __esModule: true,
        default: () => {
            const config = getActualConfig();
            return {
                ...config,
                featureFlags: { ...config.featureFlags, ENABLE_HABITS_LIFETIME_OFFER: mockLifetimeOfferEnabled },
            };
        },
    };
});

// Imported after the mocks above deliberately — the screen pulls in a chain of
// native modules at import time.
import { CreatePactInvite } from '../../main/routes/Pacts/CreatePactInvite';

const buildWizard = ({
    eligibility,
    eligibilityError,
    cachedEligibility = null,
    params = {},
}: { eligibility?: any; eligibilityError?: any; cachedEligibility?: any; params?: any }) => {
    const props: any = {
        user: { settings: {}, isAuthenticated: true, details: { id: 'me' } },
        habits: {
            templates: [], habitGoals: [], pacts: [], userHabitEligibility: cachedEligibility,
        },
        userConnections: { connections: [] },
        navigation: { navigate: jest.fn(), goBack: jest.fn(), setOptions: jest.fn() },
        route: { params },
        getTemplates: jest.fn(),
        createGoal: jest.fn(),
        bulkInvitePact: jest.fn(() => Promise.resolve()),
        startUserHabit: jest.fn(() => Promise.resolve()),
        getUserHabitEligibility: jest.fn(() => (eligibilityError
            ? Promise.reject(eligibilityError)
            : Promise.resolve(eligibility))),
        searchUsers: jest.fn(),
    };

    const instance = new CreatePactInvite(props);
    instance.setState = jest.fn() as any;
    instance.state = { ...instance.state, selectedPartnerIds: ['partner-1'] };
    const { resolveHabitGoalId } = instance;
    instance.resolveHabitGoalId = jest.fn(() => Promise.resolve('goal-1')) as any;

    return { instance, props, resolveHabitGoalId };
};

const AT_CAP = {
    canCreateSolo: true, activeHabitCount: 5, isAtHabitLimit: true, habitLimit: 5,
};
const UNDER_CAP = {
    canCreateSolo: true, activeHabitCount: 2, isAtHabitLimit: false, habitLimit: 5,
};

describe('create-pact wizard — habit cap', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        mockLifetimeOfferEnabled = true;
    });

    it('stops before creating a goal when a fresh check says the user is capped', async () => {
        const { instance, props } = buildWizard({ eligibility: AT_CAP });

        await instance.handleSend();

        expect(instance.resolveHabitGoalId).not.toHaveBeenCalled();
        expect(props.bulkInvitePact).not.toHaveBeenCalled();
        expect(props.navigation.navigate).toHaveBeenCalledWith('UpgradePaywall', {
            reason: 'habit-limit-reached',
            limit: 5,
            source: 'create-pact-wizard',
        });
    });

    it('lets a capped user invite a friend to a habit they already track, which takes no slot', async () => {
        const { instance, props } = buildWizard({
            eligibility: AT_CAP,
            cachedEligibility: AT_CAP,
            params: { habitGoalId: 'goal-1', habitName: 'Read' },
        });
        // Guards the fixture: without an existing habit this would test nothing.
        expect(instance.getExistingHabit()).toBeTruthy();

        await instance.handleSend();

        expect(props.bulkInvitePact).toHaveBeenCalledWith(expect.objectContaining({ habitGoalId: 'goal-1' }));
        expect(props.navigation.navigate).not.toHaveBeenCalledWith('UpgradePaywall', expect.anything());
        expect(instance.renderHabitLimitNotice()).toBeNull();
    });

    it('lets an invite be sent again when the first one was saved but its answer was lost', async () => {
        const { instance, props, resolveHabitGoalId } = buildWizard({ eligibility: UNDER_CAP });
        // The real one, which remembers the goal the first try created
        instance.resolveHabitGoalId = resolveHabitGoalId;
        instance.createHabitGoal = jest.fn(() => Promise.resolve('goal-1')) as any;
        props.bulkInvitePact.mockRejectedValueOnce({ message: 'timeout' });

        await instance.handleSend();
        // The lost invite took the last slot
        props.getUserHabitEligibility.mockResolvedValue(AT_CAP);
        await instance.handleSend();

        expect(props.bulkInvitePact).toHaveBeenCalledTimes(2);
        expect(instance.createHabitGoal).toHaveBeenCalledTimes(1);
        expect(props.navigation.navigate).not.toHaveBeenCalledWith('UpgradePaywall', expect.anything());
    });

    it('guards the solo path the same way', async () => {
        const { instance, props } = buildWizard({ eligibility: AT_CAP });

        await instance.handleStartSolo();

        expect(instance.resolveHabitGoalId).not.toHaveBeenCalled();
        expect(props.startUserHabit).not.toHaveBeenCalled();
    });

    it('explains the cap in a toast when the paywall route is not registered', async () => {
        mockLifetimeOfferEnabled = false;
        const { instance, props } = buildWizard({ eligibility: AT_CAP });

        await instance.handleSend();

        expect(instance.resolveHabitGoalId).not.toHaveBeenCalled();
        expect(props.navigation.navigate).not.toHaveBeenCalledWith('UpgradePaywall', expect.anything());
        expect(mockToastShow).toHaveBeenCalledTimes(1);
        expect((mockToastShow.mock.calls[0][0] as any).type).toBe('info');
    });

    it('trusts the fresh fetch over a stale capped cache', async () => {
        // The user archived a habit or bought the unlock after this screen mounted.
        const { instance, props } = buildWizard({ eligibility: UNDER_CAP, cachedEligibility: AT_CAP });

        await instance.handleSend();

        expect(props.bulkInvitePact).toHaveBeenCalled();
    });

    it('fails open when the eligibility fetch fails, leaving the server to refuse', async () => {
        const { instance, props } = buildWizard({ eligibilityError: new Error('offline') });

        await instance.handleSend();

        expect(props.bulkInvitePact).toHaveBeenCalled();
    });

    it('fails open on an empty (offline-fallback) eligibility response', async () => {
        const { instance, props } = buildWizard({ eligibility: undefined });

        await instance.handleStartSolo();

        expect(props.startUserHabit).toHaveBeenCalledWith({ habitGoalId: 'goal-1' });
    });

    it('routes a spent start window to the paywall with the window numbers, not the slot count', async () => {
        // Slots free, window spent: the server says which cap it was, and the
        // paywall header needs the window to explain it.
        const { instance, props } = buildWizard({
            eligibility: {
                canCreateSolo: true,
                activeHabitCount: 1,
                isAtHabitLimit: true,
                habitLimitReason: 'habit-start-limit-reached',
                habitLimit: 3,
                habitStartLimit: 5,
                habitStartWindowDays: 30,
                recentHabitStartCount: 5,
            },
        });

        await instance.handleSend();

        expect(props.navigation.navigate).toHaveBeenCalledWith('UpgradePaywall', {
            reason: 'habit-start-limit-reached',
            startLimit: 5,
            startWindowDays: 30,
            source: 'create-pact-wizard',
        });
        expect(instance.resolveHabitGoalId).not.toHaveBeenCalled();
    });

    it('drops the archive way out when the start window, not a slot, is the problem', () => {
        const startCapped = {
            canCreateSolo: true,
            activeHabitCount: 1,
            isAtHabitLimit: true,
            habitLimitReason: 'habit-start-limit-reached',
            habitLimit: 3,
            habitStartLimit: 5,
            habitStartWindowDays: 30,
        };
        const { instance } = buildWizard({ cachedEligibility: startCapped });

        expect(instance.getHabitLimitTitle(startCapped)).toBe("You've started a lot of habits lately");
        expect(instance.getHabitLimitBody(startCapped)).toBe(
            'Free accounts start 5 new habits every 30 days, and this one would be next. Unlock unlimited habits to start it now.',
        );
        // The archive button is the first child of the actions row; at the start
        // window it must not render, because archiving frees nothing here.
        const notice: any = instance.renderHabitLimitNotice();
        const actionsRow = notice.props.children[2];
        expect(actionsRow.props.children[0]).toBeFalsy();
        // The active cap still offers it, and still reads the slot count.
        expect(instance.getHabitLimitBody(AT_CAP)).toContain('5 habits at a time');
        expect(instance.getHabitLimitBody(5)).toContain('5 habits at a time');
    });

    it('names no upgrade on a platform with no store, and keeps the archive way out', () => {
        mockIsStorePlatform = false;
        try {
            const { instance } = buildWizard({ cachedEligibility: AT_CAP });
            const actions = (instance.renderHabitLimitNotice() as any).props.children[2].props.children;
            expect(actions[0]).toBeTruthy();
            expect(actions[1]).toBeFalsy();
            expect(instance.getHabitLimitBody({
                habitLimitReason: 'habit-start-limit-reached', habitStartLimit: 5, habitStartWindowDays: 30,
            })).toBe('Free accounts start 5 new habits every 30 days. You can start another when an earlier one passes that mark.');
        } finally {
            mockIsStorePlatform = true;
        }
    });

    it('only shows the notice when the cached eligibility says capped', () => {
        expect(buildWizard({ cachedEligibility: AT_CAP }).instance.renderHabitLimitNotice()).not.toBeNull();
        expect(buildWizard({ cachedEligibility: UNDER_CAP }).instance.renderHabitLimitNotice()).toBeNull();
        expect(buildWizard({ cachedEligibility: null }).instance.renderHabitLimitNotice()).toBeNull();
    });
});
