import { expect } from 'chai';
import sinon from 'sinon';
import { BrandVariations, PushNotifications } from 'therr-js-utilities/constants';
import Store from '../../src/store';
import {
    getNewYearPactYear,
    newYearPactMessageKey,
    resolveNewYearPactSendAt,
    runOnboardingNurturePass,
} from '../../src/handlers/helpers/onboardingNurtureDigest';

/**
 * The Dec 31 "new year, new pact" push (#3296). The digest fires once a day at 14:00 UTC, so the
 * Dec 30 run has to land everyone's push on their own Dec 31 morning, the Dec 31 run may only
 * catch up people for whom it is still Dec 31 daytime, and nobody gets it twice.
 */
describe('new year pact push', () => {
    const DEC_30 = new Date('2026-12-30T14:00:00Z');
    const DEC_31 = new Date('2026-12-31T14:00:00Z');
    const context = { brandVariation: BrandVariations.HABITS, whiteLabelOrigin: '' };

    describe('getNewYearPactYear', () => {
        it('is the coming year on Dec 30 and 31 (UTC) only', () => {
            expect(getNewYearPactYear(DEC_30)).to.equal(2027);
            expect(getNewYearPactYear(DEC_31)).to.equal(2027);
            expect(getNewYearPactYear(new Date('2026-12-29T23:59:59Z'))).to.equal(null);
            expect(getNewYearPactYear(new Date('2027-01-01T00:00:00Z'))).to.equal(null);
        });
    });

    describe('resolveNewYearPactSendAt', () => {
        it('lands on the user\'s own Dec 31 morning from the Dec 30 run, in every zone', () => {
            ['Pacific/Kiritimati', 'Asia/Tokyo', 'Europe/Paris', 'America/Mexico_City', 'Pacific/Pago_Pago'].forEach((zone) => {
                const sendAt = resolveNewYearPactSendAt({ settingsTimezone: zone }, DEC_30, 2027, 'user-1') as Date;
                const local = new Intl.DateTimeFormat('en-CA', {
                    timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23',
                }).format(sendAt);
                expect(sendAt.getTime(), zone).to.be.greaterThan(DEC_30.getTime());
                expect(local, zone).to.match(/^2026-12-31, 0[89]$/);
            });
        });

        it('honours a morning reminder time the user chose', () => {
            const sendAt = resolveNewYearPactSendAt(
                { settingsTimezone: 'America/Mexico_City', settingsPreferredReminderTime: '07:15' },
                DEC_30,
                2027,
                'user-1',
            ) as Date;
            expect(sendAt.toISOString()).to.equal('2026-12-31T13:15:00.000Z');
        });

        it('sends straight away on a late catch-up while it is still Dec 31 daytime, and not after', () => {
            // 14:00 UTC is 08:00 in Mexico City, before the jittered target, and 23:00 in Tokyo.
            const mexico = resolveNewYearPactSendAt({ settingsTimezone: 'America/Mexico_City' }, new Date('2026-12-31T18:00:00Z'), 2027, 'u');
            expect(mexico?.toISOString()).to.equal('2026-12-31T18:00:00.000Z');
            expect(resolveNewYearPactSendAt({ settingsTimezone: 'Asia/Tokyo' }, DEC_31, 2027, 'u')).to.equal(null);
        });

        it('falls back to the default zone when the user\'s is missing or invalid', () => {
            expect(resolveNewYearPactSendAt({ settingsTimezone: 'Not/AZone' }, DEC_30, 2027, 'u')).to.be.instanceOf(Date);
            expect(resolveNewYearPactSendAt({}, DEC_30, 2027, 'u')).to.be.instanceOf(Date);
        });
    });

    describe('the pass', () => {
        let queuePush: sinon.SinonStub;
        let candidates: sinon.SinonStub;
        let claim: sinon.SinonStub;

        const stub = ({
            rows = [] as any[], deviceUserIds = [] as string[], preferences = {}, claimed = true,
        } = {}) => {
            sinon.stub(Store.onboardingMessages, 'getNoHabitCandidates').resolves([]);
            sinon.stub(Store.onboardingMessages, 'getUnclaimedSeatsForInviter').resolves([]);
            sinon.stub(Store.onboardingMessages, 'getExpiringEmailSeats').resolves([]);
            sinon.stub(Store.onboardingMessages, 'getFounderOfferCandidates').resolves([]);
            sinon.stub(Store.lifetimePurchases, 'countClaimedFounderSlots').resolves(10);
            candidates = sinon.stub(Store.onboardingMessages, 'getNewYearPactCandidates').resolves(rows);
            claim = sinon.stub(Store.onboardingMessages, 'claim').resolves(claimed);
            sinon.stub(Store.userDeviceTokens, 'getTokensForUsers')
                .callsFake(async (_brand: any, ids: string[]) => ids.filter((id) => deviceUserIds.includes(id))
                    .map((userId) => ({ userId, token: 't' })) as any);
            sinon.stub(Store.users, 'getHabitReminderPreferences').resolves(preferences);
            queuePush = sinon.stub().resolves('queued');
        };

        afterEach(() => {
            sinon.restore();
            delete process.env.HABIT_NEW_YEAR_PACT_ENABLED;
        });

        it('queues one push per user, keyed by year, carrying the year', async () => {
            stub({
                rows: [{ userId: 'u-1', settingsPushMarketing: null }],
                deviceUserIds: ['u-1'],
                preferences: { 'u-1': { settingsTimezone: 'America/Mexico_City' } },
            });
            const counters = await runOnboardingNurturePass(queuePush, context, DEC_30);

            expect(claim.firstCall.args).to.deep.equal(['u-1', 'seasonal:new-year:2027', 'push']);
            const [userId, type, key, extras, sendAt] = queuePush.firstCall.args;
            expect([userId, type, key, extras]).to.deep.equal([
                'u-1', PushNotifications.Types.habitsNewYearPact, newYearPactMessageKey(2027), { year: 2027 },
            ]);
            expect(sendAt.toISOString().slice(0, 10)).to.equal('2026-12-31');
            expect(counters.newYearPact.queued).to.equal(1);
        });

        it('respects the marketing and habit push switches, and needs a device', async () => {
            stub({
                rows: [
                    { userId: 'no-marketing', settingsPushMarketing: false },
                    { userId: 'no-habits', settingsPushMarketing: true },
                    { userId: 'no-device', settingsPushMarketing: true },
                ],
                deviceUserIds: ['no-marketing', 'no-habits'],
                preferences: { 'no-habits': { settingsPushHabitReminders: false } },
            });
            const counters = await runOnboardingNurturePass(queuePush, context, DEC_30);

            expect(counters.newYearPact.noChannel).to.equal(3);
            expect(queuePush.called).to.equal(false);
            expect(claim.called).to.equal(false);
        });

        it('does not claim a user whose Dec 31 is already over', async () => {
            stub({
                rows: [{ userId: 'tokyo', settingsPushMarketing: true }],
                deviceUserIds: ['tokyo'],
                preferences: { tokyo: { settingsTimezone: 'Asia/Tokyo' } },
            });
            const counters = await runOnboardingNurturePass(queuePush, context, DEC_31);

            expect(counters.newYearPact.missedWindow).to.equal(1);
            expect(claim.called).to.equal(false);
        });

        it('is a no-op outside its window and when switched off', async () => {
            stub();
            await runOnboardingNurturePass(queuePush, context, new Date('2026-11-30T14:00:00Z'));
            expect(candidates.called).to.equal(false);

            process.env.HABIT_NEW_YEAR_PACT_ENABLED = 'false';
            await runOnboardingNurturePass(queuePush, context, DEC_30);
            expect(candidates.called).to.equal(false);
        });
    });
});
