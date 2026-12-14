import 'react-native';
import React from 'react';
import { Text, View } from 'react-native';

// Note: test renderer must be required after react-native.
import renderer, { act } from 'react-test-renderer';

import {
    it, describe, expect, jest,
} from '@jest/globals';

/**
 * The ways in to the Habits dashboard's Pacts view. It used to be a handshake button in the app's
 * top bar (#3463), which crowded the header. Now it is "View Your Habit Pacts" at the foot of the
 * habit list and the drawer's Habit Pacts item, both badged with invites awaiting the user's answer.
 */

jest.mock('therr-react/services', () => ({
    UsersService: { getLeaderboard: jest.fn() },
}));

jest.mock('react-native-toast-message', () => ({
    __esModule: true,
    default: { show: jest.fn(), hide: jest.fn() },
}));

jest.mock('../../main/utilities/permissionsOrchestrator', () => ({
    __esModule: true,
    default: { requestIfAppropriate: jest.fn() },
}));

// Pulled in transitively via constants; resolves its native module at import time.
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

// The celebration queue presents through the root navigator; stand in for a ready one so a
// streak celebration earned by a check-in actually takes the screen in these tests.
const mockRootNavigate = jest.fn();
jest.mock('../../main/components/RootNavigation', () => ({
    __esModule: true,
    navigationRef: { isReady: () => true },
    RootNavigation: { navigate: (...args: any[]) => (mockRootNavigate as any)(...args) },
}));

// Imported after the mocks above deliberately — the screen pulls in a chain of
// native modules at import time.
import { HabitsDashboard } from '../../main/routes/Habits/Dashboard';
import translator from '../../main/utilities/translator';

const buildInstance = (pendingInvites: any[] = [], arePactsEnabled = true) => {
    const props: any = {
        user: { settings: { locale: 'en-us' }, details: { id: 'me' } },
        habits: {
            habitGoals: [], todayCheckins: [], streaks: [], pacts: [], activePacts: [], pendingInvites,
        },
        navigation: {
            navigate: jest.fn(), addListener: jest.fn(), setOptions: jest.fn(), isFocused: () => true,
        },
        route: { params: {} },
    };

    const instance = new HabitsDashboard(props);
    instance.setState = jest.fn((partial: any, callback?: () => void) => {
        instance.state = { ...instance.state, ...partial };
        callback?.();
    }) as any;
    instance.state = { ...instance.state, hasFetched: true, isOpenPactSupported: false };
    instance.arePactsEnabled = () => arePactsEnabled;

    return instance;
};

const mountFooter = (instance: any) => {
    let component: renderer.ReactTestRenderer;
    act(() => {
        component = renderer.create(<View>{instance.renderListFooter()}</View>);
    });
    return component!.root;
};
const findLink = (root: any) => root.findAll(
    (node: any) => node.props.testID === 'dashboard-view-pacts-link' && typeof node.props.onPress === 'function',
)[0];
const allText = (root: any) => root.findAllByType(Text).map((node: any) => node.props.children).join(' ');

describe('"View Your Habit Pacts" at the foot of the habit list', () => {
    it('opens the Pacts view at its top, and Android back returns to the list', () => {
        const instance: any = buildInstance();
        const scrollToOffset = jest.fn();
        instance.listRef = { current: { scrollToOffset } };

        const link = findLink(mountFooter(instance));
        expect(link.props.accessibilityLabel).toBe('View Your Habit Pacts');
        act(() => link.props.onPress());

        expect(instance.state.activeTab).toBe('pacts');
        expect(scrollToOffset).toHaveBeenCalledWith({ offset: 0, animated: false });
        expect(instance.handleHardwareBack()).toBe(true);
        expect(instance.state.activeTab).toBe('todo');
    });

    it('is badged with the invites waiting on the user, as the tab bar is', () => {
        const root = mountFooter(buildInstance([{ id: 'p1' }, { id: 'p2' }]));

        expect(findLink(root).props.accessibilityLabel).toBe('View Your Habit Pacts, 2 invites need your answer');
        expect(allText(root)).toContain('2');
    });

    it('is not shown in the Pacts view itself, or where pacts are off', () => {
        const inPacts: any = buildInstance();
        inPacts.state = { ...inPacts.state, activeTab: 'pacts' };
        expect(findLink(mountFooter(inPacts))).toBeUndefined();

        expect(findLink(mountFooter(buildInstance([], false)))).toBeUndefined();
    });

    it('waits for the first fetch, rather than offering pacts over a loader', () => {
        const instance: any = buildInstance();
        instance.state = { ...instance.state, hasFetched: false };

        expect(findLink(mountFooter(instance))).toBeUndefined();
    });
});

describe('the drawer\'s Habit Pacts item', () => {
    // The drawer sends the same `initialTab` every time; only its request id changes. Without
    // it, a second tap after going back to the list would leave the user on the list.
    it('opens the Pacts view again on a repeated request to the same tab', () => {
        const instance: any = buildInstance();
        const prevProps = { ...instance.props, route: { params: { initialTab: 'pacts', tabRequestId: 1 } } };
        instance.state = { ...instance.state, activeTab: 'todo' };
        instance.props = { ...instance.props, route: { params: { initialTab: 'pacts', tabRequestId: 2 } } };

        instance.componentDidUpdate(prevProps, instance.state);

        expect(instance.state.activeTab).toBe('pacts');
    });

    it('leaves the user\'s tab alone on an update that is not a new request', () => {
        const instance: any = buildInstance();
        const params = { initialTab: 'pacts', tabRequestId: 1 };
        instance.props = { ...instance.props, route: { params } };
        instance.state = { ...instance.state, activeTab: 'todo' };

        instance.componentDidUpdate({ ...instance.props, route: { params: { ...params } } }, instance.state);

        expect(instance.state.activeTab).toBe('todo');
    });

    it('has its strings in all three locales', () => {
        ['en-us', 'es', 'fr-ca'].forEach((locale) => {
            ['components.headerMenuRight.menuItems.pacts', 'components.headerMenuRight.menuItems.pactsWithInvites'].forEach((key) => {
                const value = translator(locale, key, { count: 2 });
                expect(value).not.toContain(key);
                expect(value).not.toMatch(/\{/);
            });
        });
    });
});
