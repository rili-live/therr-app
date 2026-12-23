import { expect } from 'chai';
import sinon from 'sinon';
import Store from '../../src/store';
import handleBouncedEmail from '../../src/handlers/emailBounces';

const makeRes = () => {
    const res: any = {
        statusCode: undefined,
        body: undefined,
        status(code: number) { res.statusCode = code; return res; },
        send(body: any) { res.body = body; return res; },
    };
    return res;
};

const bounce = (overrides = {}) => ({
    notificationType: 'Bounce',
    bounce: {
        bounceType: 'Permanent',
        bounceSubType: 'General',
        bouncedRecipients: [{ emailAddress: 'gone@example.com', diagnosticCode: 'smtp; 550 "no such user"' }],
        ...overrides,
    },
});

// The shape SES sends: a complaint has no `bounce` object
const complaint = (overrides = {}) => ({
    notificationType: 'Complaint',
    complaint: {
        complaintFeedbackType: 'abuse',
        complainedRecipients: [{ emailAddress: 'annoyed@example.com' }],
        ...overrides,
    },
});

describe('SES bounce and complaint notifications', () => {
    let getUserStub: sinon.SinonStub;
    let updateStub: sinon.SinonStub;

    const run = async (notification: any) => {
        const res = makeRes();
        const Message = typeof notification === 'string' ? notification : JSON.stringify(notification);
        await handleBouncedEmail({ body: { Message } }, res);
        return res;
    };

    beforeEach(() => {
        getUserStub = sinon.stub(Store.users, 'getUserByEmail').callsFake(async (email: string) => [{ id: `id-${email}`, email }]);
        updateStub = sinon.stub(Store.users, 'updateUser').resolves([]);
    });

    afterEach(() => {
        sinon.restore();
    });

    it('turns off every email setting on a permanent bounce', async () => {
        const res = await run(bounce());
        expect(res.statusCode).to.equal(200);
        expect(updateStub.calledOnce).to.equal(true);
        const [settings, conditions] = updateStub.firstCall.args;
        expect(conditions).to.deep.equal({ id: 'id-gone@example.com' });
        expect(Object.keys(settings)).to.have.lengthOf(8);
        expect(Object.values(settings).every((value) => value === false)).to.equal(true);
    });

    it('does not tell the caller which account an address belongs to', async () => {
        const res = await run(bounce());
        expect(res.body).to.deep.equal({ message: 'Successfully handled bounced email alert' });
    });

    it('acts on a complaint, which lists its recipients under its own key', async () => {
        await run(complaint());
        expect(updateStub.calledOnce).to.equal(true);
        expect(updateStub.firstCall.args[1]).to.deep.equal({ id: 'id-annoyed@example.com' });
    });

    it('acts on a complaint with no feedback type', async () => {
        await run(complaint({ complaintFeedbackType: undefined }));
        expect(updateStub.calledOnce).to.equal(true);
    });

    ['not-spam', 'auth-failure'].forEach((complaintFeedbackType) => {
        it(`ignores a ${complaintFeedbackType} report`, async () => {
            const res = await run(complaint({ complaintFeedbackType }));
            expect(res.statusCode).to.equal(200);
            expect(updateStub.called).to.equal(false);
        });
    });

    it('acts on every bounced recipient, not only the first', async () => {
        await run(bounce({ bouncedRecipients: [{ emailAddress: 'a@example.com' }, { emailAddress: 'b@example.com' }] }));
        expect(updateStub.args.map(([, conditions]) => conditions.id)).to.have.members(['id-a@example.com', 'id-b@example.com']);
    });

    it('leaves a user alone on a transient bounce, unless the mailbox is full', async () => {
        await run(bounce({ bounceType: 'Transient', bounceSubType: 'General' }));
        expect(updateStub.called).to.equal(false);
        await run(bounce({ bounceType: 'Transient', bounceSubType: 'MailboxFull' }));
        expect(updateStub.calledOnce).to.equal(true);
    });

    it('acknowledges an address with no account, and a message that is not an SES event', async () => {
        getUserStub.resetBehavior();
        getUserStub.resolves([]);
        expect((await run(bounce())).statusCode).to.equal(200);
        expect((await run('You have chosen to subscribe to the topic.')).statusCode).to.equal(200);
        expect(updateStub.called).to.equal(false);
    });

    it('answers 500 when the database fails, instead of leaving the request open', async () => {
        getUserStub.resetBehavior();
        getUserStub.rejects(new Error('connection refused'));
        expect((await run(bounce())).statusCode).to.equal(500);
    });
});
