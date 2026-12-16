/**
 * The "New User Registration" admin email marks test accounts (`main.users."isTestUser"`) in the
 * subject and body, so a Play pre-launch run or a closed tester signing up does not read as a
 * real new user in the inbox.
 */
import { expect } from 'chai';
import sinon from 'sinon';
import sendNewUserAdminNotificationEmail, { TEST_ACCOUNT_MARKER } from '../../src/api/email/admin/sendNewUserAdminNotificationEmail';
import { awsSES } from '../../src/api/aws';

process.env.NODE_ENV = process.env.NODE_ENV || 'development';

describe('sendNewUserAdminNotificationEmail', () => {
    let sesStub: sinon.SinonStub;

    beforeEach(() => {
        sesStub = sinon.stub(awsSES, 'sendEmail').resolves({ MessageId: 'test-message-id' });
    });

    afterEach(() => {
        sinon.restore();
    });

    const send = (isTestUser?: boolean) => sendNewUserAdminNotificationEmail({
        subject: '[New User] New User Registration',
        toAddresses: ['admin@example.com'],
        agencyDomainName: '',
        brandVariation: 'habits',
        platform: 'mobile',
    }, {
        name: 'Jane Doe',
        isTestUser,
    }, {
        isBusinessAccount: false,
        isDashboardRegistration: false,
    });

    const sentSubject = () => sesStub.args[0][0].Content.Simple.Subject.Data;
    const sentHtml = () => sesStub.args[0][0].Content.Simple.Body.Html.Data;

    it('marks a test account in the subject and the body', async () => {
        await send(true);

        expect(sentSubject()).to.equal(`[New User] New User Registration ${TEST_ACCOUNT_MARKER}`);
        expect(sentHtml()).to.contain(`A new user ${TEST_ACCOUNT_MARKER} (mobile, brand: habits)`);
    });

    it('leaves a real user\'s email exactly as before', async () => {
        await send(false);

        expect(sentSubject()).to.equal('[New User] New User Registration');
        expect(sentHtml()).to.contain('A new user (mobile, brand: habits)');
        expect(sentHtml()).to.not.contain(TEST_ACCOUNT_MARKER);
    });

    it('treats an absent flag as a real user', async () => {
        await send(undefined);

        expect(sentSubject()).to.not.contain(TEST_ACCOUNT_MARKER);
        expect(sentHtml()).to.not.contain(TEST_ACCOUNT_MARKER);
    });
});
