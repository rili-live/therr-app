import renderer, { act } from 'react-test-renderer';
import {
    it, describe, expect, jest,
} from '@jest/globals';

jest.mock('react-native-toast-message', () => ({
    __esModule: true,
    default: { show: jest.fn() },
}));

// Reaches for permissions/native modules at import time.
jest.mock('../../main/utilities/permissionsOrchestrator', () => ({
    __esModule: true,
    default: { requestIfAppropriate: jest.fn() },
}));

// Pulled in transitively via MainButtonMenu -> constants; throws under Jest
// because it resolves its native module at import time.
jest.mock('@notifee/react-native', () => ({
    __esModule: true,
    default: {},
    AndroidImportance: { DEFAULT: 3, HIGH: 4, LOW: 2 },
    AndroidChannel: {},
}));

// Pulled in transitively via components/Habits -> CheckinProofSheet; resolves
// its native module at import time.
jest.mock('react-native-image-crop-picker', () => ({
    __esModule: true,
    default: { openPicker: jest.fn(), openCamera: jest.fn() },
}));

// Constructs a NativeEventEmitter at import time, which throws under Jest.
// Pulled in by the dashboard for check-in proof uploads — which arrived on this
// screen when the pacts list merged into it.
jest.mock('react-native-blob-util', () => ({
    __esModule: true,
    default: { fetch: jest.fn(), wrap: jest.fn() },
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

// Imported after the mocks above: the screen pulls in native modules at import time.
import { WeeklyRecap } from '../../main/routes/WeeklyRecap';
import { buildStyles as buildHabitStyles } from '../../main/styles/habits';

const { styles } = buildHabitStyles('light') as any;

const renderDay = (status: string, locale = 'en-us', checkinCount = 0) => {
    const instance = new WeeklyRecap({
        user: { settings: { locale, mobileThemeName: 'light' }, details: { id: 'me' } },
        navigation: { navigate: jest.fn() },
        route: {},
    } as any);
    let component: renderer.ReactTestRenderer;
    act(() => {
        component = renderer.create(instance.renderDay({
            date: '2026-12-25', dow: 4, status, checkinCount,
        } as any));
    });
    const [dot] = component!.root.findAll((node: any) => !!node.props?.accessibilityLabel);
    return { label: dot.props.accessibilityLabel, dotStyle: dot.props.style, text: JSON.stringify(component!.toJSON()) };
};

/**
 * Since #3889 a week with rest days can be headed "A perfect week.", so a rest day must not look
 * like a missed one, which is an empty ring (#3893).
 */
describe('WeeklyRecap day strip', () => {
    it('shows a rest day without the empty ring a missed day has', () => {
        const rest = renderDay('rest');
        const missed = renderDay('missed');

        expect(rest.dotStyle).toContainEqual(styles.weeklyRecapDayDotRest);
        expect(rest.text).toContain('–');
        expect(missed.dotStyle).not.toContainEqual(styles.weeklyRecapDayDotRest);
        expect(missed.text).not.toContain('–');
    });

    it.each(['en-us', 'es', 'fr-ca'])('has a label for every day status in %s', (locale) => {
        const labels = ['upheld', 'frozen', 'missed', 'rest'].map((status) => renderDay(status, locale).label);

        labels.forEach((label) => {
            expect(label).toContain('2026-12-25');
            expect(label).not.toContain('dayStatus');
        });
        expect(new Set(labels).size).toBe(4);
    });
});
