import {
    it, describe, expect, jest,
} from '@jest/globals';

/**
 * Every habits screen a push can open about one particular thing starts over when that thing
 * changes (#3745). Without it a second push swaps the id under a screen still showing the first:
 * in the chat, the header and Send belonged to one pact and the messages to another.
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

// Imported after the mocks above deliberately: these screens pull in native modules at import time.
import PactDetail from '../../main/routes/Pacts/PactDetail';
import PactChat from '../../main/routes/Pacts/PactChat';
import HabitDetail from '../../main/routes/Habits/HabitDetail';
import ChallengeDetail from '../../main/routes/Challenges/ChallengeDetail';

describe('screens opened by a habits push', () => {
    it.each([
        ['PactDetail', PactDetail, 'pactId'],
        ['PactChat', PactChat, 'pactId'],
        ['HabitDetail', HabitDetail, 'habitGoalId'],
        ['ChallengeDetail', ChallengeDetail, 'joinToken'],
    ] as [string, any, string][])('%s is keyed by what it shows', (_name, Screen, param) => {
        const keyFor = (params: any) => Screen({ route: { params } }).key;

        expect(keyFor({ [param]: 'first' })).not.toBe(keyFor({ [param]: 'second' }));
        expect(keyFor({ [param]: 'first', source: 'push' })).toBe(keyFor({ [param]: 'first' }));
    });
});
