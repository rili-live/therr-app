import 'react-native';
import React from 'react';
import renderer, { act } from 'react-test-renderer';
import { Provider } from 'react-redux';
import {
    NavigationContainer, StackRouter, createNavigationContainerRef, createNavigatorFactory, useNavigationBuilder,
} from '@react-navigation/native';
import {
    it, describe, beforeEach, afterEach, expect, jest,
} from '@jest/globals';

/**
 * Tapping a push from someone else while a conversation is open (#3748). `navigate` only swaps the
 * params of the screen on top, so the screens are run on the real stack router.
 */

jest.mock('@notifee/react-native', () => ({
    __esModule: true,
    default: { createChannel: jest.fn() },
    AndroidImportance: { HIGH: 4, DEFAULT: 3, LOW: 2 },
    AndroidVisibility: { PUBLIC: 1 },
}));
jest.mock('@react-native-firebase/analytics', () => ({ getAnalytics: jest.fn(), logEvent: jest.fn(() => Promise.resolve()) }));
jest.mock('react-native-blob-util', () => ({ __esModule: true, default: { fetch: jest.fn(), wrap: jest.fn() } }));
jest.mock('../../main/utilities/toasts', () => ({ showToast: { error: jest.fn(), success: jest.fn(), info: jest.fn() } }));
jest.mock('../../main/utilities/permissionsOrchestrator', () => ({ __esModule: true, default: { requestIfAppropriate: jest.fn() } }));

import { MessageActions } from 'therr-react/redux/actions';
import { ForumsService, UsersService } from 'therr-react/services';
import { SocketClientActionTypes } from 'therr-js-utilities/constants';
import ConnectedDirectMessage, { DirectMessage } from '../../main/routes/DirectMessage';
import ConnectedViewGroup, { ViewGroup } from '../../main/routes/Groups/ViewGroup';

const state = {
    content: { media: {} },
    forums: {},
    messages: { dms: {}, forumMsgs: {} },
    user: { details: { id: 'me', userName: 'me' }, settings: { locale: 'en-us', mobileThemeName: 'light' }, myUserGroups: {} },
    userConnections: {},
};

/** What the header of the screen on top reads */
let title: string | undefined;

const Empty = () => null;
const StackNavigator = (props: any) => {
    const { state: navState, descriptors, NavigationContent } = useNavigationBuilder(StackRouter, props);
    title = descriptors[navState.routes[navState.index].key].options.title;
    return <NavigationContent>{navState.routes.map((route: any) => descriptors[route.key].render())}</NavigationContent>;
};
const Stack: any = createNavigatorFactory(StackNavigator as any)();

let tree: any;
let dispatched: any[];

const open = async (name: string, Screen: any, params: any) => {
    const ref: any = createNavigationContainerRef();
    dispatched = [];
    const store: any = {
        getState: () => state,
        subscribe: () => () => undefined,
        dispatch: (action: any) => (typeof action === 'function' ? action(store.dispatch, store.getState) : dispatched.push(action)),
    };
    await act(async () => {
        tree = renderer.create(
            <Provider store={store}>
                <NavigationContainer ref={ref}>
                    <Stack.Navigator>
                        <Stack.Screen name="Groups" component={Empty} />
                        <Stack.Screen name={name} component={Screen} />
                    </Stack.Navigator>
                </NavigationContainer>
            </Provider>
        );
    });
    await act(async () => { ref.navigate(name, params); });
    return ref;
};
const send = (screen: any) => act(async () => { screen.handleSend({ preventDefault: () => undefined }); });
const sentMessages = (type: string) => dispatched.filter((action) => action.type === type).map((action) => action.data);

beforeEach(() => {
    // What the screens draw is not under test, only which conversation they are on
    jest.spyOn(DirectMessage.prototype, 'render').mockReturnValue(null as any);
    jest.spyOn(ViewGroup.prototype, 'render').mockReturnValue(null as any);
});

afterEach(async () => {
    await act(async () => { tree.unmount(); });
    jest.restoreAllMocks();
});

describe('a direct message push from someone else', () => {
    const ana = { connectionDetails: { id: 'ana-id', userName: 'ana' } };
    const ben = { connectionDetails: { id: 'ben-id', userName: 'ben' } };
    const screen = () => tree.root.findByType(DirectMessage).instance;
    let searchDMs: any;

    beforeEach(() => {
        searchDMs = jest.spyOn(MessageActions, 'searchDMs').mockReturnValue((() => Promise.resolve()) as any);
    });

    it('names the new person, loads their messages, and leaves the unsent text behind', async () => {
        const ref = await open('DirectMessage', ConnectedDirectMessage, ana);
        expect(title).toBe('ana');
        await act(async () => { screen().handleInputChange('for ana only'); });

        await act(async () => { ref.navigate('DirectMessage', ben); });

        expect(title).toBe('ben');
        expect(searchDMs.mock.calls.map(([query]: any) => query.query)).toEqual(['ana-id', 'ben-id']);
        await send(screen());
        expect(sentMessages(SocketClientActionTypes.SEND_DIRECT_MESSAGE)).toEqual([]);

        await act(async () => { screen().handleInputChange('hi ben'); });
        await send(screen());
        expect(sentMessages(SocketClientActionTypes.SEND_DIRECT_MESSAGE))
            .toEqual([expect.objectContaining({ message: 'hi ben', to: ben.connectionDetails })]);
    });

    it('keeps the unsent text when the push is from the person already on screen', async () => {
        const ref = await open('DirectMessage', ConnectedDirectMessage, ana);
        await act(async () => { screen().handleInputChange('half a sentence'); });

        await act(async () => { ref.navigate('DirectMessage', { connectionDetails: { ...ana.connectionDetails } }); });

        expect(screen().state.msgInputVal).toBe('half a sentence');
    });
});

describe('a group message push about another group', () => {
    const screen = () => tree.root.findByType(ViewGroup).instance;
    const joinedRooms = () => sentMessages(SocketClientActionTypes.JOIN_ROOM).map((room) => room.roomId);
    let answers: any;

    beforeEach(() => {
        answers = {};
        jest.spyOn(ForumsService, 'getForum').mockImplementation((id: any) => new Promise((resolve, reject) => {
            answers[id] = { resolve: (forum: any) => resolve({ data: forum } as any), reject };
        }) as any);
        jest.spyOn(UsersService, 'getGroupMembers').mockResolvedValue({ data: {} } as any);
        jest.spyOn(MessageActions, 'searchForumMessages').mockReturnValue((() => Promise.resolve()) as any);
    });

    it('joins and names the new group, and leaves the unsent text behind', async () => {
        const ref = await open('ViewGroup', ConnectedViewGroup, { id: 'walkers', title: 'Walkers' });
        await act(async () => { answers.walkers.resolve({ title: 'Walkers', isPublic: true }); });
        await act(async () => { screen().handleInputChange('for walkers only'); });

        await act(async () => { ref.navigate('ViewGroup', { id: 'readers', activeTab: 'chat' }); });
        expect(title).toBe('');
        await act(async () => { answers.readers.resolve({ title: 'Readers', isPublic: false }); });

        expect(title).toBe('Readers');
        expect(joinedRooms()).toEqual(['walkers', 'readers']);
        await send(screen());
        expect(sentMessages(SocketClientActionTypes.SEND_MESSAGE)).toEqual([]);
    });

    it('ignores a late answer for the group it left, so a private group is not marked public', async () => {
        const ref = await open('ViewGroup', ConnectedViewGroup, { id: 'walkers' });
        await act(async () => { ref.navigate('ViewGroup', { id: 'readers' }); });
        await act(async () => { answers.readers.resolve({ title: 'Readers', isPublic: false }); });
        await act(async () => { answers.walkers.resolve({ title: 'Walkers', isPublic: true }); });

        expect(title).toBe('Readers');
        expect(ref.getCurrentRoute().params).toEqual({ id: 'readers', isPublic: false });
        expect(joinedRooms()).toEqual(['readers']);
    });

    it('stays on the new group when the one it left fails to load', async () => {
        const ref = await open('ViewGroup', ConnectedViewGroup, { id: 'walkers' });
        await act(async () => { ref.navigate('ViewGroup', { id: 'readers' }); });
        await act(async () => { answers.walkers.reject(new Error('gone')); });

        expect(ref.getCurrentRoute().name).toBe('ViewGroup');
    });
});
