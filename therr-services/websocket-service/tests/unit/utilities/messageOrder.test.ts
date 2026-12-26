import { expect } from 'chai';
import sinon from 'sinon';
import { SocketClientActionTypes } from 'therr-js-utilities/constants';
import * as restRequestModule from '../../../src/utilities/restRequest';
import redisHelper from '../../../src/utilities/redisHelper';
import { sendDirectMessage, sendForumMessage } from '../../../src/handlers/messages';
import createActionHandler from '../../../src/utilities/createActionHandler';
import createTurnTaker from '../../../src/utilities/createTurnTaker';

const MAX_TURN_MS = 1000;

const deferred = () => {
    let resolve: () => void = () => undefined;
    const promise = new Promise<void>((res) => { resolve = res; });
    return { promise, resolve };
};

describe('chat message order (#3700)', () => {
    const socket: any = { id: 'socket-123' };
    let clock: sinon.SinonFakeTimers;
    let events: string[];
    let authentications: { [text: string]: Promise<any> };
    let saves: { [text: string]: Promise<any> };
    let onAction: (action: any) => Promise<void>;

    const send = (text: string, type: string = SocketClientActionTypes.SEND_MESSAGE) => onAction({ type, data: text });
    const flush = () => clock.tickAsync(0);

    beforeEach(() => {
        clock = sinon.useFakeTimers();
        events = [];
        authentications = {};
        saves = {};
        // The same steps as the listener in index.ts: authenticate, wait for the turn, save
        onAction = createActionHandler(socket, async ({ data: text }, myTurn) => {
            const isRefused = await authentications[text] === false;
            if (isRefused) {
                return;
            }
            await myTurn;
            events.push(`saving ${text}`);
            await saves[text];
            events.push(`saved ${text}`);
        }, createTurnTaker(MAX_TURN_MS));
    });

    afterEach(() => {
        clock.restore();
        sinon.restore();
    });

    it('saves messages one at a time, across group and direct messages', async () => {
        const firstSave = deferred();
        saves.first = firstSave.promise;

        send('first');
        send('second', SocketClientActionTypes.SEND_DIRECT_MESSAGE);
        send('third');
        await flush();
        expect(events).to.deep.equal(['saving first']);

        firstSave.resolve();
        await flush();
        expect(events).to.deep.equal([
            'saving first', 'saved first', 'saving second', 'saved second', 'saving third', 'saved third',
        ]);
    });

    it('goes by when messages arrived, not by when their token check finished', async () => {
        const firstCheck = deferred();
        authentications.first = firstCheck.promise;

        send('first');
        send('second');
        await flush();
        expect(events).to.deep.equal([]);

        firstCheck.resolve();
        await flush();
        expect(events).to.deep.equal(['saving first', 'saved first', 'saving second', 'saved second']);
    });

    it('goes on after a while when a save hangs, and keeps the rest in order', async () => {
        const secondSave = deferred();
        saves.first = deferred().promise;
        saves.second = secondSave.promise;

        send('first');
        send('second');
        send('third');
        await clock.tickAsync(MAX_TURN_MS - 1);
        expect(events).to.deep.equal(['saving first']);

        await clock.tickAsync(1);
        expect(events).to.deep.equal(['saving first', 'saving second']);

        secondSave.resolve();
        await flush();
        expect(events.slice(2)).to.deep.equal(['saved second', 'saving third', 'saved third']);
    });

    it('goes on after a failed save', async () => {
        saves.first = Promise.reject(new Error('messages-service is down'));

        await Promise.all([send('first'), send('second')]);

        expect(events).to.deep.equal(['saving first', 'saving second', 'saved second']);
    });

    it('does not let a refused message pull the next one ahead of an earlier one', async () => {
        const firstSave = deferred();
        saves.first = firstSave.promise;
        authentications.second = Promise.resolve(false);

        send('first');
        send('second');
        send('third');
        await flush();
        expect(events).to.deep.equal(['saving first']);

        firstSave.resolve();
        await flush();
        expect(events.slice(1)).to.deep.equal(['saved first', 'saving third', 'saved third']);
    });

    it('does not make other actions wait', async () => {
        saves.first = deferred().promise;

        send('first');
        await send('update', SocketClientActionTypes.UPDATE_NOTIFICATION);

        expect(events).to.include('saved update');
    });

    it('leaves no timer behind', async () => {
        await Promise.all([send('first'), send('second')]);
        await flush();

        expect(clock.countTimers()).to.equal(0);
    });

    it('stores and relays in order through the real handlers, without waiting for the notifications', async () => {
        const token = { id: 'caller-id', userName: 'caller' };
        const config = { headers: { 'x-brand-variation': 'therr' } } as any;
        const firstSave = deferred();
        const relayed: string[] = [];
        const chatSocket: any = {
            id: 'socket-1',
            handshake: { query: { token: 'jwt' } },
            emit: (_event: string, { data }: any) => { relayed.push(data.message.text); },
            broadcast: { to: () => ({ emit: () => undefined }) },
            nsp: { in: () => ({ fetchSockets: async () => [] }) },
        };
        sinon.stub(redisHelper, 'getUserById').resolves(null);
        sinon.stub(redisHelper, 'throttleDmNotifications').resolves(false as any);
        const stored: string[] = [];
        const notified: string[] = [];
        sinon.stub(restRequestModule, 'default').callsFake((async (_config: any, { url, data }: any) => {
            if (url.endsWith('/notify-members')) {
                notified.push(data.message);
                return deferred().promise;
            }
            if (data.message === 'first') {
                await firstSave.promise;
            }
            stored.push(data.message);
            return { data: { id: data.message, createdAt: new Date().toISOString() } };
        }) as any);
        const onChatAction = createActionHandler(chatSocket, async ({ type, data }, myTurn) => {
            await myTurn;
            await (type === SocketClientActionTypes.SEND_MESSAGE ? sendForumMessage : sendDirectMessage)(config, chatSocket, data, token);
        });

        onChatAction({ type: SocketClientActionTypes.SEND_MESSAGE, data: { roomId: 'group-1', message: 'first' } });
        onChatAction({ type: SocketClientActionTypes.SEND_MESSAGE, data: { roomId: 'group-1', message: 'second' } });
        onChatAction({ type: SocketClientActionTypes.SEND_DIRECT_MESSAGE, data: { to: { id: 'friend' }, message: 'third' } });
        onChatAction({ type: SocketClientActionTypes.SEND_DIRECT_MESSAGE, data: { to: { id: 'friend' }, message: 'fourth' } });
        await flush();
        expect(stored).to.deep.equal([]);

        firstSave.resolve();
        await flush();
        expect(stored).to.deep.equal(['first', 'second', 'third', 'fourth']);
        expect(relayed).to.deep.equal(['first', 'second', 'third', 'fourth']);
        // users-service reads the tags from the text
        expect(notified).to.deep.equal(['first', 'second']);
    });
});
