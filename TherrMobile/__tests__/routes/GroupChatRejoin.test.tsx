import 'react-native';
import {
    it, describe, beforeEach, expect, jest,
} from '@jest/globals';

/** An open group chat must stay live after its connection is replaced (#3692). */

jest.mock('@notifee/react-native', () => ({
    __esModule: true,
    default: { createChannel: jest.fn() },
    AndroidImportance: { HIGH: 4, DEFAULT: 3, LOW: 2 },
    AndroidVisibility: { PUBLIC: 1 },
}));
jest.mock('@react-native-firebase/analytics', () => ({ getAnalytics: jest.fn(), logEvent: jest.fn(() => Promise.resolve()) }));
jest.mock('react-native-blob-util', () => ({ __esModule: true, default: { fetch: jest.fn(), wrap: jest.fn() } }));
jest.mock('../../main/utilities/toasts', () => ({ showToast: { error: jest.fn(), success: jest.fn(), info: jest.fn() } }));

import { ForumsService, UsersService } from 'therr-react/services';
import { SocketServerActionTypes } from 'therr-js-utilities/constants';
import { ViewGroup } from '../../main/routes/Groups/ViewGroup';
import { socketIO } from '../../main/socket-io-middleware';

const user = {
    details: { id: 'me', userName: 'me' }, settings: { locale: 'en-us', mobileThemeName: 'light' }, myUserGroups: {},
};
const flush = () => new Promise((resolve) => { setImmediate(resolve); });
/** Runs what the screen registered for a socket event, without a server. */
const receive = (event: any, ...args: any[]) => socketIO.listeners(event).forEach((listener: any) => listener(...args));

describe('an open group chat', () => {
    let joinForum: any;
    let searchForumMessages: any;
    let screen: any;

    beforeEach(() => {
        jest.spyOn(ForumsService, 'getForum').mockResolvedValue({ data: { title: 'Walkers' } } as any);
        jest.spyOn(UsersService, 'getGroupMembers').mockResolvedValue({ data: {} } as any);
        joinForum = jest.fn();
        searchForumMessages = jest.fn(() => Promise.resolve());
        screen = new (ViewGroup as any)({
            user,
            navigation: { setOptions: jest.fn(), setParams: jest.fn(), navigate: jest.fn() },
            route: { params: { id: 'group-1' } },
            content: { media: {} },
            forums: {},
            messages: { forumMsgs: {} },
            joinForum,
            searchForumMessages,
        });
        screen.setState = (changes: any, callback?: () => void) => {
            screen.state = { ...screen.state, ...changes };
            callback?.();
        };
    });

    it('rejoins without a new announcement, then loads the newest messages', async () => {
        screen.componentDidMount();
        await flush();
        expect(joinForum).toHaveBeenCalledTimes(1);
        expect(joinForum.mock.calls[0][0]).not.toHaveProperty('isRejoin');
        screen.state.pageNumber = 3;
        searchForumMessages.mockClear();

        receive('connect');
        expect(joinForum).toHaveBeenLastCalledWith({ ...joinForum.mock.calls[0][0], isRejoin: true });
        expect(searchForumMessages).not.toHaveBeenCalled();

        receive('action', { type: SocketServerActionTypes.JOINED_ROOM, data: { roomId: 'group-1', isRejoin: true } });
        expect(searchForumMessages.mock.calls[0][2].pageNumber).toBe(1);
        expect(screen.state.pageNumber).toBe(1);

        screen.componentWillUnmount();
        receive('connect');
        expect(joinForum).toHaveBeenCalledTimes(2);
    });

    it('is live and named again after it was frozen behind other screens', async () => {
        screen.componentDidMount();
        await flush();
        screen.componentWillUnmount();
        joinForum.mockClear();
        screen.props.navigation.setOptions.mockClear();

        // Thawing mounts the same instance again
        screen.componentDidMount();
        expect(screen.props.navigation.setOptions).toHaveBeenLastCalledWith({ title: 'Walkers' });
        await flush();
        expect(joinForum).toHaveBeenCalledTimes(1);

        screen.componentWillUnmount();
    });

    describe('with a blocked member (#3856)', () => {
        const message = (id: string, fromUserId: string) => ({ id, fromUserId, text: id });
        const pages: Record<number, any[]> = {};
        const requestedPages = () => searchForumMessages.mock.calls.map((call: any) => call[2].pageNumber);

        beforeEach(() => {
            Object.keys(pages).forEach((page) => delete pages[Number(page)]);
            screen.props = {
                ...screen.props,
                user: { ...user, details: { ...user.details, blockedUsers: ['blocked'] } },
            };
            searchForumMessages.mockImplementation((forumId: string, _: string, { pageNumber }: any) => {
                const loaded = pageNumber === 1 ? [] : (screen.props.messages.forumMsgs[forumId] || []);
                screen.props = {
                    ...screen.props,
                    messages: { forumMsgs: { [forumId]: [...loaded, ...(pages[pageNumber] || [])] } },
                };
                return Promise.resolve();
            });
        });

        it('leaves their messages out, and shows them again after unblocking', async () => {
            pages[1] = [message('c', 'friend'), message('b', 'blocked'), message('a', 'friend')];
            await screen.searchForumMsgsByPage(1);
            const shownIds = () => screen.renderSceneMap({ route: { key: 'chat' } }).props.data.map(({ id }: any) => id);

            expect(shownIds()).toEqual(['c', 'a']);
            expect(requestedPages()).toEqual([1]);

            screen.props = { ...screen.props, user };
            expect(shownIds()).toEqual(['c', 'b', 'a']);
        });

        it('goes on to the page that has something to show, and stops when a page brings nothing', async () => {
            pages[1] = [message('d', 'blocked')];
            pages[2] = [message('c', 'blocked')];
            pages[3] = [message('b', 'friend')];
            await screen.searchForumMsgsByPage(1);
            await flush();
            expect(requestedPages()).toEqual([1, 2, 3]);

            pages[4] = [message('a', 'blocked')];
            screen.tryLoadMore();
            await flush();
            expect(requestedPages()).toEqual([1, 2, 3, 4, 5]);
        });
    });
});
