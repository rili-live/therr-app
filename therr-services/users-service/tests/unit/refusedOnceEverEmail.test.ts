/**
 * A once-ever e-mail is claimed before it is sent. When SES refused one, `sendEmail` resolved as if it had
 * worked, so the message was counted as e-mailed and never tried again (#3839).
 */
import { expect } from 'chai';
import sinon from 'sinon';
import Store from '../../src/store';
import OnboardingMessagesStore from '../../src/store/OnboardingMessagesStore';
import { awsSES } from '../../src/api/aws';
import sendEmail, { EmailNotSentError } from '../../src/api/email/sendEmail';
import sendFirstHabitNudgeEmail from '../../src/api/email/for-social/sendFirstHabitNudgeEmail';
import sendHabitRetentionEmail from '../../src/api/email/for-social/sendHabitRetentionEmail';
import sendPactSeatReminderEmail from '../../src/api/email/for-social/sendPactSeatReminderEmail';
import sendSoloGraceEndingEmail from '../../src/api/email/for-social/sendSoloGraceEndingEmail';
import sendClaimedEmail from '../../src/handlers/helpers/sendClaimedEmail';

const config = {
    subject: 'Subject', locale: 'en-us', toAddresses: ['someone@example.com'], agencyDomainName: '', brandVariation: 'habits',
};
const sesError = (httpStatusCode?: number) => Object.assign(new Error('ses says no'), { $metadata: { httpStatusCode } });

describe('a once-ever e-mail that SES refuses (#3839)', () => {
    let ses: sinon.SinonStub;
    let release: sinon.SinonStub;

    beforeEach(() => {
        sinon.stub(Store.blacklistedEmails, 'get').resolves([] as any);
        sinon.stub(Store.users, 'getUserByEmail').resolves([] as any);
        ses = sinon.stub(awsSES, 'sendEmail');
        release = sinon.stub(Store.onboardingMessages, 'releaseEmailClaim').resolves();
    });

    afterEach(() => {
        sinon.restore();
    });

    it('still looks like a success to every other caller of sendEmail', async () => {
        const refusal = sesError(400);
        ses.rejects(refusal);

        expect(await sendEmail(config, { header: 'Header', body1: 'Body' })).to.equal(refusal);
    });

    const senders: Record<string, () => Promise<unknown>> = {
        'first habit': () => sendFirstHabitNudgeEmail(config, {}),
        'Day 1, Day 2 and comeback': () => sendHabitRetentionEmail('day-two', config, { habitName: 'Read' }),
        'pact seat reminder': () => sendPactSeatReminderEmail(config, {
            fromName: 'Cam', habitName: 'Read', claimUrl: 'https://example.com', claimCode: '', daysLeft: 3,
        }),
    };

    Object.entries(senders).forEach(([name, send]) => {
        it(`gives its claim back and fails: ${name}`, async () => {
            ses.rejects(sesError(429));

            const err = await sendClaimedEmail('user-1', 'key-1', send).catch((e) => e);

            expect(err).to.be.instanceOf(EmailNotSentError);
            expect(release.args).to.deep.equal([['user-1', 'key-1']]);
        });
    });

    it('fails, without a second try, for the solo week reminder: "ends tomorrow" would be false by then', async () => {
        ses.rejects(sesError(429));

        const err = await sendSoloGraceEndingEmail(config, { habitName: 'Read' }).catch((e) => e);

        expect(err).to.be.instanceOf(EmailNotSentError);
        expect(release.called).to.equal(false);
    });

    it('keeps its claim when the e-mail may have gone out: no answer, or a server error', async () => {
        // eslint-disable-next-line no-restricted-syntax
        for (const status of [undefined, 500, 503]) {
            ses.rejects(sesError(status));
            // eslint-disable-next-line no-await-in-loop
            const err = await sendClaimedEmail('user-1', 'key-1', senders['first habit']).catch((e) => e);
            expect(err, String(status)).to.be.instanceOf(EmailNotSentError);
        }
        expect(release.called).to.equal(false);
    });

    it('keeps its claim when the e-mail was sent, or could not be built', async () => {
        ses.resolves({ MessageId: 'id' });
        await sendClaimedEmail('user-1', 'key-1', senders['first habit']);

        const err = await sendClaimedEmail('user-1', 'key-1', async () => { throw new Error('no such template'); }).catch((e) => e);

        expect(err.message).to.equal('no such template');
        expect(release.called).to.equal(false);
    });

    it('reports the refusal, not the failed release, when the claim cannot be given back', async () => {
        ses.rejects(sesError(400));
        release.rejects(new Error('write pool exhausted'));

        const err = await sendClaimedEmail('user-1', 'key-1', senders['first habit']).catch((e) => e);

        expect(err.message).to.equal('ses says no');
    });

    it('gives back one e-mail claim of one person', async () => {
        release.restore();
        const write = { query: sinon.stub().resolves({ rows: [] }) };

        await new OnboardingMessagesStore({ read: write, write } as any).releaseEmailClaim('user-1', 'retention:day-two');

        expect(write.query.firstCall.args[0]).to.equal('delete from "habits"."onboarding_messages"'
            + ' where "userId" = \'user-1\' and "messageKey" = \'retention:day-two\' and "channel" = \'email\'');
    });
});
