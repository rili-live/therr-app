/**
 * @jest-environment jsdom
 */
import React from 'react';
import { View } from 'react-native';
import {
    NavigationContainer,
    StackRouter,
    createNavigationContainerRef,
    createNavigatorFactory,
    useNavigationBuilder,
} from '@react-navigation/native';
import renderer, { act } from 'react-test-renderer';
import {
    it, describe, expect, jest, beforeEach, afterEach,
} from '@jest/globals';

/**
 * How often the dashboard loads its data. Each load is over a dozen requests, and opening the
 * screen used to send all of them twice: React Navigation fires `focus` for the screen's own
 * mount, right after componentDidMount has already refreshed.
 *
 * These run against the real router and focus events, because the event order is what broke.
 */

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

// Imported after the mocks above deliberately — the screen pulls in a chain of
// native modules at import time.
import { Freeze } from 'react-freeze';
import { HabitsDashboard } from '../../main/routes/Habits/Dashboard';

const handleRefresh = jest.fn();

/** The real lifecycle and listeners, without the screen's rendering or its requests. */
class DashboardLifecycle extends HabitsDashboard {
    constructor(props: any) {
        super(props);
        this.handleRefresh = handleRefresh as any;
        this.syncQueuedCheckins = jest.fn() as any;
        this.loadStreakRepairOffer = jest.fn() as any;
        this.loadOpenPactsSupport = jest.fn() as any;
    }

    render() {
        return null;
    }
}

const Dashboard = ({ navigation, route }: any) => (
    <DashboardLifecycle
        {...({
            navigation,
            route,
            user: { settings: { locale: 'en-us' }, details: { id: 'user-1', createdAt: '2026-01-01' } },
            habits: {},
        } as any)}
    />
);
const Other = () => null;

/** Keeps every route of the stack mounted, as the app's native stack does. */
const KeepMountedNavigator = ({ initialRouteName, children }: any) => {
    const { state, descriptors, NavigationContent } = useNavigationBuilder(StackRouter, { initialRouteName, children });
    return (
        <NavigationContent>
            {state.routes.map((route: any) => <View key={route.key}>{descriptors[route.key].render()}</View>)}
        </NavigationContent>
    );
};
const Stack: any = createNavigatorFactory(KeepMountedNavigator as any)();

describe('habits dashboard loads', () => {
    let navigationRef: any;
    let tree: any;

    const mountApp = (initialState?: any, initialRouteName = 'HabitsDashboard') => {
        act(() => {
            tree = renderer.create(
                <NavigationContainer ref={navigationRef} initialState={initialState}>
                    <Stack.Navigator initialRouteName={initialRouteName}>
                        <Stack.Screen name="HabitsDashboard" component={Dashboard} />
                        <Stack.Screen name="Other" component={Other} />
                    </Stack.Navigator>
                </NavigationContainer>,
            );
        });
    };

    beforeEach(() => {
        handleRefresh.mockClear();
        navigationRef = createNavigationContainerRef();
    });

    afterEach(() => {
        act(() => { tree.unmount(); });
    });

    it('loads once when the app opens on it, and again on every return', () => {
        mountApp();
        expect(handleRefresh).toHaveBeenCalledTimes(1);

        act(() => { navigationRef.navigate('Other'); });
        expect(handleRefresh).toHaveBeenCalledTimes(1);

        act(() => { navigationRef.goBack(); });
        expect(handleRefresh).toHaveBeenCalledTimes(2);

        act(() => { navigationRef.navigate('Other'); });
        act(() => { navigationRef.goBack(); });
        expect(handleRefresh).toHaveBeenCalledTimes(3);
    });

    it('loads once when another screen opens it', () => {
        mountApp(undefined, 'Other');
        expect(handleRefresh).not.toHaveBeenCalled();

        act(() => { navigationRef.navigate('HabitsDashboard'); });
        expect(handleRefresh).toHaveBeenCalledTimes(1);
    });

    it('refreshes on the first return when it was mounted under another screen', () => {
        mountApp({ index: 1, routes: [{ name: 'HabitsDashboard' }, { name: 'Other' }] });
        expect(handleRefresh).toHaveBeenCalledTimes(1);

        act(() => { navigationRef.goBack(); });
        expect(handleRefresh).toHaveBeenCalledTimes(2);
    });
});

describe('habits dashboard frozen behind two other screens', () => {
    /** The real refresh, without the screen's rendering or the loads around it. */
    class DashboardRefresh extends HabitsDashboard {
        constructor(props: any) {
            super(props);
            ['syncQueuedCheckins', 'loadStreakRepairOffer', 'loadOpenPactsSupport', 'fetchWeeklyRank', 'fetchUpgradeOffers']
                .forEach((name) => { (this as any)[name] = jest.fn(); });
        }

        render() {
            return null;
        }
    }

    it('stops its refresh spinner after coming back', async () => {
        const load = () => Promise.resolve();
        const props: any = {
            navigation: { setOptions: jest.fn(), addListener: () => () => undefined, isFocused: () => true },
            route: { params: {} },
            user: { settings: { locale: 'en-us' }, details: { id: 'user-1', createdAt: '2026-01-01' } },
            habits: {},
            getUserGoals: load,
            getTodayCheckins: load,
            getActiveStreaks: load,
            getActivePacts: load,
            getUserPacts: load,
            getPendingInvites: load,
            getUserHabitEligibility: load,
            getUserHabits: load,
        };
        const screen = (isFrozen: boolean) => <Freeze freeze={isFrozen}><DashboardRefresh {...props} /></Freeze>;
        let tree: any;
        await act(async () => { tree = renderer.create(screen(false)); });
        await act(async () => { tree.update(screen(true)); });
        await act(async () => { tree.update(screen(false)); });

        expect(tree.root.findByType(DashboardRefresh).instance.state.isRefreshing).toBe(false);
        await act(async () => { tree.unmount(); });
    });
});
