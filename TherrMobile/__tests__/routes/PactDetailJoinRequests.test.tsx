import {
    it, describe, expect, jest, beforeEach,
} from '@jest/globals';

/**
 * Approving an open-pact join request from the pact detail screen.
 *
 * The server may hold an approval because the requester has no free habit slot: they are invited,
 * not in. The screen must say so instead of "{name} joined your pact". These tests run the real
 * therr-react action with only the network stubbed, because the flag crosses both packages: the
 * action re-reads the pact after approving, and one that returns only that pact drops the flag
 * without any error.
 */

const mockAxios: any = jest.fn();
jest.mock('react-native-blob-util', () => ({ fetch: jest.fn(), wrap: jest.fn() }));

jest.mock('axios', () => ({ __esModule: true, default: (...args: any[]) => mockAxios(...args) }));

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
import { logEvent } from '@react-native-firebase/analytics';
import { HabitActions } from 'therr-react/redux/actions';
import { PactDetail } from '../../main/routes/Pacts/PactDetail';

const PACT = { id: 'pact-1', creatorUserId: 'me', status: 'active', members: [] };
const REQUEST: any = { id: 'request-1', requesterUserName: 'ana' };

const buildInstance = () => {
    const dispatch = jest.fn();
    const props: any = {
        user: { settings: {}, details: { id: 'me' } },
        habits: { habitGoals: [], pacts: [PACT], activePacts: [PACT], pendingInvites: [] },
        navigation: { navigate: jest.fn(), setParams: jest.fn(), setOptions: jest.fn() },
        route: { params: { pactId: PACT.id } },
        approvePactJoinRequest: (id: string, requestId: string) => HabitActions.approvePactJoinRequest(id, requestId)(dispatch),
    };
    const instance: any = new PactDetail(props);
    instance.setState = jest.fn();
    instance.translate = (key: string, params?: any) => (params?.name ? `${key}|${params.name}` : key);

    return instance;
};

/** Answers the approve call with `approval`, and the re-read that follows it with the bare pact. */
const stubApproval = (approval: any) => mockAxios.mockImplementation(({ method }: any) => Promise.resolve({
    data: method === 'put' ? approval : PACT,
}));

const approve = async (instance: any) => {
    instance.handleAnswerJoinRequest(REQUEST, 'approve');
    await new Promise((resolve) => setImmediate(resolve));
};

describe('PactDetail — approving a join request', () => {
    beforeEach(() => {
        jest.clearAllMocks();
    });

    it('says the requester was told, not that they joined, when the approval is held for capacity', async () => {
        stubApproval({ ...PACT, awaitingCapacity: true });
        await approve(buildInstance());

        expect(Toast.show).toHaveBeenCalledTimes(1);
        expect(Toast.show).toHaveBeenCalledWith(expect.objectContaining({
            type: 'info',
            text1: 'pages.pacts.openPact.approvedAwaitingCapacityTitle',
            text2: 'pages.pacts.openPact.approvedAwaitingCapacityToast|ana',
        }));
        expect(logEvent).toHaveBeenCalledWith(
            expect.anything(),
            'habit_pact_join_approve',
            expect.objectContaining({ awaitingCapacity: 'true' }),
        );
    });

    it('says the requester joined when the approval went through', async () => {
        stubApproval(PACT);
        await approve(buildInstance());

        expect(Toast.show).toHaveBeenCalledTimes(1);
        expect(Toast.show).toHaveBeenCalledWith(expect.objectContaining({
            type: 'success',
            text1: 'pages.pacts.openPact.approvedToast|ana',
        }));
    });
});
