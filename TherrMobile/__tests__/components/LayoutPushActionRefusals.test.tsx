import {
    it, describe, expect, jest, beforeEach,
} from '@jest/globals';
import { PushNotifications } from 'therr-js-utilities/constants';

/**
 * Accept, Renew and Check in can be tapped on the push itself. Each takes a habit slot, so at the
 * free-tier cap the server answers 402. The push handler showed that as a plain error, while the
 * same tap inside the app opened the upgrade screen (#3743).
 */

jest.mock('@notifee/react-native', () => ({
    __esModule: true,
    default: {},
    EventType: { PRESS: 1, ACTION_PRESS: 2 },
    AndroidImportance: { DEFAULT: 3, HIGH: 4, LOW: 2 },
    AndroidStyle: {},
    TriggerType: {},
    RepeatFrequency: {},
}));

jest.mock('react-native-permissions', () => ({
    __esModule: true,
    checkMultiple: jest.fn(() => Promise.resolve({})),
    requestMultiple: jest.fn(() => Promise.resolve({})),
    PERMISSIONS: { IOS: {}, ANDROID: {} },
    RESULTS: { GRANTED: 'granted', DENIED: 'denied', BLOCKED: 'blocked' },
}));

jest.mock('@invertase/react-native-apple-authentication', () => ({ __esModule: true, appleAuth: {} }));
jest.mock('@react-native-firebase/analytics', () => ({ __esModule: true, getAnalytics: jest.fn(), logEvent: jest.fn(), logScreenView: jest.fn() }));
jest.mock('@react-native-firebase/messaging', () => ({ __esModule: true }));
jest.mock('@react-native-firebase/crashlytics', () => ({ __esModule: true }));
jest.mock('react-native-image-crop-picker', () => ({ __esModule: true, default: {} }));
jest.mock('react-native-blob-util', () => ({ __esModule: true, default: {} }));
jest.mock('@logrocket/react-native', () => ({ __esModule: true, default: {} }));

jest.mock('@react-navigation/native-stack', () => ({ __esModule: true, createNativeStackNavigator: () => ({}) }));
jest.mock('react-native-bootsplash', () => ({ __esModule: true, default: {} }));
jest.mock('react-native-actions-sheet', () => ({ __esModule: true, SheetManager: {}, Sheets: {} }));
jest.mock('react-native-gesture-handler', () => ({ __esModule: true }));
jest.mock('@react-native-clipboard/clipboard', () => ({ __esModule: true, default: {} }));
// The rest of what the app shell renders. None of it takes part in a push tap.
jest.mock('../../main/routes/Connect', () => ({ __esModule: true, DEFAULT_PAGE_SIZE: 50 }));
jest.mock('../../main/socket-io-middleware', () => ({ __esModule: true, socketIO: {}, updateSocketToken: jest.fn() }));
jest.mock('../../main/components/HeaderMenuRight', () => ({ __esModule: true, default: () => null }));
jest.mock('../../main/components/HeaderMenuLeft', () => ({ __esModule: true, default: () => null }));

jest.mock('../../main/routes', () => ({ __esModule: true, default: [] }));

const mockNavigate = jest.fn();
jest.mock('../../main/components/RootNavigation', () => ({
    __esModule: true,
    navigationRef: {},
    RootNavigation: { navigate: (...args: any[]) => mockNavigate(...args) },
}));

const mockToast = { success: jest.fn(), error: jest.fn(), info: jest.fn() };
jest.mock('../../main/utilities/toasts', () => ({
    __esModule: true,
    showToast: {
        success: (...args: any[]) => mockToast.success(...args),
        error: (...args: any[]) => mockToast.error(...args),
        info: (...args: any[]) => mockToast.info(...args),
    },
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
                featureFlags: { ...config.featureFlags, ENABLE_HABITS_LIFETIME_OFFER: true },
            };
        },
    };
});

import { UsersService } from 'therr-react/services';
import { EventType } from '@notifee/react-native';
import { Layout } from '../../main/components/Layout';

const CAP_REFUSAL = { statusCode: 402, message: 'Free accounts can track 3 habits.', error: 'habit-limit-reached', limit: 3 };
const SERVER_ERROR = { statusCode: 500, message: 'SQL:PACTS_ROUTES:ERROR' };

const press = async (actionId: string, props: any) => {
    const instance: any = new Layout({ user: { details: { id: 'me' }, settings: {} }, ...props } as any);

    await instance.handleNotifeeNotificationEvent({
        type: EventType.ACTION_PRESS,
        detail: {
            notification: { id: 'n-1', data: { pactId: 'pact-1', habitGoalId: 'goal-1' } },
            pressAction: { id: actionId },
        },
    }, true);
};

const { pactAccept, pactRenew, habitCheckin } = PushNotifications.PressActionIds;

describe('push action buttons at the free habit limit', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        jest.spyOn(UsersService, 'isAuthorized').mockReturnValue(true);
    });

    it.each([
        ['Accept', pactAccept, 'acceptPact', 'PactDetail', { pactId: 'pact-1' }, 'pact-accept'],
        ['Renew', pactRenew, 'renewPact', 'PactDetail', { pactId: 'pact-1', renewEarlyPactId: 'pact-1' }, 'pact-renew'],
        ['Check in', habitCheckin, 'createCheckin', 'HabitDetail', { habitGoalId: 'goal-1' }, 'push-checkin'],
    ])('%s opens the upgrade screen on top of where the tap leads', async (_label, actionId, prop, route, params, source) => {
        await press(actionId, { [prop]: jest.fn(() => Promise.reject(CAP_REFUSAL)) });

        expect(mockNavigate.mock.calls).toEqual([
            [route, params],
            ['UpgradePaywall', { reason: 'habit-limit-reached', limit: 3, source }],
        ]);
        expect(mockToast.error).not.toHaveBeenCalled();
    });

    it.each([
        ['Accept', pactAccept, 'acceptPact', 'PactDetail'],
        ['Renew', pactRenew, 'renewPact', 'PactDetail'],
        ['Check in', habitCheckin, 'createCheckin', 'HabitDetail'],
    ])('%s still shows any other failure as an error', async (_label, actionId, prop, route) => {
        await press(actionId, { [prop]: jest.fn(() => Promise.reject(SERVER_ERROR)) });

        expect(mockNavigate.mock.calls.map(([name]) => name)).toEqual([route]);
        expect(mockToast.error).toHaveBeenCalledTimes(1);
    });
});
