import {
    it, describe, expect, jest, beforeEach,
} from '@jest/globals';
import { Pressable } from 'react-native';

/**
 * Contacts matching on the pact wizard's partner step (#3014 C7).
 *
 * Friends with Habits used to ask for contacts as an onboarding stage, before the user had any
 * reason to share their address book. The ask now sits on the partner step, where the user is
 * choosing who to invite, and the matches it finds are rows they can pick.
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

const mockSyncMobileContacts: any = jest.fn();
jest.mock('../../main/utilities/contacts', () => ({
    synceMobileContacts: (...args: any[]) => mockSyncMobileContacts(...args),
}));

const mockMarkContactsSynced = jest.fn();
jest.mock('../../main/utilities/profileCompletion', () => ({
    markContactsSynced: (...args: any[]) => mockMarkContactsSynced(...args),
}));

const mockShowPermissionSettingsToast = jest.fn();
jest.mock('../../main/utilities/permissionSettings', () => ({
    showPermissionSettingsToast: (...args: any[]) => mockShowPermissionSettingsToast(...args),
}));

// Imported after the mocks above deliberately — the screen pulls in a chain of
// native modules at import time.
import { CreatePactInvite } from '../../main/routes/Pacts/CreatePactInvite';
import { getContactMatchPartners } from '../../main/utilities/pactConnections';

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

const buildWizard = (state: Record<string, any> = {}, userConnections: any = { connections: [] }) => {
    const props: any = {
        user: { settings: {}, isAuthenticated: true, details: { id: 'me' } },
        habits: { templates: [], habitGoals: [], pacts: [] },
        userConnections,
        navigation: {
            navigate: jest.fn(), replace: jest.fn(), goBack: jest.fn(), setOptions: jest.fn(),
        },
        route: { params: {} },
        getTemplates: jest.fn(),
        createGoal: jest.fn(),
        bulkInvitePact: jest.fn(),
        createPact: jest.fn(),
        startUserHabit: jest.fn(),
        getUserHabitEligibility: jest.fn(),
        searchUsers: jest.fn(),
    };

    const instance = new CreatePactInvite(props);
    instance.state = { ...instance.state, step: 'partners', ...state };
    instance.setState = jest.fn((update: any, callback?: () => void) => {
        instance.state = { ...instance.state, ...(typeof update === 'function' ? update(instance.state) : update) };
        callback?.();
    }) as any;

    return { instance, props };
};

const findContactsRow = (instance: any) => flattenElements(instance.renderStep2()).find((el: any) => (
    el.type === Pressable && el.props.accessibilityLabel === instance.translate('pages.pacts.wizard.contactsFindTitle')
));

const flushPromises = () => new Promise((resolve) => setImmediate(resolve));

describe('getContactMatchPartners', () => {
    it('drops the current user, listed friends, missing ids and duplicates', () => {
        const partners = getContactMatchPartners([
            { id: 'me', firstName: 'Me' },
            { id: 'friend-1', firstName: 'Already a friend' },
            { firstName: 'No id' },
            { id: 'a', firstName: 'Ana', phoneNumber: '+15555550100' },
            { id: 'a', firstName: 'Ana', email: 'ana@example.com' },
            { id: 'b', userName: 'bo' },
        ], 'me', new Set(['friend-1']));

        expect(partners).toEqual([
            { id: 'a', firstName: 'Ana', lastName: undefined, userName: undefined },
            { id: 'b', firstName: undefined, lastName: undefined, userName: 'bo' },
        ]);
    });

    it('treats a missing or malformed response as no matches', () => {
        expect(getContactMatchPartners(undefined, 'me')).toEqual([]);
        expect(getContactMatchPartners({} as any, 'me')).toEqual([]);
    });
});

describe('finding friends from contacts on the partner step', () => {
    beforeEach(() => {
        jest.clearAllMocks();
    });

    it('offers the contacts row before anything has been read', () => {
        const { instance } = buildWizard();
        expect(findContactsRow(instance)).toBeDefined();
        expect(mockSyncMobileContacts).not.toHaveBeenCalled();
    });

    it('hides the row while the user is searching by name', () => {
        const { instance } = buildWizard({ searchQuery: 'ana' });
        expect(findContactsRow(instance)).toBeUndefined();
    });

    it('lists matched contacts as selectable partners, leaving out existing friends', async () => {
        mockSyncMobileContacts.mockResolvedValueOnce({
            contacts: [],
            matchedUsers: [{ id: 'a', firstName: 'Ana' }, { id: 'friend-1', firstName: 'Fran' }],
        });
        const { instance } = buildWizard({}, {
            connections: [{ users: [{ id: 'me' }, { id: 'friend-1', firstName: 'Fran' }], requestStatus: 'complete' }],
        });

        findContactsRow(instance).props.onPress();
        await flushPromises();

        expect(mockMarkContactsSynced).toHaveBeenCalledWith('me');
        expect(instance.state.contactMatches).toEqual([{ id: 'a', firstName: 'Ana', lastName: undefined, userName: undefined }]);
        expect(instance.state.isSyncingContacts).toBe(false);
        expect(findContactsRow(instance)).toBeUndefined();

        const anaRow = flattenElements(instance.renderStep2()).find((el: any) => el.type === Pressable && el.key === 'a');
        anaRow.props.onPress();
        expect(instance.state.selectedPartnerIds).toEqual(['a']);
    });

    it('says so when no contact is on the app yet', async () => {
        mockSyncMobileContacts.mockResolvedValueOnce({ contacts: [], matchedUsers: [] });
        const { instance } = buildWizard();

        findContactsRow(instance).props.onPress();
        await flushPromises();

        const texts = flattenElements(instance.renderStep2()).map((el: any) => el.props?.children);
        expect(texts).toContain(instance.translate('pages.pacts.wizard.contactsNoMatches'));
    });

    it('keeps the row and explains itself after "Not now" on our own explainer', async () => {
        mockSyncMobileContacts.mockRejectedValueOnce(new Error('permissions-denied'));
        const { instance } = buildWizard();

        findContactsRow(instance).props.onPress();
        await flushPromises();

        expect(instance.state.contactMatches).toBeNull();
        expect(instance.state.contactsErrorKey).toBe('pages.createProfile.syncContacts.permissionsDenied');
        expect(mockMarkContactsSynced).not.toHaveBeenCalled();
        expect(mockShowPermissionSettingsToast).not.toHaveBeenCalled();
        expect(findContactsRow(instance)).toBeDefined();
    });

    it('leads to Settings once the OS has refused, and keeps the row (#3409)', async () => {
        mockSyncMobileContacts.mockRejectedValueOnce(Object.assign(new Error('permissions-denied'), { isDeniedByOS: true }));
        const { instance } = buildWizard();

        findContactsRow(instance).props.onPress();
        await flushPromises();

        expect(mockShowPermissionSettingsToast).toHaveBeenCalledWith(instance.translate, 'contacts');
        expect(instance.state.contactsErrorKey).toBe('');
        expect(instance.state.isSyncingContacts).toBe(false);
        expect(findContactsRow(instance)).toBeDefined();
    });

    it('keeps the row for a retry when the lookup fails, instead of saying nobody is here', async () => {
        mockSyncMobileContacts.mockResolvedValueOnce({ contacts: [], matchedUsers: [], isMatchingFailed: true });
        const { instance } = buildWizard();

        findContactsRow(instance).props.onPress();
        await flushPromises();

        expect(instance.state.contactMatches).toBeNull();
        expect(instance.state.contactsErrorKey).toBe('pages.createProfile.syncContacts.errorMessage');
        expect(instance.state.isSyncingContacts).toBe(false);
        expect(mockMarkContactsSynced).not.toHaveBeenCalled();
        expect(findContactsRow(instance)).toBeDefined();
    });
});
