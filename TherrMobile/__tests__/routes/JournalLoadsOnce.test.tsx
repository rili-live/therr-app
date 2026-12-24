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
 * The Journal exists only in Friends with Habits; `ScreenLoadsOnce.test.tsx` covers the screens
 * every app has. Both run against the real router, because the event order is what broke (#3666).
 */

jest.mock('therr-react/redux/actions', () => ({ HabitActions: {} }));
// Everything below is only drawn, never exercised here.
jest.mock('react-native-vector-icons/MaterialIcons', () => 'MaterialIcon');
jest.mock('../../main/components/BaseStatusBar', () => 'BaseStatusBar');
jest.mock('../../main/components/ButtonMenu/MainButtonMenu', () => 'MainButtonMenu');
jest.mock('../../main/components/Habits', () => ({ HabitsListLoader: 'HabitsListLoader' }));
jest.mock('../../main/routes/Journal/JournalEntryRow', () => 'JournalEntryRow');
jest.mock('../../main/routes/Journal/JournalComposer', () => 'JournalComposer');
jest.mock('../../main/routes/Journal/JournalCreateMenu', () => 'JournalCreateMenu');
jest.mock('../../main/utilities/toasts', () => ({ showToast: { error: jest.fn(), success: jest.fn() } }));

import { Journal } from '../../main/routes/Journal';

const getJournalFeed = jest.fn<any>();

/** The screen's real lifecycle, listeners and requests, without drawing it. */
class JournalLifecycle extends Journal {
    render() {
        return null;
    }
}

const JournalScreen = ({ navigation }: any) => (
    <JournalLifecycle
        {...({
            navigation,
            getJournalFeed,
            getUserHabits: () => Promise.resolve(),
            habits: {},
            user: { settings: { locale: 'en-us' }, details: { id: 'me' } },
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

describe('how often the journal loads', () => {
    let navigationRef: any;
    let tree: any;

    const mountApp = (initialState?: any) => {
        act(() => {
            tree = renderer.create(
                <NavigationContainer ref={navigationRef} initialState={initialState}>
                    <Stack.Navigator initialRouteName="Other">
                        <Stack.Screen name="Journal" component={JournalScreen} />
                        <Stack.Screen name="Other" component={Other} />
                    </Stack.Navigator>
                </NavigationContainer>,
            );
        });
    };

    beforeEach(() => {
        getJournalFeed.mockReset().mockResolvedValue({});
        navigationRef = createNavigationContainerRef();
    });

    afterEach(() => {
        act(() => { tree.unmount(); });
    });

    it('loads once when it opens, and again on every return', () => {
        mountApp();
        act(() => { navigationRef.navigate('Journal'); });
        expect(getJournalFeed).toHaveBeenCalledTimes(1);

        act(() => { navigationRef.navigate('Other'); });
        expect(getJournalFeed).toHaveBeenCalledTimes(1);
        act(() => { navigationRef.goBack(); });
        expect(getJournalFeed).toHaveBeenCalledTimes(2);
    });

    it('refreshes on the first return when it was mounted under another screen', () => {
        mountApp({ index: 1, routes: [{ name: 'Journal' }, { name: 'Other' }] });
        expect(getJournalFeed).toHaveBeenCalledTimes(1);

        act(() => { navigationRef.goBack(); });
        expect(getJournalFeed).toHaveBeenCalledTimes(2);
    });
});
