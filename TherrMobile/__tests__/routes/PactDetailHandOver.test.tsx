import {
    it, describe, expect, jest, beforeEach,
} from '@jest/globals';

/**
 * Handing the pact to another member from the pact screen (#3871). Who can be chosen is pinned in
 * PactMemberManagement.test.ts, and the dialog in HandOverPactModal.test.tsx.
 */

jest.mock('react-native-blob-util', () => ({ fetch: jest.fn(), wrap: jest.fn() }));

jest.mock('react-native-toast-message', () => ({
    __esModule: true,
    default: { show: jest.fn() },
}));

jest.mock('../../main/utilities/permissionsOrchestrator', () => ({
    __esModule: true,
    default: { requestIfAppropriate: jest.fn() },
}));

jest.mock('@notifee/react-native', () => ({
    __esModule: true,
    default: {},
    AndroidImportance: { DEFAULT: 3, HIGH: 4, LOW: 2 },
    AndroidChannel: {},
}));

jest.mock('react-native-image-crop-picker', () => ({
    __esModule: true,
    default: { openPicker: jest.fn(), openCamera: jest.fn() },
}));

jest.mock('@react-native-firebase/analytics', () => ({
    __esModule: true,
    getAnalytics: jest.fn(() => ({})),
    logEvent: jest.fn(() => Promise.resolve()),
}));

jest.mock('react-native-permissions', () => ({
    __esModule: true,
    requestMultiple: jest.fn(() => Promise.resolve({})),
    checkMultiple: jest.fn(() => Promise.resolve({})),
    check: jest.fn(() => Promise.resolve('granted')),
    request: jest.fn(() => Promise.resolve('granted')),
    PERMISSIONS: { IOS: {}, ANDROID: {} },
    RESULTS: { GRANTED: 'granted', DENIED: 'denied', BLOCKED: 'blocked' },
}));

// Imported after the mocks above deliberately — PactDetail pulls in a chain of
// native modules at import time.
import Toast from 'react-native-toast-message';
import { PactDetail } from '../../main/routes/Pacts/PactDetail';

const member: any = { userId: 'sam', firstName: 'Sam', status: 'active', daysSinceActive: 2 };

const buildInstance = (handOverPact: any) => {
    const props: any = {
        user: { settings: {}, details: { id: 'me' } },
        habits: { habitGoals: [], pacts: [], activePacts: [], pendingInvites: [] },
        navigation: { navigate: jest.fn(), goBack: jest.fn(), setOptions: jest.fn() },
        route: { params: { pactId: 'pact-1' } },
        handOverPact,
    };
    const instance: any = new PactDetail(props);
    instance.setState = jest.fn();
    instance.handleRefresh = jest.fn();
    return { instance, props };
};

describe('PactDetail — handing the pact over', () => {
    beforeEach(() => {
        (Toast.show as jest.Mock).mockClear();
    });

    it('hands it over, says who runs it now, and stays on the pact', async () => {
        const handOverPact = jest.fn(() => Promise.resolve({}));
        const { instance, props } = buildInstance(handOverPact);

        await instance.handleHandOver(member);

        expect(handOverPact).toHaveBeenCalledWith('pact-1', 'sam');
        expect(Toast.show).toHaveBeenCalledWith(expect.objectContaining({
            type: 'success', text2: expect.stringContaining('Sam'),
        }));
        expect(instance.setState).toHaveBeenLastCalledWith({ isHandingOver: false, isHandOverVisible: false });
        expect(instance.handleRefresh).toHaveBeenCalled();
        expect(props.navigation.goBack).not.toHaveBeenCalled();
    });

    it('shows why the server refused, and reloads the pact, which has likely changed', async () => {
        const { instance } = buildInstance(jest.fn(() => Promise.reject({
            statusCode: 409, message: 'That person can\'t take over this pact right now.',
        })));

        await instance.handleHandOver(member);

        expect(Toast.show).toHaveBeenCalledWith(expect.objectContaining({
            type: 'error', text2: 'That person can\'t take over this pact right now.',
        }));
        expect(instance.handleRefresh).toHaveBeenCalled();
    });

    // A screen frozen behind others is unmounted as far as React says, and comes back with its state (#3763).
    it('ends the wait on a frozen screen, which would come back with a dialog that cannot be closed', async () => {
        const { instance } = buildInstance(jest.fn(() => Promise.resolve({})));
        instance.isUnmounted = true;

        await instance.handleHandOver(member);

        expect(instance.setState).toHaveBeenLastCalledWith({ isHandingOver: false, isHandOverVisible: false });
    });
});
