/**
 * @jest-environment jsdom
 */
/* eslint-disable import/first */

jest.mock('therr-react/redux/actions', () => ({ ForumActions: {}, MessageActions: {}, SocketActions: {} }));
jest.mock('therr-react/components/mantine', () => ({ MantineButton: () => null, MantineInput: () => null }));
jest.mock('therr-react/types', () => ({}));
jest.mock('therr-react/services', () => ({ UsersService: { getGroupMembers: jest.fn(() => Promise.resolve({ data: {} })) } }));
jest.mock('../../socket-io-middleware', () => {
    const { EventEmitter } = jest.requireActual('events');
    return { socketIO: new EventEmitter() };
});
jest.mock('therr-js-utilities/scroll-to', () => ({ __esModule: true, default: jest.fn() }));
jest.mock('../../wrappers/withNavigation', () => (c: any) => c);
jest.mock('../../wrappers/withTranslation', () => (c: any) => c);

import { SocketServerActionTypes } from 'therr-js-utilities/constants';
import scrollTo from 'therr-js-utilities/scroll-to';
import { ViewGroupComponent } from '../ViewGroup';
import { socketIO } from '../../socket-io-middleware';

const GROUP_ID = 'group-1';
// No `currentRoom`: the server has not answered the join yet
const signedIn = { isAuthenticated: true, details: { id: 'me', userName: 'me' }, socketDetails: {} };

const buildPage = (user: any) => {
    const props: any = {
        routeParams: { groupId: GROUP_ID },
        navigation: { navigate: jest.fn() },
        translate: (key: string) => key,
        forums: { forumDetails: { [GROUP_ID]: { title: 'Walkers' } } },
        messages: { forumMsgs: {} },
        user,
        joinForum: jest.fn(),
        leaveForum: jest.fn(),
        searchForumMessages: jest.fn(() => Promise.resolve()),
        sendForumMessage: jest.fn(),
    };
    const page: any = new ViewGroupComponent(props);
    page.setState = (changes: any) => { page.state = { ...page.state, ...changes }; };
    return { page, props };
};

describe('group page chat', () => {
    it('rejoins on a new connection, then loads what was missed (#3692)', () => {
        const { page, props } = buildPage(signedIn);
        page.componentDidMount();

        (socketIO as any).emit('connect');
        expect(props.joinForum).toHaveBeenLastCalledWith(expect.objectContaining({ roomId: GROUP_ID, isRejoin: true }));
        expect(props.searchForumMessages).toHaveBeenCalledTimes(1);

        (socketIO as any).emit('action', { type: SocketServerActionTypes.JOINED_ROOM, data: { roomId: GROUP_ID, isRejoin: true } });
        expect(props.searchForumMessages).toHaveBeenCalledTimes(2);

        page.componentWillUnmount();
        (socketIO as any).emit('connect');
        expect(props.joinForum).toHaveBeenCalledTimes(2);
    });

    it('sends to the group on the page', () => {
        const { page, props } = buildPage(signedIn);
        page.state.inputs = { message: 'hello' };

        page.onButtonClick({ preventDefault: () => undefined, target: { id: 'message' } });

        expect(props.sendForumMessage.mock.calls[0][0].roomId).toBe(GROUP_ID);
    });

    // Logging out keeps `details.id` in the store. Asking for messages then answers 401, which leads to /login (#3696).
    it('opens as for a new visitor after a logout', () => {
        const { page, props } = buildPage({ isAuthenticated: false, details: { id: 'me', userName: 'me' }, socketDetails: {} });
        page.componentDidMount();
        page.componentWillUnmount();

        expect(page.state.activeTab).toBe('events');
        expect(props.joinForum).not.toHaveBeenCalled();
        expect(props.searchForumMessages).not.toHaveBeenCalled();
        expect(props.leaveForum).not.toHaveBeenCalled();
    });

    it('leaves out messages from someone the viewer blocked (#3856)', () => {
        const { page, props } = buildPage({ ...signedIn, details: { ...signedIn.details, blockedUsers: ['blocked'] } });
        props.messages.forumMsgs[GROUP_ID] = [
            {
                key: '2', fromUserId: 'blocked', fromUserName: 'sam', text: 'from someone blocked', time: '',
            },
            {
                key: '1', fromUserId: 'friend', fromUserName: 'alex', text: 'from a friend', time: '',
            },
        ];
        const shown = () => JSON.stringify(page.renderChatTab());

        expect(shown()).toContain('from a friend');
        expect(shown()).not.toContain('from someone blocked');

        page.props.user.details.blockedUsers = [];
        expect(shown()).toContain('from someone blocked');
    });

    it('scrolls down for a new message, but not for one from someone blocked (#3856)', () => {
        const { page, props } = buildPage({ ...signedIn, details: { ...signedIn.details, blockedUsers: ['blocked'] } });
        const thread = ['1', '2', '3', '4'].map((key) => ({ key, fromUserId: 'friend' }));
        const receiveFrom = (fromUserId: string) => {
            const prevProps = { ...props, messages: { forumMsgs: { [GROUP_ID]: thread } } };
            page.props = { ...props, messages: { forumMsgs: { [GROUP_ID]: [{ key: '5', fromUserId }, ...thread] } } };
            (scrollTo as jest.Mock).mockClear();
            page.componentDidUpdate(prevProps);
            return (scrollTo as jest.Mock).mock.calls.length;
        };

        expect(receiveFrom('blocked')).toBe(0);
        expect(receiveFrom('friend')).toBe(1);
    });

    describe('when the newest messages are all from someone the viewer blocked (#3919)', () => {
        const viewer = { ...signedIn, details: { ...signedIn.details, blockedUsers: ['blocked'] } };
        const flush = () => new Promise((resolve) => { setTimeout(resolve, 0); });
        const pageFrom = (fromUserId: string, count = 50) => Array.from({ length: count }, () => ({ fromUserId, text: `by ${fromUserId}`, time: '' }));

        // Answers like the messages reducer: page one replaces, later pages add, a short page is the last
        const openChat = async (history: (any[] | Error)[], user: any = viewer) => {
            const { page, props } = buildPage(user);
            props.searchForumMessages.mockImplementation((groupId: string, userId: string, { pageNumber, itemsPerPage }: any) => {
                const answer = history[pageNumber - 1] || [];
                if (answer instanceof Error) {
                    return Promise.reject(answer);
                }
                const thread = [...(pageNumber === 1 ? [] : props.messages.forumMsgs[groupId]), ...answer];
                if (answer.length < itemsPerPage && thread.length) {
                    thread[thread.length - 1].isFirstMessage = true;
                }
                props.messages.forumMsgs[groupId] = thread;
                return Promise.resolve();
            });
            page.componentDidMount();
            await flush();
            const requestedPages = () => props.searchForumMessages.mock.calls.map(([, , query]: any) => query.pageNumber);
            return { page, props, requestedPages };
        };

        it('loads older pages until there is a message to show', async () => {
            const { page, requestedPages } = await openChat([pageFrom('blocked'), pageFrom('blocked'), pageFrom('friend'), pageFrom('friend')]);

            expect(requestedPages()).toEqual([1, 2, 3]);
            expect(JSON.stringify(page.renderChatTab())).toContain('by friend');
        });

        it('keeps looking when "You joined the room" arrives in between', async () => {
            const { page, props, requestedPages } = await openChat([pageFrom('blocked'), new Error('timeout'), pageFrom('friend')]);
            // The announcement has no `fromUserId`, so it counts as visible
            props.messages.forumMsgs[GROUP_ID].unshift({ fromUserName: 'you', text: 'You joined the room', isAnnouncement: true });
            const answerPage = props.searchForumMessages.getMockImplementation();
            props.searchForumMessages.mockImplementation((groupId: string, userId: string, query: any) => {
                if (query.pageNumber === 2) {
                    props.messages.forumMsgs[groupId].push(...pageFrom('blocked'));
                    return Promise.resolve();
                }
                return answerPage(groupId, userId, query);
            });
            await page.loadMessages(2);

            expect(requestedPages()).toEqual([1, 2, 2, 3]);
        });

        it('asks for one page when there is something to show', async () => {
            expect((await openChat([[...pageFrom('blocked', 49), ...pageFrom('friend', 1)], pageFrom('friend')])).requestedPages()).toEqual([1]);
        });

        it('stops at the first message of the group', async () => {
            expect((await openChat([pageFrom('blocked'), pageFrom('blocked', 3)])).requestedPages()).toEqual([1, 2]);
            expect((await openChat([pageFrom('blocked'), []])).requestedPages()).toEqual([1, 2]);
        });

        it('stops after 200 messages', async () => {
            expect((await openChat(Array.from({ length: 8 }, () => pageFrom('blocked')))).requestedPages()).toEqual([1, 2, 3, 4]);
        });

        it('does not repeat a page that failed', async () => {
            expect((await openChat([pageFrom('blocked'), new Error('timeout')])).requestedPages()).toEqual([1, 2]);
        });

        it('does not repeat a page that brought nothing', async () => {
            const { page, props, requestedPages } = await openChat([[]]);
            props.messages.forumMsgs[GROUP_ID] = pageFrom('blocked');
            // As when the browser is offline: the request resolves and the thread stays as it was
            props.searchForumMessages.mockImplementation(() => Promise.resolve());
            await page.loadMessages(2);

            expect(requestedPages()).toEqual([1, 2]);
        });

        it('stops once the page is left', async () => {
            const { page, props } = buildPage(viewer);
            props.searchForumMessages.mockImplementation(() => {
                props.messages.forumMsgs[GROUP_ID] = pageFrom('blocked');
                return Promise.resolve();
            });
            page.componentDidMount();
            page.componentWillUnmount();
            await flush();

            expect(props.searchForumMessages).toHaveBeenCalledTimes(1);
        });

        it('still welcomes to a group without messages', async () => {
            const { page, requestedPages } = await openChat([[]]);

            expect(requestedPages()).toEqual([1]);
            expect(JSON.stringify(page.renderChatTab())).toContain('pages.chatForum.welcome');
        });
    });
});
