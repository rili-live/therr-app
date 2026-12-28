import { expect } from 'chai';
import sinon from 'sinon';
import Store from '../../src/store';
import { createUserConnection } from '../../src/handlers/userConnections';

const REQUESTER = 'user-1';

const send = async (body: Record<string, unknown>) => {
    const captured: { statusCode?: number; body?: any } = {};
    const res: any = {
        status: (statusCode: number) => {
            captured.statusCode = statusCode;
            return { send: (payload: any) => { captured.body = payload; return payload; } };
        },
    };
    await createUserConnection({
        headers: { 'x-userid': REQUESTER, 'x-localecode': 'en-us' },
        body: { requestingUserId: REQUESTER, ...body },
    } as any, res, (() => undefined) as any);
    return captured;
};

// Both cases used to read `.id` of undefined, and the person was told nothing useful.
describe('createUserConnection: nobody to connect to', () => {
    let getConnections: sinon.SinonStub;

    beforeEach(() => {
        sinon.stub(Store.users, 'findUser').resolves([] as any);
        getConnections = sinon.stub(Store.userConnections, 'getUserConnections').resolves([] as any);
    });

    afterEach(() => {
        sinon.restore();
    });

    it('answers 404 for a phone number with no account', async () => {
        const result = await send({ acceptingUserPhoneNumber: '+13125550100' });

        expect(result.statusCode).to.equal(404);
        expect(result.body.message).to.equal('No user found with the provided criteria');
        expect(getConnections.called).to.equal(false);
    });

    it('answers 404 for an account that no longer exists', async () => {
        const result = await send({ acceptingUserId: 'deleted-user' });

        expect(result.statusCode).to.equal(404);
        expect(getConnections.called).to.equal(false);
    });
});
