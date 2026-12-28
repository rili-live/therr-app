import { expect } from 'chai';
import sinon from 'sinon';
import Store from '../../src/store';
import redisClient from '../../src/store/redisClient';
import * as emailModule from '../../src/api/email/admin/sendRewardsExchangeEmail';
import { requestRewardsExchange } from '../../src/handlers/rewards';

const USER = 'aaaaaaaa-0000-4000-8000-00000000000a';

const call = async (body: any) => {
    const captured: { statusCode?: number; body?: any } = {};
    const res: any = {
        status: (statusCode: number) => {
            captured.statusCode = statusCode;
            return { send: (payload: any) => { captured.body = payload; return payload; } };
        },
    };
    await requestRewardsExchange({ headers: { 'x-userid': USER }, body }, res);
    return captured;
};

describe('Rewards handler — an exchange requested twice (#3773)', () => {
    let sendEmail: sinon.SinonStub;
    let redisSet: sinon.SinonStub;
    const keys = new Set<string>();

    beforeEach(() => {
        keys.clear();
        sinon.stub(Store.users, 'getUserById').resolves([{ userName: 'sam', email: 'sam@example.com', settingsTherrCoinTotal: 500 }] as any);
        sinon.stub(Store.users, 'sumTotalCoins').resolves([{ totalTherrCoinSupply: 1000 }] as any);
        sinon.stub(Store.config, 'get').resolves([{ value: '100', type: 'number' }] as any);
        sendEmail = sinon.stub(emailModule, 'default').resolves({} as any);
        // SET key value EX ttl NX, as Redis answers it
        redisSet = sinon.stub(redisClient, 'set').callsFake((async (key: string) => {
            if (keys.has(key)) return null;
            keys.add(key);
            return 'OK';
        }) as any);
        sinon.stub(redisClient, 'del').callsFake((async (key: string) => (keys.delete(key) ? 1 : 0)) as any);
    });

    afterEach(() => sinon.restore());

    it('e-mails staff once, and answers both requests the same way', async () => {
        const first = await call({ amount: 500, provider: 'amazon' });
        const second = await call({ amount: 500, provider: 'amazon' });

        expect(first.statusCode).to.equal(200);
        expect(second).to.deep.equal(first);
        expect(sendEmail.callCount).to.equal(1);
        expect(redisSet.firstCall.args.slice(2)).to.deep.equal(['EX', 3600, 'NX']);
    });

    it('sends a request for another gift card', async () => {
        await call({ amount: 500, provider: 'amazon' });
        await call({ amount: 500, provider: 'visa' });

        expect(sendEmail.callCount).to.equal(2);
    });

    // `sendEmail` resolves with the error when SES refuses the message.
    it('says so, and can be asked again at once, when the e-mail failed', async () => {
        sendEmail.onFirstCall().resolves(new Error('SES down'));

        const refused = await call({ amount: 500 });
        expect(refused.statusCode).to.equal(500);
        expect(JSON.stringify(refused.body)).to.not.contain('SES down');
        expect((await call({ amount: 500 })).statusCode).to.equal(200);
        expect(sendEmail.callCount).to.equal(2);
    });

    it('still sends when Redis refuses', async () => {
        redisSet.rejects(new Error('redis down'));

        expect((await call({ amount: 500 })).statusCode).to.equal(200);
        expect(sendEmail.callCount).to.equal(1);
    });

    it('still sends when Redis never answers', async () => {
        const clock = sinon.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
        redisSet.returns(new Promise(() => {}));
        const pending = call({ amount: 500 });
        await clock.tickAsync(2000);

        expect((await pending).statusCode).to.equal(200);
        expect(sendEmail.callCount).to.equal(1);
    });
});
