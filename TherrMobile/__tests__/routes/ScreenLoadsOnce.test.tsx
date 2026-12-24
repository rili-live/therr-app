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
 * How often a screen loads its data. React Navigation fires `focus` for a screen's own mount,
 * right after its mount effects, so a screen that loads on mount and on `focus` used to send
 * every request twice each time it opened (#3666).
 *
 * These run against the real router and focus events, because the event order is what broke.
 */

const mockGetReceived = jest.fn<any>();
const mockGetSent = jest.fn<any>();
const mockSearchMyEvents = jest.fn<any>();

jest.mock('therr-react/services', () => ({
    DropsService: {
        getReceived: (...args: any[]) => mockGetReceived(...args),
        getSent: (...args: any[]) => mockGetSent(...args),
    },
    MapsService: { searchMyEvents: (...args: any[]) => mockSearchMyEvents(...args) },
}));
jest.mock('therr-react/redux/actions', () => ({
    ContentActions: {}, ForumActions: {}, MapActions: {}, UserConnectionsActions: {},
}));
jest.mock('../../main/redux/actions/UsersActions', () => ({ __esModule: true, default: {} }));
// The screens' own classes, without the store.
jest.mock('react-redux', () => ({ connect: () => (component: any) => component }));

// Pulled in transitively via constants; resolves its native module at import time.
jest.mock('@notifee/react-native', () => ({
    __esModule: true,
    default: {},
    AndroidImportance: { DEFAULT: 3, HIGH: 4, LOW: 2 },
    AndroidChannel: {},
}));

// Everything below is only drawn, never exercised here.
jest.mock('react-native-vector-icons/MaterialIcons', () => 'MaterialIcon');
jest.mock('react-native-vector-icons/FontAwesome5', () => 'FontAwesome5Icon');
jest.mock('react-native-qrcode-svg', () => 'QRCode');
jest.mock('react-native-tab-view', () => ({ TabBar: 'TabBar', TabView: 'TabView' }));
jest.mock('react-native-actions-sheet', () => ({ SheetManager: { show: jest.fn() } }));
jest.mock('../../main/components/BaseStatusBar', () => 'BaseStatusBar');
jest.mock('../../main/components/BaseButton', () => ({ Button: 'Button' }));
jest.mock('../../main/components/BaseImage', () => ({ Image: 'Image' }));
jest.mock('../../main/components/ButtonMenu/MainButtonMenu', () => 'MainButtonMenu');
jest.mock('../../main/components/CreateConnectionButton', () => 'CreateConnectionButton');
jest.mock('../../main/components/HabitCompanion/HabitCompanionCard', () => 'HabitCompanionCard');
jest.mock('../../main/components/LottieLoader', () => 'LottieLoader');
jest.mock('../../main/components/Modals/ConfirmModal', () => 'ConfirmModal');
jest.mock('../../main/routes/Achievements/AchievementTile', () => 'AchievementTile');
jest.mock('../../main/routes/Areas/AreaCarousel', () => 'AreaCarousel');
jest.mock('../../main/routes/Groups/GroupTile', () => 'GroupTile');
jest.mock('../../main/routes/Groups/GroupCategories', () => 'GroupCategories');
jest.mock('../../main/utilities/appReviewPrompt', () => ({ recordPositiveSignal: jest.fn() }));
jest.mock('../../main/utilities/content', () => ({
    getUserContentUri: jest.fn(), getUserImageUri: jest.fn(), isMyContent: jest.fn(),
}));
jest.mock('../../main/utilities/getActiveCarouselData', () => ({ __esModule: true, default: jest.fn(() => []) }));
jest.mock('../../main/utilities/getDirections', () => ({ __esModule: true, default: jest.fn() }));
jest.mock('../../main/utilities/rewardFeedback', () => ({}));
jest.mock('../../main/utilities/toasts', () => ({ showToast: { error: jest.fn(), success: jest.fn() } }));

import AchievementsScreen from '../../main/routes/Achievements';
import MyDraftsScreen from '../../main/routes/Areas/MyDrafts';
import DropsScreen from '../../main/routes/Drops';
import GroupsScreen from '../../main/routes/Groups';
import MyQRCodesScreen from '../../main/routes/MyQRCodes';
import { BrandVariations } from 'therr-js-utilities/constants';
import { CURRENT_BRAND_VARIATION } from '../../main/config/brandConfig';
import en from '../../main/locales/en-us/dictionary.json';

const user: any = {
    details: { id: 'me', createdAt: '2026-01-01' },
    settings: { locale: 'en-us', mobileThemeName: 'light' },
    myUserGroups: { 'group-1': { status: 'approved' } },
};
const load = () => jest.fn<any>(() => Promise.resolve({ results: [] }));

/** The screen's real lifecycle, listeners and requests, without drawing it. */
const withoutRender = (Screen: any): any => class extends Screen {
    render() {
        return null;
    }
};

interface IScreenCase {
    name: string;
    Screen: any;
    props: any;
    /** The requests that opening the screen sends. */
    requests: { [name: string]: any };
}

const screenCases = (): IScreenCase[] => {
    const achievements = { getMyAchievements: load() };
    const drafts = { searchMyDrafts: load() };
    const qrCodes = { searchMySpaces: load(), getUserGroups: load() };
    const groups = { searchForums: load(), searchMyForums: load() };

    return [
        { name: 'Achievements', Screen: withoutRender(AchievementsScreen), props: achievements, requests: achievements },
        { name: 'MyDrafts', Screen: withoutRender(MyDraftsScreen), props: { ...drafts, content: {} }, requests: drafts },
        {
            name: 'MyQRCodes',
            Screen: withoutRender(MyQRCodesScreen),
            props: qrCodes,
            requests: { ...qrCodes, searchMyEvents: mockSearchMyEvents },
        },
        {
            // Results from an earlier visit are cached: opening the screen still has to refresh them.
            name: 'Groups',
            Screen: withoutRender(GroupsScreen),
            props: { ...groups, forums: { searchResults: [{ id: 'group-1' }], forumCategories: [{ tag: 'art' }] } },
            requests: groups,
        },
        { name: 'Drops', Screen: DropsScreen, props: {}, requests: { getReceived: mockGetReceived } },
    ];
};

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

describe('how often a screen loads', () => {
    let navigationRef: any;
    let tree: any;

    const mountApp = async ({ Screen, props }: IScreenCase, initialRouteName: string, initialState?: any) => {
        await act(async () => {
            tree = renderer.create(
                <NavigationContainer ref={navigationRef} initialState={initialState}>
                    <Stack.Navigator initialRouteName={initialRouteName}>
                        <Stack.Screen name="Screen">
                            {(navigationProps: any) => <Screen {...navigationProps} {...props} user={user} />}
                        </Stack.Screen>
                        <Stack.Screen name="Other" component={Other} />
                    </Stack.Navigator>
                </NavigationContainer>,
            );
        });
    };
    const openOther = () => act(async () => { navigationRef.navigate('Other'); });
    const goBack = () => act(async () => { navigationRef.goBack(); });
    const expectLoads = ({ requests }: IScreenCase, times: number) => {
        const counts = Object.fromEntries(Object.entries(requests).map(([name, request]) => [name, request.mock.calls.length]));
        expect(counts).toEqual(Object.fromEntries(Object.keys(requests).map((name) => [name, times])));
    };

    beforeEach(() => {
        [mockGetReceived, mockGetSent].forEach((mock) => mock.mockReset().mockResolvedValue({ data: { drops: [] } }));
        mockSearchMyEvents.mockReset().mockResolvedValue({ data: { results: [] } });
        navigationRef = createNavigationContainerRef();
    });

    afterEach(() => {
        act(() => { tree.unmount(); });
    });

    // My QR Codes shows only the profile in Friends with Habits, so it has nothing to load there.
    const caseNames = screenCases()
        .map(({ name }) => name)
        .filter((name) => name !== 'MyQRCodes' || CURRENT_BRAND_VARIATION !== BrandVariations.HABITS);

    describe.each(caseNames)('%s', (name) => {
        let screenCase: IScreenCase;

        beforeEach(() => {
            screenCase = screenCases().find((candidate) => candidate.name === name)!;
        });

        it('loads once when it opens, and again on every return', async () => {
            await mountApp(screenCase, 'Other');
            expectLoads(screenCase, 0);

            await act(async () => { navigationRef.navigate('Screen'); });
            expectLoads(screenCase, 1);

            await openOther();
            expectLoads(screenCase, 1);
            await goBack();
            expectLoads(screenCase, 2);

            await openOther();
            await goBack();
            expectLoads(screenCase, 3);
        });

        it('refreshes on the first return when it was mounted under another screen', async () => {
            await mountApp(screenCase, 'Screen', { index: 1, routes: [{ name: 'Screen' }, { name: 'Other' }] });
            expectLoads(screenCase, 1);

            await goBack();
            expectLoads(screenCase, 2);
        });
    });

    it('Drops loads the other tab once when it is picked, and refreshes it on the next return', async () => {
        const drops = screenCases().find(({ name }) => name === 'Drops')!;
        await mountApp(drops, 'Screen');

        let sentTab = tree.root.findAll((node: any) => node.props.children === en.pages.drops.tabs.sent)[0];
        while (!sentTab.props.onPress) {
            sentTab = sentTab.parent;
        }
        await act(async () => { sentTab.props.onPress(); });
        expect(mockGetSent).toHaveBeenCalledTimes(1);

        await openOther();
        await goBack();
        expect(mockGetSent).toHaveBeenCalledTimes(2);
        expect(mockGetReceived).toHaveBeenCalledTimes(1);
    });
});
