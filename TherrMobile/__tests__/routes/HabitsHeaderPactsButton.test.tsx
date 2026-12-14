import 'react-native';
import React from 'react';
import { Text } from 'react-native';

// Note: test renderer must be required after react-native.
import renderer, { act } from 'react-test-renderer';

import {
    it, describe, expect, jest,
} from '@jest/globals';

/**
 * The Habits dashboard's Pacts button lives in the app's top bar, at the right of "My Habits"
 * (#3463). The dashboard hands it to Layout's custom header through the `headerRightAccessory`
 * screen option, which no other screen sets, so no other header changes.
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
import HabitsHeaderPactsButton from '../../main/components/Habits/HabitsHeaderPactsButton';
import { buildStyles } from '../../main/styles/habits';
import translator from '../../main/utilities/translator';

const themeHabits = buildStyles('light') as any;
const translate = (key: string, params?: any) => translator('en-us', key, params);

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
    instance.setState = jest.fn((partial: any) => {
        instance.state = { ...instance.state, ...partial };
    }) as any;
    instance.arePactsEnabled = () => arePactsEnabled;

    return instance;
};

const lastAccessory = (instance: any) => {
    const calls = instance.props.navigation.setOptions.mock.calls
        .filter((call: any[]) => 'headerRightAccessory' in call[0]);
    return calls[calls.length - 1]?.[0].headerRightAccessory;
};

const mountButton = (props: any) => {
    let component: renderer.ReactTestRenderer;
    act(() => {
        component = renderer.create(<HabitsHeaderPactsButton themeHabits={themeHabits} translate={translate} {...props} />);
    });
    return component!;
};
const findButton = (root: any) => root.findAll(
    (node: any) => node.props.testID === 'dashboard-pacts-button' && node.props.onPress,
)[0];
const findBadges = (root: any) => root.findAll((node: any) => node.props.style === themeHabits.styles.dashboardPactsBadge);

describe('HabitsHeaderPactsButton', () => {
    it('opens the Pacts view, badged with invites waiting on the user', () => {
        const onPress = jest.fn();
        const component = mountButton({ onPress, isPactsViewShown: false, pactInviteCount: 2 });
        const button = findButton(component.root);

        expect(button.props.accessibilityLabel).toBe('Pacts, 2 invites need your answer');
        expect(component.root.findAll((node: any) => node.props.testID === 'dashboard-pacts-button-pacts-icon')[0].props.name)
            .toBe('handshake');
        expect(findBadges(component.root)[0].findAllByType(Text).map((node: any) => node.props.children)).toEqual(['2']);
        button.props.onPress();
        expect(onPress).toHaveBeenCalledTimes(1);
        act(() => component.unmount());
    });

    it('caps the badge at 9+ and leaves it off with nothing to answer', () => {
        let component = mountButton({ onPress: jest.fn(), isPactsViewShown: false, pactInviteCount: 12 });
        expect(findBadges(component.root)[0].findAllByType(Text)[0].props.children).toBe('9+');
        act(() => component.unmount());

        component = mountButton({ onPress: jest.fn(), isPactsViewShown: false, pactInviteCount: 0 });
        expect(findButton(component.root).props.accessibilityLabel).toBe('Pacts');
        expect(findBadges(component.root)).toHaveLength(0);
        act(() => component.unmount());
    });

    it('shows the Habits icon in the Pacts view and goes back from there, without the badge', () => {
        const onPress = jest.fn();
        const component = mountButton({ onPress, isPactsViewShown: true, pactInviteCount: 2 });
        const button = findButton(component.root);

        expect(button.props.accessibilityLabel).toBe('Back to habits');
        expect(component.root.findAll((node: any) => node.props.testID === 'dashboard-pacts-button-habits-icon')[0].props.name)
            .toBe('check-circle');
        expect(findBadges(component.root)).toHaveLength(0);
        button.props.onPress();
        expect(onPress).toHaveBeenCalledTimes(1);
        act(() => component.unmount());
    });

    it('is a 44dp target', () => {
        expect(themeHabits.styles.headerPactsButton.width).toBeGreaterThanOrEqual(44);
        expect(themeHabits.styles.headerPactsButton.height).toBeGreaterThanOrEqual(44);
    });

    it('has its strings in all three locales', () => {
        ['en-us', 'es', 'fr-ca'].forEach((locale) => {
            ['pactsButtonAccessibility', 'pactsButtonAccessibilityWithInvites', 'pactsView.back'].forEach((key) => {
                const fullKey = `pages.habits.${key}`;
                const value = translator(locale, fullKey, { count: 2 });
                expect(value).not.toContain(fullKey);
                expect(value).not.toMatch(/\{/);
            });
        });
    });
});

describe('habits dashboard top bar Pacts button (#3463)', () => {
    it('puts the button in the top bar with the same count as the tab bar badge', () => {
        const instance: any = buildInstance([{ id: 'p1' }, { id: 'p2' }]);

        instance.syncHeaderPactsButton();

        const element = lastAccessory(instance)();
        expect(element.type).toBe(HabitsHeaderPactsButton);
        expect(element.props.pactInviteCount).toBe(2);
        expect(element.props.isPactsViewShown).toBe(false);
    });

    it('opens the Pacts view from the top bar, and Android back returns to the list', () => {
        const instance: any = buildInstance([{ id: 'p1' }]);
        instance.syncHeaderPactsButton();

        lastAccessory(instance)().props.onPress();
        expect(instance.state.activeTab).toBe('pacts');
        instance.syncHeaderPactsButton();
        expect(lastAccessory(instance)().props.isPactsViewShown).toBe(true);

        expect(instance.handleHardwareBack()).toBe(true);
        expect(instance.state.activeTab).toBe('todo');
    });

    it('sets the header options only when what the button shows changes', () => {
        const instance: any = buildInstance([{ id: 'p1' }]);

        instance.syncHeaderPactsButton();
        instance.syncHeaderPactsButton();
        expect(instance.props.navigation.setOptions).toHaveBeenCalledTimes(1);

        instance.props.habits.pendingInvites = [{ id: 'p1' }, { id: 'p2' }];
        instance.syncHeaderPactsButton();
        expect(instance.props.navigation.setOptions).toHaveBeenCalledTimes(2);
        expect(lastAccessory(instance)().props.pactInviteCount).toBe(2);
    });

    it('leaves the top bar alone where pacts are off', () => {
        const instance: any = buildInstance([{ id: 'p1' }], false);

        instance.syncHeaderPactsButton();

        expect(lastAccessory(instance)).toBeUndefined();
    });
});
