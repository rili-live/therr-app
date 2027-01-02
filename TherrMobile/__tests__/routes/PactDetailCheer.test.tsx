import {
    it, describe, expect, jest, beforeEach,
} from '@jest/globals';

/** Cheering a member from the pact screen (#3862). The button is in PactMemberRowCheer.test.tsx. */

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

const member: any = { userId: 'sam', firstName: 'Sam', status: 'active', cheeredToday: false };

const buildInstance = (cheerPactMember: any) => {
    const instance: any = new PactDetail({
        user: { settings: {}, details: { id: 'me' } },
        habits: { habitGoals: [], pacts: [], activePacts: [], pendingInvites: [] },
        navigation: { navigate: jest.fn(), goBack: jest.fn(), setOptions: jest.fn() },
        route: { params: { pactId: 'pact-1' } },
        cheerPactMember,
    } as any);
    instance.setState = jest.fn((update: any) => {
        Object.assign(instance.state, typeof update === 'function' ? update(instance.state) : update);
    });
    instance.handleRefresh = jest.fn();
    return instance;
};

describe('PactDetail: cheering a member', () => {
    beforeEach(() => {
        (Toast.show as jest.Mock).mockClear();
    });

    it('sends the cheer, blocks a second tap meanwhile, and says it went', async () => {
        const cheerPactMember = jest.fn(() => Promise.resolve({ isAlreadySent: false }));
        const instance = buildInstance(cheerPactMember);

        const cheer = instance.handleCheer(member);
        expect(instance.state.cheeringUserIds).toEqual(['sam']);
        await cheer;

        expect(cheerPactMember).toHaveBeenCalledWith('pact-1', 'sam');
        expect(instance.state.cheeringUserIds).toEqual([]);
        expect(Toast.show).toHaveBeenCalledWith(expect.objectContaining({ type: 'success', text1: 'You cheered Sam on!' }));
    });

    it('says so when today\'s cheer was already sent, such as from another phone', async () => {
        const instance = buildInstance(jest.fn(() => Promise.resolve({ isAlreadySent: true })));

        await instance.handleCheer(member);

        expect(Toast.show).toHaveBeenCalledWith(expect.objectContaining({ text1: 'You already cheered Sam on today' }));
    });

    it('shows why the server refused, and reloads the pact', async () => {
        const instance = buildInstance(jest.fn(() => Promise.reject({ statusCode: 400, message: 'Not in this pact' })));

        await instance.handleCheer(member);

        expect(Toast.show).toHaveBeenCalledWith(expect.objectContaining({ type: 'error', text2: 'Not in this pact' }));
        expect(instance.handleRefresh).toHaveBeenCalled();
        expect(instance.state.cheeringUserIds).toEqual([]);
    });

    it('reloads on return from another screen, but not on its own first focus', () => {
        const instance = buildInstance(jest.fn());

        instance.handleFocus();
        expect(instance.handleRefresh).not.toHaveBeenCalled();

        instance.wasBlurred = true;
        instance.handleFocus();
        expect(instance.handleRefresh).toHaveBeenCalledTimes(1);
    });
});
