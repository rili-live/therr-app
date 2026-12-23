import {
    it, describe, expect, jest, beforeEach,
} from '@jest/globals';
import { Pressable } from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';

/**
 * "Invite a friend with a link" in the create wizard (#3009).
 *
 * The wizard's share button used to send a link to the app that created no pact, so someone whose
 * friends were not on the app could share it and still be stuck on the partner step. The link now
 * comes from a pact of their own, and the first friend to open it is in that pact.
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

jest.mock('../../main/utilities/pactLinkShare', () => ({ sharePactLink: jest.fn() }));

// Imported after the mocks above deliberately — the screen pulls in a chain of
// native modules at import time.
import Toast from 'react-native-toast-message';
import { logEvent } from '@react-native-firebase/analytics';
import { sharePactLink } from '../../main/utilities/pactLinkShare';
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

const mockSharePactLink = sharePactLink as jest.Mock<any>;

const findLinkOption = (instance: any) => flattenElements(instance.renderStep2()).find((el: any) => (
    el.type === Pressable && el.props.accessibilityLabel === instance.translate('pages.pacts.linkInvite.wizardOptionTitle')
));

const renderFooterButton = (instance: any) => {
    const [footer] = flattenElements(instance.renderFooter())
        .filter((el: any) => el.type === SafeAreaInsetsContext.Consumer)
        .map((el: any) => el.props.children({ top: 0, bottom: 0, left: 0, right: 0 }));

    return flattenElements(footer).find((el: any) => typeof el.props?.title === 'string');
};

const loggedEvents = () => (logEvent as any).mock.calls.map(([, name, params]: any[]) => [name, params]);

const EXISTING = { params: { habitGoalId: 'goal-1', habitName: 'Read' } };

describe('inviting with a link from the create wizard', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        mockSharePactLink.mockResolvedValue(true);
    });

    const buildReview = (state: Record<string, any> = {}) => {
        const built = buildWizard({ step: 'review', isLinkPact: true, customHabitName: 'Read', ...state });
        built.instance.confirmHabitCapacity = jest.fn(() => Promise.resolve(true)) as any;
        built.instance.resolveHabitGoalId = jest.fn(() => Promise.resolve('goal-1')) as any;
        return built;
    };

    it('leads from the partner step to its own review, without the solo unlock', () => {
        const { instance } = buildWizard({ step: 'partners', isBuddyPact: true });

        findLinkOption(instance).props.onPress();

        expect(instance.state).toMatchObject({ step: 'review', isLinkPact: true, isBuddyPact: false });
        expect(renderFooterButton(instance).props.title).toBe(instance.translate('pages.pacts.linkInvite.createCta'));
    });

    it('is not offered once a friend is selected, and back undoes it', () => {
        const { instance } = buildWizard({ step: 'partners', selectedPartnerIds: ['friend'] });
        expect(findLinkOption(instance)).toBeUndefined();

        const { instance: review } = buildReview();
        review.handleBack();
        expect(review.state).toMatchObject({ step: 'partners', isLinkPact: false });
    });

    it('creates a pact, shares its link and opens the pact', async () => {
        const { instance, props } = buildReview();

        await renderFooterButton(instance).props.onPress();

        expect(props.createPact).toHaveBeenCalledTimes(1);
        expect(props.createPact.mock.calls[0][0]).toMatchObject({ habitGoalId: 'goal-1' });
        expect(props.createPact.mock.calls[0][0]).not.toHaveProperty('partnerUserId');
        expect(props.createPact.mock.calls[0][0]).not.toHaveProperty('isOpen');
        expect(mockSharePactLink).toHaveBeenCalledWith(expect.objectContaining({ pactId: 'pact-1', habitName: 'Read' }));
        expect(props.navigation.replace).toHaveBeenCalledWith('PactDetail', { pactId: 'pact-1' });
        expect(loggedEvents().map(([name]: any[]) => name)).toEqual(['habit_pact_create', 'habit_invite_sent']);
    });

    it('counts no invite when the share sheet is dismissed', async () => {
        mockSharePactLink.mockResolvedValue(false);
        const { instance } = buildReview();

        await renderFooterButton(instance).props.onPress();

        expect(loggedEvents().map(([name]: any[]) => name)).toEqual(['habit_pact_create']);
    });

    it('still opens the pact when the link cannot be made, so it can be shared from there', async () => {
        mockSharePactLink.mockRejectedValue({ statusCode: 500 });
        const { instance, props } = buildReview();

        await renderFooterButton(instance).props.onPress();

        expect(Toast.show).toHaveBeenCalledWith(expect.objectContaining({ type: 'error' }));
        expect(props.navigation.replace).toHaveBeenCalledWith('PactDetail', { pactId: 'pact-1' });
        expect(instance.state.isSending).toBe(false);
    });

    it('stays on the review when the pact cannot be created', async () => {
        const { instance, props } = buildReview();
        props.createPact.mockRejectedValue({ statusCode: 500 });

        await renderFooterButton(instance).props.onPress();

        expect(mockSharePactLink).not.toHaveBeenCalled();
        expect(props.navigation.replace).not.toHaveBeenCalled();
        expect(Toast.show).toHaveBeenCalledWith(expect.objectContaining({
            text1: instance.translate('pages.pacts.linkInvite.createError'),
        }));
    });

    it('shares from the pact the user already hosts on the habit rather than making a second', async () => {
        const { instance, props } = buildReview();
        props.route = EXISTING;
        props.habits.pacts = [
            { id: 'theirs', habitGoalId: 'goal-1', creatorUserId: 'maya', status: 'active' },
            { id: 'ended', habitGoalId: 'goal-1', creatorUserId: 'me', status: 'expired' },
            { id: 'mine', habitGoalId: 'goal-1', creatorUserId: 'me', status: 'pending' },
        ];

        await renderFooterButton(instance).props.onPress();

        expect(props.createPact).not.toHaveBeenCalled();
        expect(mockSharePactLink).toHaveBeenCalledWith(expect.objectContaining({ pactId: 'mine' }));
    });

    it('falls back to the plain invite link when a full free account cannot turn its habit into a pact', async () => {
        const { instance, props } = buildReview();
        props.route = EXISTING;
        props.createPact.mockRejectedValue({ statusCode: 402, error: 'habit-limit-reached' });
        instance.onShareLink = jest.fn() as any;

        await renderFooterButton(instance).props.onPress();

        expect(instance.onShareLink).toHaveBeenCalledTimes(1);
        expect(props.navigation.navigate).not.toHaveBeenCalled();
        expect(Toast.show).not.toHaveBeenCalled();
    });
});
