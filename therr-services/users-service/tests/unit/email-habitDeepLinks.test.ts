/**
 * #3286 — retention emails deep-link to the habit with UTM tags. They used to link to the bare
 * app host, so a return from email could neither land on the habit nor be attributed.
 */
import { expect } from 'chai';
import sinon from 'sinon';
import sendHabitRetentionEmail from '../../src/api/email/for-social/sendHabitRetentionEmail';
import sendFirstHabitNudgeEmail from '../../src/api/email/for-social/sendFirstHabitNudgeEmail';
import { buildHabitEmailLink } from '../../src/utilities/habitEmailLink';
import { RetentionMessageVariant } from '../../src/utilities/retentionLadder';
import { awsSES } from '../../src/api/aws';

process.env.NODE_ENV = process.env.NODE_ENV || 'development';

const HABIT_ID = '2a8f9c1e-7b3d-4a2e-9f11-6c5d4e3b2a10';
const VARIANTS: RetentionMessageVariant[] = ['first-checkin', 'day-two', 'comeback', 'comeback-no-bonus', 'fresh-start'];

describe('habit email deep links (#3286)', () => {
    let sesStub: sinon.SinonStub;
    const sentHtml = () => sesStub.lastCall.args[0].Content.Simple.Body.Html.Data as string;

    beforeEach(() => {
        sesStub = sinon.stub(awsSES, 'sendEmail').resolves({ MessageId: 'test-message-id' });
    });

    afterEach(() => sinon.restore());

    VARIANTS.forEach((variant) => {
        it(`the ${variant} email links to the habit with check-in intent and its UTM`, async () => {
            await sendHabitRetentionEmail(variant, {
                locale: 'en-us', toAddresses: ['a@example.com'], agencyDomainName: '', brandVariation: 'habits',
            }, { habitName: 'Read', habitGoalId: HABIT_ID });

            const html = sentHtml().replace(/&amp;/g, '&').replace(/&#x3D;/g, '=');
            expect(html).to.contain(
                `https://habits.therr.com/habits/${HABIT_ID}?checkin=1&utm_source=email&utm_medium=retention&utm_campaign=${variant}`,
            );
        });
    });

    it('the first-habit nudge carries its UTM without a habit path', async () => {
        await sendFirstHabitNudgeEmail({
            subject: 'x', locale: 'en-us', toAddresses: ['a@example.com'], agencyDomainName: '', brandVariation: 'habits',
        }, {});
        const html = sentHtml().replace(/&amp;/g, '&').replace(/&#x3D;/g, '=');
        expect(html).to.contain('https://habits.therr.com/?utm_source=email&utm_medium=onboarding&utm_campaign=first-habit-nudge');
    });

    describe('buildHabitEmailLink', () => {
        it('drops a habit id that is not a uuid rather than building a broken path', () => {
            expect(buildHabitEmailLink({
                appHost: 'https://habits.therr.com/', habitGoalId: '../x', medium: 'retention', campaign: 'comeback',
            })).to.equal('https://habits.therr.com/?utm_source=email&utm_medium=retention&utm_campaign=comeback');
        });
    });
});
