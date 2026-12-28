import { expect } from 'chai';
import sinon from 'sinon';
import { AccessLevels, BrandVariations, HABITS_FREE_HABIT_LIMIT } from 'therr-js-utilities/constants';
import Store from '../../src/store';
import { createCheckin } from '../../src/handlers/habitCheckins';

/**
 * `POST /habits/checkins` and the free-tier habit cap.
 *
 * A check-in on a goal with no tracking row creates one, and that row takes a
 * habit slot. The pact wizard writes the goal before the pact, so a pact refused
 * at the cap left an untracked goal that the dashboard still offered a check-in
 * on — and checking in started a habit the cap never saw. In production that is
 * how a free account reached 7 active habits against a limit of 5.
 *
 * Only the gate is under test. Past it the handler writes the check-in, which
 * these stubs do not model, so the tracking-row write is stubbed to reject with
 * a sentinel and "reached getOrCreate" is read off that.
 */

const USER_ID = 'aaaaaaaa-0000-4000-8000-00000000000a';
const GOAL_ID = 'bbbbbbbb-0000-4000-8000-00000000000b';
const PASSED_GATE = new Error('passed the capacity gate');

const buildRes = () => {
    const captured: { statusCode?: number; body?: any } = {};
    return {
        captured,
        res: {
            status: (statusCode: number) => {
                captured.statusCode = statusCode;
                return { send: (payload: any) => { captured.body = payload; return payload; } };
            },
        } as any,
    };
};

const callHandler = async (bodyOverrides: Record<string, any> = {}) => {
    const { captured, res } = buildRes();
    let error: any;
    try {
        await createCheckin({
            headers: { 'x-userid': USER_ID, 'x-localecode': 'en-us', 'x-brand-variation': BrandVariations.HABITS },
            body: { habitGoalId: GOAL_ID, status: 'completed', ...bodyOverrides },
        } as any, res, (() => undefined) as any);
    } catch (err) {
        error = err;
    }
    return { captured, error };
};

describe('createCheckin — free-tier habit cap', () => {
    let getActivePactsStub: sinon.SinonStub;
    let getByUserAndHabitStub: sinon.SinonStub;
    let countActiveStub: sinon.SinonStub;
    let getOrCreateStub: sinon.SinonStub;

    beforeEach(() => {
        sinon.stub(Store.habitGoals, 'getByIdForUser').resolves({ id: GOAL_ID, goalType: 'build_good' } as any);
        getActivePactsStub = sinon.stub(Store.pacts, 'getActiveByUserAndHabitGoal').resolves([]);
        sinon.stub(Store.pacts, 'getCoveringByUserAndHabitGoal').resolves([]);
        getByUserAndHabitStub = sinon.stub(Store.userHabits, 'getByUserAndHabit').resolves(undefined);
        sinon.stub(Store.users, 'findUser').resolves([{ accessLevels: [] }] as any);
        countActiveStub = sinon.stub(Store.userHabits, 'countActiveByUser').resolves(HABITS_FREE_HABIT_LIMIT);
        sinon.stub(Store.userHabits, 'countStartedSinceByUser').resolves(0);
        getOrCreateStub = sinon.stub(Store.userHabits, 'getOrCreate').rejects(PASSED_GATE);
    });

    afterEach(() => {
        sinon.restore();
    });

    it('answers 402 instead of starting an untracked habit at the cap', async () => {
        const { captured } = await callHandler();

        expect(captured.statusCode).to.equal(402);
        expect(captured.body.error).to.equal('habit-limit-reached');
        expect(getOrCreateStub.called, 'created a tracking row past the cap').to.equal(false);
    });

    it('lets the check-in start tracking while under the cap', async () => {
        countActiveStub.resolves(HABITS_FREE_HABIT_LIMIT - 1);

        const { captured, error } = await callHandler();

        expect(captured.statusCode).to.not.equal(402);
        expect(error).to.equal(PASSED_GATE);
    });

    it('does not gate a habit that is already tracked', async () => {
        getByUserAndHabitStub.resolves({ id: 'uh-1', status: 'active' } as any);

        const { captured, error } = await callHandler();

        expect(captured.statusCode).to.not.equal(402);
        expect(error).to.equal(PASSED_GATE);
        expect(countActiveStub.called, 'counted a habit that already holds its slot').to.equal(false);
    });

    it('does not gate a check-in on a goal backing an active pact', async () => {
        getActivePactsStub.resolves([{ id: 'pact-1', habitGoalId: GOAL_ID, status: 'active' }] as any);

        const { captured, error } = await callHandler();

        expect(captured.statusCode).to.not.equal(402);
        expect(error).to.equal(PASSED_GATE);
        expect(getByUserAndHabitStub.called).to.equal(false);
    });

    // Regression: an explicit `pactId` is only checked for participation, so
    // exempting on "any pact resolved" let a pact the user was ever in switch
    // the cap off for every untracked goal.
    describe('with an explicit pactId', () => {
        const stubRequestedPact = (pact: Record<string, any>) => {
            sinon.stub(Store.pacts, 'getById').resolves({ id: 'pact-1', creatorUserId: USER_ID, ...pact } as any);
            sinon.stub(Store.pactMembers, 'getByPactAndUser').resolves(undefined);
        };

        it('still gates when the pact has ended', async () => {
            stubRequestedPact({ habitGoalId: GOAL_ID, status: 'expired' });

            const { captured } = await callHandler({ pactId: 'pact-1' });

            expect(captured.statusCode).to.equal(402);
            expect(getOrCreateStub.called, 'created a tracking row past the cap').to.equal(false);
        });

        it('still gates when the pact backs a different goal', async () => {
            stubRequestedPact({ habitGoalId: 'cccccccc-0000-4000-8000-00000000000c', status: 'active' });

            const { captured } = await callHandler({ pactId: 'pact-1' });

            expect(captured.statusCode).to.equal(402);
            expect(getOrCreateStub.called, 'created a tracking row past the cap').to.equal(false);
        });

        // The app sends the pact of the push that was tapped, and a reminder can outlive the pact.
        [
            { name: 'the user has left', pact: { status: 'active' }, member: 'left' },
            { name: 'was ended', pact: { status: 'abandoned' }, member: 'active' },
            { name: 'is past its end date', pact: { status: 'active', endDate: '2020-01-01' }, member: 'active' },
        ].forEach(({ name, pact, member }) => {
            it(`counts a check-in that names a pact that ${name} for the pacts running now`, async () => {
                sinon.stub(Store.pacts, 'getById').resolves({
                    id: 'pact-1', creatorUserId: 'someone-else', partnerUserId: USER_ID, habitGoalId: GOAL_ID, ...pact,
                } as any);
                sinon.stub(Store.pactMembers, 'getByPactAndUser').resolves({ userId: USER_ID, status: member } as any);
                getActivePactsStub.resolves([{ id: 'pact-2', habitGoalId: GOAL_ID, status: 'active' }] as any);
                getOrCreateStub.resolves({ id: 'uh-1' } as any);
                sinon.stub(Store.users, 'getUserById').resolves([{ id: USER_ID, settingsTimezone: 'America/Chicago' }] as any);
                const createOrUpdate = sinon.stub(Store.habitCheckins, 'createOrUpdate').rejects(new Error('stop here'));

                await callHandler({ pactId: 'pact-1' });

                expect(createOrUpdate.calledOnce, 'refused the check-in').to.equal(true);
                expect(createOrUpdate.firstCall.args[0].pactId).to.equal('pact-2');
            });
        });

        it('does not gate when the pact is active and backs this goal', async () => {
            stubRequestedPact({ habitGoalId: GOAL_ID, status: 'active' });

            const { captured, error } = await callHandler({ pactId: 'pact-1' });

            expect(captured.statusCode).to.not.equal(402);
            expect(error).to.equal(PASSED_GATE);
        });
    });
});

/**
 * The first-habit solo grace at check-in (#3010). The grace habit is free to track alone for
 * SOLO_GRACE_DAYS; after that a check-in on it needs one invite sent. Only a row the grace was
 * spent on is ever refused, so a habit that is solo for any other reason (a partner left, an
 * invites-unlocked solo habit) never is.
 */
describe('createCheckin — first-habit solo grace', () => {
    const DAY_MS = 24 * 60 * 60 * 1000;
    let getByUserAndHabitStub: sinon.SinonStub;
    let countInvitedStub: sinon.SinonStub;
    let getActivePactsStub: sinon.SinonStub;
    let findUserStub: sinon.SinonStub;
    let getStreakStub: sinon.SinonStub;

    const graceRow = (daysAgo: number) => ({
        id: 'uh-1', userId: USER_ID, habitGoalId: GOAL_ID, status: 'active', soloGraceStartedAt: new Date(Date.now() - daysAgo * DAY_MS),
    });

    beforeEach(() => {
        sinon.stub(Store.habitGoals, 'getByIdForUser').resolves({ id: GOAL_ID, goalType: 'build_good' } as any);
        getActivePactsStub = sinon.stub(Store.pacts, 'getActiveByUserAndHabitGoal').resolves([]);
        sinon.stub(Store.pacts, 'getCoveringByUserAndHabitGoal').resolves([]);
        getByUserAndHabitStub = sinon.stub(Store.userHabits, 'getByUserAndHabit').resolves(graceRow(8) as any);
        countInvitedStub = sinon.stub(Store.pactMembers, 'countDistinctInvitedByCreator').resolves(0);
        findUserStub = sinon.stub(Store.users, 'findUser').resolves([{ accessLevels: [] }] as any);
        // No streak by default: the hard refusal now applies only when there is nothing to keep.
        getStreakStub = sinon.stub(Store.streaks, 'getByUserAndHabit').resolves(undefined);
        sinon.stub(Store.userHabits, 'getOrCreate').rejects(PASSED_GATE);
    });

    afterEach(() => {
        sinon.restore();
    });

    it('refuses a check-in on the grace habit once the window has passed with no invite and no streak', async () => {
        const { captured } = await callHandler();

        expect(captured.statusCode).to.equal(403);
        expect(captured.body.error).to.equal('solo-grace-ended');
        expect(captured.body).to.include({ habitGoalId: GOAL_ID, invitedCount: 0, requiredCount: 1 });
    });

    it('refuses it when the streak is already broken (currentStreak 0)', async () => {
        getStreakStub.resolves({ id: 's-1', currentStreak: 0 } as any);

        const { captured } = await callHandler();

        expect(captured.statusCode).to.equal(403);
    });

    // #3267: the soft lock. A user who built a week-long streak used to be refused on their first
    // tap of week 2, with no warning. The check-in now lands and the 201 says the grace has ended,
    // so the client asks for the invite after the win.
    it('accepts a check-in on a live streak past the window and reports the lock on the 201', async () => {
        getStreakStub.resolves({ id: 's-1', currentStreak: 7 } as any);
        (Store.userHabits.getOrCreate as sinon.SinonStub).resolves({ id: 'uh-1' } as any);
        sinon.stub(Store.users, 'getUserById').resolves([{ id: USER_ID, settingsTimezone: 'UTC' }] as any);
        sinon.stub(Store.habitCheckins, 'createOrUpdate').resolves({
            id: 'checkin-1', userId: USER_ID, habitGoalId: GOAL_ID, status: 'skipped',
        } as any);

        const { captured, error } = await callHandler({ status: 'skipped' });

        expect(error).to.equal(undefined);
        expect(captured.statusCode).to.equal(201);
        expect(captured.body.soloGrace).to.include({ userHabitId: 'uh-1', hasEnded: true, isLocked: true });
    });

    it('lets a shared invite link keep the habit going (#3267)', async () => {
        getByUserAndHabitStub.resolves({ ...graceRow(8), soloGraceInviteSharedAt: new Date() } as any);

        const { error } = await callHandler();

        expect(error).to.equal(PASSED_GATE);
        expect(getStreakStub.called, 'read the streak for a habit that is not locked').to.equal(false);
    });

    it('lets it through inside the window, without reading the invite count', async () => {
        getByUserAndHabitStub.resolves(graceRow(6) as any);

        const { error } = await callHandler();

        expect(error).to.equal(PASSED_GATE);
        expect(countInvitedStub.called).to.equal(false);
    });

    it('keeps the habit going once one invite has been sent', async () => {
        countInvitedStub.resolves(1);

        const { error } = await callHandler();

        expect(error).to.equal(PASSED_GATE);
    });

    it('never refuses a solo habit the grace was not spent on', async () => {
        getByUserAndHabitStub.resolves({ ...graceRow(30), soloGraceStartedAt: null } as any);

        const { error } = await callHandler();

        expect(error).to.equal(PASSED_GATE);
        expect(countInvitedStub.called).to.equal(false);
    });

    // A user who spent the grace, then bought the founder unlock or premium with no invite sent,
    // must not be locked out of the habit they paid to keep tracking alone.
    it('is lifted by a paid entitlement', async () => {
        findUserStub.resolves([{ accessLevels: [AccessLevels.HABITS_LIFETIME] }] as any);

        const { error } = await callHandler();

        expect(error).to.equal(PASSED_GATE);
        expect(findUserStub.calledWith({ id: USER_ID }, ['accessLevels'])).to.equal(true);
    });

    it('does not read the entitlement for a check-in that would not lock', async () => {
        getByUserAndHabitStub.resolves(graceRow(6) as any);

        await callHandler();

        expect(findUserStub.called).to.equal(false);
    });

    it('is lifted by an active pact on the goal', async () => {
        getActivePactsStub.resolves([{ id: 'pact-1', habitGoalId: GOAL_ID, status: 'active' }] as any);

        const { error } = await callHandler();

        expect(error).to.equal(PASSED_GATE);
    });
});
