import { expect } from 'chai';
import sinon from 'sinon';
import { AccessLevels } from 'therr-js-utilities/constants';
import Store from '../../src/store';
import * as emailApi from '../../src/api/email';
import { awsSES } from '../../src/api/aws';
import { resendVerification } from '../../src/handlers/userVerification';

const makeRes = () => {
    const res: any = {
        statusCode: undefined,
        body: undefined,
        status(code: number) { res.statusCode = code; return res; },
        send(body: any) { res.body = body; return res; },
    };
    return res;
};

describe('resendVerification', () => {
    let user: any;
    let sendStub: sinon.SinonStub;
    let deleteStub: sinon.SinonStub;
    let createCodeStub: sinon.SinonStub;

    const run = async (headers: any = { 'x-brand-variation': 'habits', 'x-localecode': 'en-us' }) => {
        const res = makeRes();
        await resendVerification({ headers, body: { email: 'sam@example.com', type: 'email' } } as any, res, (() => undefined) as any);
        return res;
    };

    beforeEach(() => {
        user = {
            id: 'user-1', email: 'sam@example.com', accessLevels: [AccessLevels.DEFAULT], verificationCodes: {},
        };
        sinon.stub(Store.users, 'getUserByConditions').callsFake(async () => [user]);
        sinon.stub(Store.users, 'updateUser').callsFake(async () => [{ ...user }]);
        sinon.stub(Store.users, 'getUserByEmail').resolves([]);
        sinon.stub(Store.blacklistedEmails, 'get').resolves([]);
        createCodeStub = sinon.stub(Store.verificationCodes, 'createCode').resolves([]);
        deleteStub = sinon.stub(Store.users, 'deleteUsers').resolves([]);
        sendStub = sinon.stub(awsSES, 'sendEmail').resolves({ MessageId: 'ses-1' } as any);
    });

    afterEach(() => {
        sinon.restore();
    });

    it('sends a new link to someone who is not verified', async () => {
        const res = await run();

        expect(res.statusCode).to.equal(200);
        expect(createCodeStub.calledOnce).to.equal(true);
        expect(sendStub.calledOnce).to.equal(true);
    });

    [AccessLevels.EMAIL_VERIFIED, AccessLevels.EMAIL_VERIFIED_MISSING_PROPERTIES].forEach((level) => {
        it(`says the e-mail is already verified for ${level}, and sends nothing`, async () => {
            user.accessLevels = [AccessLevels.DEFAULT, level];
            const res = await run();

            expect(res.statusCode).to.equal(400);
            expect(res.body.message).to.equal('Email already verified');
            expect(createCodeStub.called).to.equal(false);
            expect(sendStub.called).to.equal(false);
        });
    });

    it('does not claim an e-mail was sent when SES refuses it or the address is on the bounce list', async () => {
        sendStub.rejects(new Error('MessageRejected'));
        expect((await run()).statusCode).to.equal(500);

        sendStub.resolves({ MessageId: 'ses-1' } as any);
        (Store.blacklistedEmails.get as sinon.SinonStub).resolves([{ email: 'sam@example.com' }]);
        expect((await run()).statusCode).to.equal(500);
        expect(deleteStub.called).to.equal(false);
    });

    it('keeps the account when the e-mail cannot be built or sent', async () => {
        sinon.stub(emailApi, 'sendVerificationEmail').rejects(new Error('template failed'));
        const res = await run();

        expect(res.statusCode).to.equal(500);
        expect(deleteStub.called).to.equal(false);
    });
});
