/**
 * Regression guard: admin notifications (new user, feedback, coach waitlist, ...) combine the
 * handler's toAddresses with AWS_FEEDBACK_EMAIL_ADDRESS and AWS_NOTIFY_ADMIN_EMAIL_ADDRESSES.
 * When the same inbox is in more than one of those, SES was handed it repeatedly.
 */
import { expect } from 'chai';
import sinon from 'sinon';
import sendEmail, { dedupeEmailAddresses } from '../../src/api/email/sendEmail';
import sendNewUserAdminNotificationEmail from '../../src/api/email/admin/sendNewUserAdminNotificationEmail';
import { awsSES } from '../../src/api/aws';

process.env.NODE_ENV = process.env.NODE_ENV || 'development';

describe('email recipient dedupe', () => {
    describe('dedupeEmailAddresses', () => {
        it('drops repeats case-insensitively, trims, drops blanks and keeps first-seen order', () => {
            expect(dedupeEmailAddresses([
                'info@therr.com', ' INFO@therr.com ', '', undefined, null, 'other@therr.com', 'info@therr.com',
            ])).to.deep.equal(['info@therr.com', 'other@therr.com']);
        });

        it('returns an empty list for no input', () => {
            expect(dedupeEmailAddresses()).to.deep.equal([]);
        });
    });

    describe('sending', () => {
        let sesStub: sinon.SinonStub;
        const originalFeedback = process.env.AWS_FEEDBACK_EMAIL_ADDRESS;
        const originalNotify = process.env.AWS_NOTIFY_ADMIN_EMAIL_ADDRESSES;

        beforeEach(() => {
            sesStub = sinon.stub(awsSES, 'sendEmail').resolves({ MessageId: 'test-message-id' });
        });

        afterEach(() => {
            sinon.restore();
            process.env.AWS_FEEDBACK_EMAIL_ADDRESS = originalFeedback;
            process.env.AWS_NOTIFY_ADMIN_EMAIL_ADDRESSES = originalNotify;
        });

        const sentTo = () => sesStub.args[0][0].Destination.ToAddresses;

        it('sendEmail hands SES each address once', async () => {
            await sendEmail({
                subject: 'Subject',
                toAddresses: ['someone@example.com', 'someone@example.com', 'Someone@Example.com'],
                agencyDomainName: '',
                brandVariation: 'therr',
            }, { header: 'Header', body1: 'Body' });

            expect(sentTo()).to.deep.equal(['someone@example.com']);
        });

        it('a new-user admin notification reaches info@ once when it is in both env lists and toAddresses', async () => {
            process.env.AWS_FEEDBACK_EMAIL_ADDRESS = 'info@example.com';
            process.env.AWS_NOTIFY_ADMIN_EMAIL_ADDRESSES = 'info@example.com';

            await sendNewUserAdminNotificationEmail({
                subject: 'New user',
                toAddresses: ['info@example.com'],
                agencyDomainName: '',
                brandVariation: 'therr',
                platform: 'mobile',
            }, { name: 'Someone' }, { isBusinessAccount: false, isDashboardRegistration: false });

            expect(sentTo()).to.deep.equal(['info@example.com']);
        });
    });
});
