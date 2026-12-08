/**
 * @jest-environment jsdom
 */
/* eslint-disable import/first */

jest.mock('therr-react/redux/actions', () => ({
    MessageActions: {},
    SocketActions: {},
}));
jest.mock('therr-react/components/mantine', () => ({
    MantineButton: () => null,
    MantineInput: () => null,
}));
jest.mock('therr-react/types', () => ({}));
jest.mock('../../wrappers/withNavigation', () => (c: any) => c);
jest.mock('../../wrappers/withTranslation', () => (c: any) => c);

import { ForumComponent } from '../Forum';

const GROUP_ID = 'group-on-this-page';
const ME = 'user-1';

const buildForum = ({ isMember }: { isMember: boolean }) => {
    const sendForumMessage = jest.fn();
    const forum = new ForumComponent({
        routeParams: { groupId: GROUP_ID },
        translate: (key: string) => key,
        sendForumMessage,
        user: {
            details: { id: ME, userName: 'me' },
            // The socket's last-joined room lags behind the page after navigating between groups.
            socketDetails: { currentRoom: 'previously-viewed-group' },
            myUserGroups: isMember ? { [GROUP_ID]: { status: 'approved' } } : {},
        },
    } as any);
    forum.state = { ...forum.state, inputs: { message: 'hello' } };
    forum.onInputChange = jest.fn() as any;

    return { forum, sendForumMessage };
};

const clickSend = (forum: ForumComponent) => forum.onButtonClick({
    preventDefault: () => undefined,
    target: { id: 'message' },
});

describe('Forum send', () => {
    it('posts to the group this page shows, not the socket\'s last-joined room', () => {
        const { forum, sendForumMessage } = buildForum({ isMember: true });

        clickSend(forum);

        expect(sendForumMessage).toHaveBeenCalledTimes(1);
        expect(sendForumMessage.mock.calls[0][0].roomId).toBe(GROUP_ID);
    });

    it('sends nothing for a viewer who is not an approved member', () => {
        const { forum, sendForumMessage } = buildForum({ isMember: false });

        clickSend(forum);

        expect(sendForumMessage).not.toHaveBeenCalled();
    });
});
