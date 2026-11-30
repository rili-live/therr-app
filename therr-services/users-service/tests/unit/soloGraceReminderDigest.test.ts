import { expect } from 'chai';
import sinon from 'sinon';
import { AccessLevels, BrandVariations, PushNotifications } from 'therr-js-utilities/constants';
import Store from '../../src/store';
import * as soloGraceEmailModule from '../../src/api/email/for-social/sendSoloGraceEndingEmail';
import { runSoloGraceReminderPass } from '../../src/handlers/helpers/soloGraceReminderDigest';
import { SOLO_GRACE_DAYS } from '../../src/handlers/helpers/soloHabitAccess';
import { UNCAPPABLE_TYPES } from '../../src/utilities/notificationQueueWorker';

/**
 * The day-6 solo-grace reminder (#3267). Before it, a user learned that their first solo habit
 * needed an invite from a 403 on day 8. One message per grace row ever; push first, email as the
 * fallback; nothing for users the grace will not lock.
 */
describe('solo grace reminder — the digest pass', () => {
    const NOW = new Date('2026-11-29T14:00:00Z');
    const DAY_MS = 24 * 60 * 60 * 1000;
    const context = { brandVariation: BrandVariations.HABITS, whiteLabelOrigin: '' };

    let queuePush: sinon.SinonStub;
    let claim: sinon.SinonStub;
    let invited: sinon.SinonStub;
    let email: sinon.SinonStub;

    const candidate = (overrides: any = {}) => ({
        userId: 'u-1',
        userHabitId: 'uh-1',
        habitGoalId: 'g-1',
        habitGoalName: 'Read',
        // Ends in 20h: inside the lead window.
        soloGraceStartedAt: new Date(NOW.getTime() - SOLO_GRACE_DAYS * DAY_MS + 20 * 60 * 60 * 1000),
        email: 'u1@example.com',
        firstName: 'Ana',
        userName: 'ana',
        isUnclaimed: false,
        settingsEmailReminders: true,
        settingsLocale: 'en-us',
        accessLevels: [],
        ...overrides,
    });

    const stub = ({
        rows = [candidate()] as any[], deviceUserIds = ['u-1'], invitedCount = 0, claimed = true,
    } = {}) => {
        sinon.stub(Store.onboardingMessages, 'getSoloGraceEndingCandidates').resolves(rows as any);
        claim = sinon.stub(Store.onboardingMessages, 'claim').resolves(claimed);
        invited = sinon.stub(Store.pactMembers, 'countDistinctInvitedByCreator').resolves(invitedCount);
        sinon.stub(Store.userDeviceTokens, 'getTokensForUsers')
            .resolves(deviceUserIds.map((userId) => ({ userId, token: 't' })) as any);
        sinon.stub(Store.users, 'getHabitReminderPreferences').resolves({});
        email = sinon.stub(soloGraceEmailModule, 'default').resolves({} as any);
        queuePush = sinon.stub().resolves('queued');
    };

    afterEach(() => {
        sinon.restore();
        delete process.env.HABIT_SOLO_GRACE_REMINDERS_ENABLED;
    });

    it('queues one push keyed on the grace row, never later than the grace end', async () => {
        stub();

        const counters = await runSoloGraceReminderPass(queuePush, context, NOW);

        expect(counters.queued).to.equal(1);
        const [toUserId, type, dedupeKey, extras, scheduledFor] = queuePush.firstCall.args;
        expect(toUserId).to.equal('u-1');
        expect(type).to.equal(PushNotifications.Types.habitsSoloGraceEnding);
        expect(dedupeKey).to.equal('solo-grace:uh-1:d6');
        expect(extras).to.include({ habitName: 'Read', userHabitId: 'uh-1' });
        const endsAt = candidate().soloGraceStartedAt.getTime() + SOLO_GRACE_DAYS * DAY_MS;
        expect(scheduledFor === undefined || scheduledFor.getTime() < endsAt).to.equal(true);
        expect(claim.calledWith('u-1', 'solo-grace:uh-1:d6', 'push')).to.equal(true);
    });

    it('emails a user with no device on Habits', async () => {
        stub({ deviceUserIds: [] });

        const counters = await runSoloGraceReminderPass(queuePush, context, NOW);

        expect(counters.emailed).to.equal(1);
        expect(queuePush.called).to.equal(false);
        expect(claim.calledWith('u-1', 'solo-grace:uh-1:d6', 'email')).to.equal(true);
    });

    it('skips a user who has already invited someone', async () => {
        stub({ invitedCount: 1 });

        const counters = await runSoloGraceReminderPass(queuePush, context, NOW);

        expect(counters.skippedNotNeeded).to.equal(1);
        expect(claim.called).to.equal(false);
        expect(invited.calledWith('u-1')).to.equal(true);
    });

    it('skips a paying user', async () => {
        stub({ rows: [candidate({ accessLevels: [AccessLevels.HABITS_LIFETIME] })] });

        const counters = await runSoloGraceReminderPass(queuePush, context, NOW);

        expect(counters.skippedNotNeeded).to.equal(1);
    });

    it('sends nothing for a row already claimed', async () => {
        stub({ claimed: false });

        const counters = await runSoloGraceReminderPass(queuePush, context, NOW);

        expect(counters.deduped).to.equal(1);
        expect(queuePush.called || email.called).to.equal(false);
    });

    it('does nothing when switched off', async () => {
        stub();
        process.env.HABIT_SOLO_GRACE_REMINDERS_ENABLED = 'false';

        const counters = await runSoloGraceReminderPass(queuePush, context, NOW);

        expect(counters.evaluated).to.equal(0);
    });

    it('is uncappable, because the key is once per row ever', () => {
        expect(UNCAPPABLE_TYPES.has(PushNotifications.Types.habitsSoloGraceEnding)).to.equal(true);
    });
});
