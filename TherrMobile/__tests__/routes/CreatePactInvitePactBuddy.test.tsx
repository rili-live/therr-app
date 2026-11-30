import {
    it, describe, expect, jest, beforeEach,
} from '@jest/globals';
import { Pressable } from 'react-native';
import Toast from 'react-native-toast-message';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';

/**
 * "Find me a pact buddy" from the create wizard (users-service handlers/pactBuddies.ts). Harness
 * shared with CreatePactInviteOpenPact.test.tsx.
 *
 * Original note, for the open-pact path this sits beside:
 * Posting an open pact from the create wizard with nobody invited.
 *
 * Opening a pact to the public used to be possible only from a switch at the foot of the review
 * step, shown after choosing a friend. Someone with no friends on the app, the person an open pact
 * exists for, could only start a solo habit, which creates no pact and so nothing to open. The
 * partner step now offers "post an open pact" near the top, and the review it leads to creates a
 * pact with no invitee, open to join requests.
 */

jest.mock('react-native-toast-message', () => ({
    __esModule: true,
    default: { show: jest.fn() },
}));

jest.mock('../../main/utilities/permissionsOrchestrator', () => ({
    __esModule: true,
    default: { requestIfAppropriate: jest.fn() },
}));

jest.mock('@react-native-firebase/analytics', () => ({
    getAnalytics: jest.fn(() => ({})),
    logEvent: jest.fn(() => Promise.resolve()),
}));

const mockFindPactBuddy = jest.fn<any>();
jest.mock('therr-react/services', () => {
    const actual: any = jest.requireActual('therr-react/services');
    return {
        ...actual,
        PactsService: { ...actual.PactsService, findPactBuddy: (...args: any[]) => mockFindPactBuddy(...args) },
    };
});

// Imported after the mocks above deliberately — the screen pulls in a chain of
// native modules at import time.
import { CreatePactInvite } from '../../main/routes/Pacts/CreatePactInvite';

const flattenElements = (node: any, collected: any[] = []): any[] => {
    if (Array.isArray(node)) {
        node.forEach((child) => flattenElements(child, collected));
        return collected;
    }
    if (!node || typeof node !== 'object') {
        return collected;
    }
    collected.push(node);
    flattenElements(node.props?.children, collected);
    return collected;
};

const buildWizard = (state: Record<string, any> = {}) => {
    const props: any = {
        user: { settings: {}, isAuthenticated: true, details: { id: 'me' } },
        habits: { templates: [], habitGoals: [], pacts: [] },
        userConnections: { connections: [] },
        navigation: {
            navigate: jest.fn(), replace: jest.fn(), goBack: jest.fn(), setOptions: jest.fn(),
        },
        route: { params: {} },
        getTemplates: jest.fn(),
        createGoal: jest.fn(),
        bulkInvitePact: jest.fn(),
        createPact: jest.fn(() => Promise.resolve({ id: 'pact-1' })),
        startUserHabit: jest.fn(),
        getUserHabitEligibility: jest.fn(),
        searchUsers: jest.fn(),
    };

    const instance = new CreatePactInvite(props);
    instance.state = { ...instance.state, ...state };
    instance.setState = jest.fn((update: any, callback?: () => void) => {
        instance.state = { ...instance.state, ...(typeof update === 'function' ? update(instance.state) : update) };
        callback?.();
    }) as any;

    return { instance, props };
};

const renderFooterButton = (instance: any) => {
    const [footer] = flattenElements(instance.renderFooter())
        .filter((el: any) => el.type === SafeAreaInsetsContext.Consumer)
        .map((el: any) => el.props.children({ top: 0, bottom: 0, left: 0, right: 0 }));

    return flattenElements(footer).find((el: any) => typeof el.props?.title === 'string');
};

const findBuddyOption = (tree: any, instance: any) => flattenElements(tree).find((el: any) => (
    el.type === Pressable && el.props.accessibilityLabel === instance.translate('pages.pacts.buddy.wizardOptionTitle')
));

describe('finding a pact buddy from the create wizard', () => {
    beforeEach(() => {
        jest.clearAllMocks();
    });

    it('offers the buddy row on a new habit, above the open pact, and not on an existing one', () => {
        const { instance } = buildWizard({ step: 'partners', isOpenPactSupported: true });
        const options = flattenElements(instance.renderStep2()).filter((el: any) => el.type === Pressable);
        const buddyIndex = options.findIndex((el: any) => el.props.accessibilityLabel === instance.translate('pages.pacts.buddy.wizardOptionTitle'));
        const openIndex = options.findIndex((el: any) => el.props.accessibilityLabel
            === instance.translate('pages.pacts.openPact.wizardOptionTitleAfterBuddy'));

        expect(buddyIndex).toBeGreaterThan(-1);
        expect(openIndex).toBeGreaterThan(buddyIndex);

        const { instance: existing } = buildWizard({ step: 'partners', isOpenPactSupported: true });
        existing.getExistingHabit = jest.fn(() => ({ id: 'goal-1' })) as any;
        expect(findBuddyOption(existing.renderStep2(), existing)).toBeUndefined();
    });

    it('goes straight to a buddy review, without the solo unlock, and clears an open-pact choice', () => {
        const { instance } = buildWizard({ step: 'partners', isOpenPactSupported: true, isOpenPact: true });

        findBuddyOption(instance.renderStep2(), instance).props.onPress();

        expect(instance.state.isBuddyPact).toBe(true);
        expect(instance.state.isOpenPact).toBe(false);
        expect(instance.state.step).toBe('review');
        expect(renderFooterButton(instance).props.title).toBe(instance.translate('pages.pacts.buddy.findCta'));
    });

    it('lands on the buddy\'s pact when someone was waiting', async () => {
        mockFindPactBuddy.mockResolvedValue({
            data: { status: 'matched', pact: { id: 'their-pact' }, buddy: { id: 'them', userName: 'sam_runs' } },
        });
        const { instance, props } = buildWizard({ step: 'review', isBuddyPact: true });
        instance.confirmHabitCapacity = jest.fn(() => Promise.resolve(true)) as any;
        instance.resolveHabitGoalId = jest.fn(() => Promise.resolve('goal-1')) as any;

        await renderFooterButton(instance).props.onPress();

        expect(mockFindPactBuddy).toHaveBeenCalledWith(expect.objectContaining({ habitGoalId: 'goal-1' }));
        expect(props.createPact).not.toHaveBeenCalled();
        expect(props.startUserHabit).not.toHaveBeenCalled();
        expect(props.navigation.replace).toHaveBeenCalledWith('PactDetail', { pactId: 'their-pact' });
        expect((Toast.show as any).mock.calls[0][0].text1).toBe(instance.translate('pages.pacts.buddy.matchedToast', { userName: 'sam_runs' }));
    });

    it('lands on its own waiting pact when nobody was', async () => {
        mockFindPactBuddy.mockResolvedValue({ data: { status: 'searching', pact: { id: 'my-pact' } } });
        const { instance, props } = buildWizard({ step: 'review', isBuddyPact: true });
        instance.confirmHabitCapacity = jest.fn(() => Promise.resolve(true)) as any;
        instance.resolveHabitGoalId = jest.fn(() => Promise.resolve('goal-1')) as any;

        await renderFooterButton(instance).props.onPress();

        expect(props.navigation.replace).toHaveBeenCalledWith('PactDetail', { pactId: 'my-pact' });
        expect((Toast.show as any).mock.calls[0][0].text1).toBe(instance.translate('pages.pacts.buddy.searchingToast'));
    });

    it('says the habit is busy on a 409, and stays put', async () => {
        mockFindPactBuddy.mockRejectedValue({ response: { status: 409, data: {} } });
        const { instance, props } = buildWizard({ step: 'review', isBuddyPact: true });
        instance.confirmHabitCapacity = jest.fn(() => Promise.resolve(true)) as any;
        instance.resolveHabitGoalId = jest.fn(() => Promise.resolve('goal-1')) as any;

        await renderFooterButton(instance).props.onPress();

        expect(props.navigation.replace).not.toHaveBeenCalled();
        expect((Toast.show as any).mock.calls[0][0].text1).toBe(instance.translate('pages.pacts.buddy.busyError'));
        expect(instance.state.isSending).toBe(false);
    });

    it('does not ask for a retry when the person waiting cannot be paired (409 unavailable)', async () => {
        // The interceptor rejects with the response body, which carries the server's `reason`.
        mockFindPactBuddy.mockRejectedValue({ statusCode: 409, reason: 'unavailable', message: 'x' });
        const { instance, props } = buildWizard({ step: 'review', isBuddyPact: true });
        instance.confirmHabitCapacity = jest.fn(() => Promise.resolve(true)) as any;
        instance.resolveHabitGoalId = jest.fn(() => Promise.resolve('goal-1')) as any;

        await renderFooterButton(instance).props.onPress();

        expect(props.navigation.replace).not.toHaveBeenCalled();
        expect((Toast.show as any).mock.calls[0][0].text1).toBe(instance.translate('pages.pacts.buddy.unavailableError'));
    });

    it('drops the buddy choice on back', () => {
        const { instance } = buildWizard({ step: 'review', isBuddyPact: true });

        instance.handleBack();

        expect(instance.state.isBuddyPact).toBe(false);
        expect(instance.state.step).toBe('partners');
    });
});
