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
});
