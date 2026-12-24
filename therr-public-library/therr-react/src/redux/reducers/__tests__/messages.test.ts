import { SocketClientActionTypes, SocketServerActionTypes } from 'therr-js-utilities/constants';
import reducer from '../messages';
import { MessageActionTypes } from '../../../types/redux/messages';

describe('messages reducer', () => {
    let initialState: any;

    beforeEach(() => {
        initialState = reducer(undefined, { type: '@@INIT' });
    });

    it('returns initial state with correct shape', () => {
        expect(Array.from(initialState.forums)).toEqual([]);
        expect(initialState.dms).toBeDefined();
        expect(initialState.forumMsgs).toBeDefined();
    });

    // Forum Messages
    it('handles JOINED_ROOM with message', () => {
        const result = reducer(initialState, {
            type: SocketServerActionTypes.JOINED_ROOM,
            data: {
                roomId: 'room1',
                message: { key: 'msg1', text: 'Hello' },
            },
        });
        expect(result.forumMsgs.room1.length).toBe(1);
        expect(result.forumMsgs.room1[0].text).toBe('Hello');
    });

    it('handles SEND_MESSAGE by prepending to room', () => {
        const withRoom = reducer(initialState, {
            type: SocketServerActionTypes.JOINED_ROOM,
            data: {
                roomId: 'room1',
                message: { key: 'msg1', text: 'First' },
            },
        });
        const result = reducer(withRoom, {
            type: SocketServerActionTypes.SEND_MESSAGE,
            data: {
                roomId: 'room1',
                message: { key: 'msg2', text: 'Second' },
            },
        });
        expect(result.forumMsgs.room1.length).toBe(2);
        expect(result.forumMsgs.room1[0].text).toBe('Second');
    });

    it('handles GET_FORUM_MESSAGES', () => {
        const result = reducer(initialState, {
            type: MessageActionTypes.GET_FORUM_MESSAGES,
            data: {
                roomId: 'room1',
                messages: [{ key: 'msg1' }, { key: 'msg2' }],
            },
        });
        expect(result.forumMsgs.room1.length).toBe(2);
    });

    it('keeps a message that arrived live while page one was loading, and nothing older or repeated', () => {
        const at = (minute: number) => `2026-12-24T10:0${minute}:00.000Z`;
        const live = (state: any, message: any) => reducer(state, {
            type: SocketServerActionTypes.SEND_MESSAGE, data: { roomId: 'room1', message },
        } as any);
        let state: any = live(initialState, { id: 'old', createdAt: at(1) });
        state = live(state, { id: 'on-page', createdAt: at(3) });
        state = live(state, { id: 'joined', createdAt: at(4), isAnnouncement: true });
        state = live(state, { id: 'live', createdAt: at(5) });
        const load = (messages: any[]) => reducer(state, {
            type: MessageActionTypes.GET_FORUM_MESSAGES, data: { roomId: 'room1', messages, isLastPage: false },
        } as any) as any;

        const result = load([{ id: 'on-page', createdAtUnformatted: at(3) }, { id: 'missed', createdAtUnformatted: at(2) }]);

        expect(result.forumMsgs.room1.map((message) => message.id)).toEqual(['live', 'on-page', 'missed']);
        expect(load([]).forumMsgs.room1).toEqual([]);
    });

    // DMs
    it('handles GET_DIRECT_MESSAGES', () => {
        const result = reducer(initialState, {
            type: MessageActionTypes.GET_DIRECT_MESSAGES,
            data: {
                contextUserId: 'user1',
                messages: [{ key: 'dm1' }, { key: 'dm2' }],
                isLastPage: false,
            },
        });
        expect(result.dms.user1.length).toBe(2);
    });

    it('handles GET_DIRECT_MESSAGES marks last message on last page', () => {
        const result = reducer(initialState, {
            type: MessageActionTypes.GET_DIRECT_MESSAGES,
            data: {
                contextUserId: 'user1',
                messages: [{ key: 'dm1' }, { key: 'dm2' }],
                isLastPage: true,
            },
        });
        expect(result.dms.user1[1].isFirstMessage).toBe(true);
    });

    it('handles GET_MORE_DIRECT_MESSAGES appending', () => {
        const initial = reducer(initialState, {
            type: MessageActionTypes.GET_DIRECT_MESSAGES,
            data: {
                contextUserId: 'user1',
                messages: [{ key: 'dm1' }],
                isLastPage: false,
            },
        });
        const result = reducer(initial, {
            type: MessageActionTypes.GET_MORE_DIRECT_MESSAGES,
            data: {
                contextUserId: 'user1',
                messages: [{ key: 'dm2' }],
                isLastPage: false,
            },
        });
        expect(result.dms.user1.length).toBe(2);
    });

    describe.each([
        ['direct messages', 'dms', 'contextUserId', MessageActionTypes.GET_DIRECT_MESSAGES,
            MessageActionTypes.GET_MORE_DIRECT_MESSAGES, SocketServerActionTypes.SEND_DIRECT_MESSAGE],
        ['group messages', 'forumMsgs', 'roomId', MessageActionTypes.GET_FORUM_MESSAGES,
            MessageActionTypes.GET_MORE_FORUM_MESSAGES, SocketServerActionTypes.SEND_MESSAGE],
    ])('paging back through %s', (_name, slice, threadKey, firstPageType, olderPageType, liveType) => {
        const PAGE_SIZE = 50;
        // Newest first, like the API: message-0 is the newest
        const getPage = (start: number) => Array.from({ length: PAGE_SIZE }, (_, i) => ({ id: `message-${start + i}` }));
        const load = (state: any, type: string, messages: any[], isLastPage = false) => reducer(state, {
            type,
            data: { [threadKey]: 'thread1', messages, isLastPage },
        } as any);
        const getIds = (state: any) => state[slice].thread1.map((message) => message.id);

        it('keeps the newest messages past 200, with the oldest at the end', () => {
            let state: any = load(initialState, firstPageType, getPage(0));
            [50, 100, 150, 200, 250].forEach((start) => { state = load(state, olderPageType, getPage(start), start === 250); });

            expect(getIds(state)).toEqual(Array.from({ length: 300 }, (_, i) => `message-${i}`));
            expect(state[slice].thread1[299].isFirstMessage).toBe(true);
        });

        it('does not repeat messages when a new one has shifted the pages', () => {
            const opened = load(initialState, firstPageType, getPage(0));
            const withLive = reducer(opened, {
                type: liveType,
                data: { [threadKey]: 'thread1', message: { id: 'live' } },
            } as any);
            const result = load(withLive, olderPageType, getPage(PAGE_SIZE - 1));

            expect(getIds(result)).toEqual(['live', ...Array.from({ length: 99 }, (_, i) => `message-${i}`)]);
        });
    });

    it('handles GET_MY_DIRECT_MESSAGES', () => {
        const result = reducer(initialState, {
            type: MessageActionTypes.GET_MY_DIRECT_MESSAGES,
            data: {
                results: [{ id: 'conv1' }],
                pagination: { page: 1 },
            },
        });
        expect(result.myDMs.length).toBe(1);
        expect(result.myDMsPagination.page).toBe(1);
    });

    it('handles GET_MORE_OF_MY_DIRECT_MESSAGES appending', () => {
        const initial = reducer(initialState, {
            type: MessageActionTypes.GET_MY_DIRECT_MESSAGES,
            data: {
                results: [{ id: 'conv1' }],
                pagination: { page: 1 },
            },
        });
        const result = reducer(initial, {
            type: MessageActionTypes.GET_MORE_OF_MY_DIRECT_MESSAGES,
            data: {
                results: [{ id: 'conv2' }],
                pagination: { page: 2 },
            },
        });
        expect(result.myDMs.length).toBe(2);
        expect(result.myDMsPagination.page).toBe(2);
    });

    it('handles SEND_DIRECT_MESSAGE by prepending', () => {
        const initial = reducer(initialState, {
            type: MessageActionTypes.GET_DIRECT_MESSAGES,
            data: {
                contextUserId: 'user1',
                messages: [{ key: 'dm1' }],
                isLastPage: false,
            },
        });
        const result = reducer(initial, {
            type: SocketServerActionTypes.SEND_DIRECT_MESSAGE,
            data: {
                contextUserId: 'user1',
                message: { key: 'dm2', text: 'New message' },
            },
        });
        expect(result.dms.user1.length).toBe(2);
        expect(result.dms.user1[0].text).toBe('New message');
    });

    describe('UPDATE_DIRECT_MESSAGE_REACTIONS', () => {
        const withThread = () => reducer(initialState, {
            type: MessageActionTypes.GET_DIRECT_MESSAGES,
            data: {
                contextUserId: 'user1',
                messages: [
                    {
                        id: 'dm1', key: 'dm1', text: 'Hi', reactions: [],
                    },
                    {
                        id: 'dm2', key: 'dm2', text: 'Hey', reactions: [{ userId: 'user1', emoji: '😂' }],
                    },
                ],
            },
        });

        it('replaces only the targeted message\'s reactions', () => {
            const before = withThread();
            const result = reducer(before, {
                type: MessageActionTypes.UPDATE_DIRECT_MESSAGE_REACTIONS,
                data: { contextUserId: 'user1', directMessageId: 'dm1', reactions: [{ userId: 'me', emoji: '❤️' }] },
            });
            expect(result.dms.user1[0].reactions).toEqual([{ userId: 'me', emoji: '❤️' }]);
            expect(result.dms.user1[1]).toBe(before.dms.user1[1]);
        });

        it('ignores a message that is not in the cached thread', () => {
            const before = withThread();
            const result = reducer(before, {
                type: MessageActionTypes.UPDATE_DIRECT_MESSAGE_REACTIONS,
                data: { contextUserId: 'user1', directMessageId: 'missing', reactions: [{ userId: 'me', emoji: '❤️' }] },
            });
            expect(result).toBe(before);
        });

        it('applies the other participant\'s relayed reaction to the reactor\'s thread (#3352)', () => {
            const before = withThread();
            const result = reducer(before, {
                type: SocketServerActionTypes.DIRECT_MESSAGE_REACTIONS_UPDATED,
                data: { contextUserId: 'user1', directMessageId: 'dm1', reactions: [{ userId: 'user1', emoji: '🔥' }] },
            });
            expect(result.dms.user1[0].reactions).toEqual([{ userId: 'user1', emoji: '🔥' }]);
        });

        it('ignores a thread that is not cached', () => {
            const result = reducer(initialState, {
                type: MessageActionTypes.UPDATE_DIRECT_MESSAGE_REACTIONS,
                data: { contextUserId: 'nobody', directMessageId: 'dm1', reactions: [] },
            });
            expect(result).toBe(initialState);
        });
    });

    it('keeps the raw timestamp of live messages, so screens can format it in the reader\'s locale (#3411)', () => {
        const createdAt = '2026-12-10T04:32:00.000Z';
        const dm = reducer(initialState, {
            type: SocketServerActionTypes.SEND_DIRECT_MESSAGE,
            data: { contextUserId: 'user1', message: { key: 'dm1', time: '12/10/26, 4:32am', createdAt } },
        });
        const forum = reducer(initialState, {
            type: SocketServerActionTypes.SEND_MESSAGE,
            data: { roomId: 'room1', message: { key: 'msg1', time: '12/10/26, 4:32am', createdAt } },
        });
        expect(dm.dms.user1[0].createdAtUnformatted).toBe(createdAt);
        expect(forum.forumMsgs.room1[0].createdAtUnformatted).toBe(createdAt);
    });

    it('handles LOGOUT by clearing', () => {
        const populated = reducer(initialState, {
            type: MessageActionTypes.GET_FORUM_MESSAGES,
            data: {
                roomId: 'room1',
                messages: [{ key: 'msg1' }],
            },
        });
        const result = reducer(populated, {
            type: SocketClientActionTypes.LOGOUT,
        });
        expect(result.forums).toEqual([]);
        expect(result.dms).toEqual({});
        expect(result.forumMsgs).toEqual({});
    });

    it('returns state unchanged for unknown action', () => {
        const result = reducer(initialState, { type: 'UNKNOWN_ACTION' });
        expect(result).toBe(initialState);
    });
});
