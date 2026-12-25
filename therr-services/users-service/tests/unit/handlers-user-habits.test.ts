import { expect } from 'chai';
import sinon from 'sinon';
import {
    AccessLevels,
    BrandVariations,
    HABITS_FREE_HABIT_LIMIT,
    HABITS_FREE_HABIT_STARTS_PER_WINDOW,
    HABITS_FREE_HABIT_START_WINDOW_DAYS,
    HABITS_SOLO_UNLOCK_INVITE_COUNT,
} from 'therr-js-utilities/constants';
import Store from '../../src/store';
import {
    createUserHabit, restoreUserHabit, archiveUserHabit, continueSoloHabit, getSoloEligibility,
} from '../../src/handlers/userHabits';

/**
 * Personal ("solo") habits.
 *
 * Three rules matter and none is obvious from the code alone:
 *   1. Starting one unlocks at HABITS_SOLO_UNLOCK_INVITE_COUNT distinct people
 *      invited — invites *sent*, not accepted, so a friend who never installs
 *      the app cannot strand the inviter.
 *   2. The denial carries the progress numbers, because the requirement only
 *      works as a growth lever if the client can show how close the user is.
 *   3. Starting one consumes a free-tier slot exactly like a pact does, and the
 *      unlock is checked before the cap — being short of invites is not a
 *      paywall, and must not be answered with one.
 *   4. The first solo habit is the exception: free to start with no invite, once
 *      per user (the first-habit grace, #3010). Every test outside that block
 *      runs with the grace already spent on another habit, so it exercises the
 *      invite rule alone.
 */
const makeRes = () => {
    const res: any = {
        statusCode: undefined,
        body: undefined,
        status(code: number) {
            res.statusCode = code;
            return res;
        },
        send(payload: any) {
            res.body = payload;
            return res;
        },
    };
    return res;
};

const makeReq = (overrides: any = {}) => ({
    headers: {
        'x-userid': 'user-1',
        'x-localecode': 'en-us',
        'x-brand-variation': BrandVariations.HABITS,
        ...(overrides.headers || {}),
    },
    body: { habitGoalId: 'goal-1', ...(overrides.body || {}) },
    params: overrides.params || {},
    query: overrides.query || {},
});

describe('Solo habits', () => {
    let countInvitedStub: sinon.SinonStub;
    let findUserStub: sinon.SinonStub;
    let countActiveStub: sinon.SinonStub;
    let countStartedStub: sinon.SinonStub;
    let getOrCreateStub: sinon.SinonStub;
    let setStatusStub: sinon.SinonStub;
    let getByUserAndHabitStub: sinon.SinonStub;
    let graceRowStub: sinon.SinonStub;
    let claimGraceStub: sinon.SinonStub;

    beforeEach(() => {
        graceRowStub = sinon.stub(Store.userHabits, 'getSoloGraceRow').resolves({
            id: 'uh-old', userId: 'user-1', habitGoalId: 'goal-old', status: 'active', soloGraceStartedAt: new Date('2026-01-01T00:00:00Z'),
        } as any);
        claimGraceStub = sinon.stub(Store.userHabits, 'claimSoloGrace').resolves(true);
        countInvitedStub = sinon.stub(Store.pactMembers, 'countDistinctInvitedByCreator')
            .resolves(HABITS_SOLO_UNLOCK_INVITE_COUNT);
        findUserStub = sinon.stub(Store.users, 'findUser').resolves([{ accessLevels: [] }]);
        countActiveStub = sinon.stub(Store.userHabits, 'countActiveByUser').resolves(0);
        countStartedStub = sinon.stub(Store.userHabits, 'countStartedSinceByUser').resolves(0);
        // Default: the caller is not tracking this habit yet, so a start is a
        // genuinely new habit and the cap applies.
        getByUserAndHabitStub = sinon.stub(Store.userHabits, 'getByUserAndHabit').resolves(undefined);
        getOrCreateStub = sinon.stub(Store.userHabits, 'getOrCreate').resolves({
            id: 'uh-1', userId: 'user-1', habitGoalId: 'goal-1', status: 'active',
        } as any);
        setStatusStub = sinon.stub(Store.userHabits, 'setStatus').resolves({
            id: 'uh-1', userId: 'user-1', habitGoalId: 'goal-1', status: 'active',
        } as any);
        sinon.stub(Store.userHabits, 'getDetailByUser').resolves([
            { id: 'uh-1', habitGoalId: 'goal-1', goalName: 'Meditate' } as any,
        ]);
        sinon.stub(Store.habitGoals, 'getByIdForUser').resolves({ id: 'goal-1', name: 'Meditate' } as any);
        sinon.stub(Store.streaks, 'getOrCreate').resolves({} as any);
    });

    afterEach(() => {
        sinon.restore();
    });

    it('refuses a habit the caller may not see, and does not start tracking it', async () => {
        (Store.habitGoals.getByIdForUser as sinon.SinonStub).resolves(undefined);

        const res = makeRes();
        await createUserHabit(makeReq() as any, res, (() => {}) as any);

        expect(res.statusCode).to.equal(404);
        expect(getOrCreateStub.called).to.equal(false);
    });

    describe('the first-habit grace', () => {
        beforeEach(() => {
            countInvitedStub.resolves(0);
            graceRowStub.resolves(undefined);
        });

        it('starts a first solo habit with no invite, and spends the grace on it', async () => {
            const res = makeRes();
            await createUserHabit(makeReq() as any, res, (() => {}) as any);

            expect(res.statusCode).to.equal(201);
            expect(claimGraceStub.calledOnceWith('uh-1', 'user-1')).to.equal(true);
        });

        it('spends nothing for a user already unlocked by invites', async () => {
            countInvitedStub.resolves(HABITS_SOLO_UNLOCK_INVITE_COUNT);

            const res = makeRes();
            await createUserHabit(makeReq() as any, res, (() => {}) as any);

            expect(res.statusCode).to.equal(201);
            expect(claimGraceStub.called).to.equal(false);
        });

        it('refuses a second solo habit once the grace is spent', async () => {
            graceRowStub.resolves({ id: 'uh-old', habitGoalId: 'goal-old', soloGraceStartedAt: new Date() } as any);

            const res = makeRes();
            await createUserHabit(makeReq() as any, res, (() => {}) as any);

            expect(res.statusCode).to.equal(403);
            expect(res.body.error).to.equal('solo-locked');
            expect(getOrCreateStub.called).to.equal(false);
        });

        it('treats re-starting the grace habit itself as a no-op, not a second start', async () => {
            const graceRow = {
                id: 'uh-1', userId: 'user-1', habitGoalId: 'goal-1', status: 'active', soloGraceStartedAt: new Date(),
            };
            graceRowStub.resolves(graceRow as any);
            getByUserAndHabitStub.resolves(graceRow as any);

            const res = makeRes();
            await createUserHabit(makeReq() as any, res, (() => {}) as any);

            expect(res.statusCode).to.equal(201);
            expect(claimGraceStub.called).to.equal(false);
        });

        it('keeps the grace unspent when re-tapping a habit already tracked actively', async () => {
            // e.g. a pact habit: the start is a no-op, so the one grace must survive it.
            getByUserAndHabitStub.resolves({
                id: 'uh-1', userId: 'user-1', habitGoalId: 'goal-1', status: 'active', soloGraceStartedAt: null,
            } as any);

            const res = makeRes();
            await createUserHabit(makeReq() as any, res, (() => {}) as any);

            expect(res.statusCode).to.equal(201);
            expect(claimGraceStub.called).to.equal(false);
        });

        // Two starts racing for the one grace: both read "unused", the partial unique index lets
        // one write win. The loser must not keep a solo habit it was never granted.
        it('refuses, and archives the row it created, when the grace was spent concurrently', async () => {
            claimGraceStub.resolves(false);

            const res = makeRes();
            await createUserHabit(makeReq() as any, res, (() => {}) as any);

            expect(res.statusCode).to.equal(403);
            expect(setStatusStub.calledOnceWith('uh-1', 'user-1', 'archived')).to.equal(true);
        });

        it('fails closed when the grace cannot be read', async () => {
            graceRowStub.rejects(new Error('db down'));

            const res = makeRes();
            await createUserHabit(makeReq() as any, res, (() => {}) as any);

            expect(res.statusCode).to.equal(403);
            expect(getOrCreateStub.called).to.equal(false);
        });

        it('reports the grace on eligibility, and counts it as able to start solo', async () => {
            const res = makeRes();
            await getSoloEligibility(makeReq() as any, res, (() => {}) as any);

            expect(res.body).to.include({
                canCreateSolo: true,
                isSoloGraceAvailable: true,
                soloGrace: null,
                soloGraceDays: 7,
                soloGraceKeepInviteCount: 1,
            });
        });

        it('reports the window of a spent grace, locked once it ends with no invite', async () => {
            const startedAt = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000);
            graceRowStub.resolves({ id: 'uh-g', habitGoalId: 'goal-g', soloGraceStartedAt: startedAt } as any);

            const res = makeRes();
            await getSoloEligibility(makeReq() as any, res, (() => {}) as any);

            expect(res.body.canCreateSolo).to.equal(false);
            expect(res.body.isSoloGraceAvailable).to.equal(false);
            expect(res.body.soloGrace).to.include({
                userHabitId: 'uh-g', habitGoalId: 'goal-g', hasEnded: true, isLocked: true,
            });
        });
    });

    describe('the invite unlock', () => {
        it('blocks a user who has never invited anyone', async () => {
            countInvitedStub.resolves(0);

            const res = makeRes();
            await createUserHabit(makeReq() as any, res, (() => {}) as any);

            expect(res.statusCode).to.equal(403);
            expect(res.body.error).to.equal('solo-locked');
            expect(getOrCreateStub.called).to.equal(false);
        });

        it('blocks a user who is one invite short', async () => {
            // The boundary is the whole rule. An off-by-one here either gives
            // the feature away a friend early or moves the goalposts after the
            // user has done what the UI told them to.
            countInvitedStub.resolves(HABITS_SOLO_UNLOCK_INVITE_COUNT - 1);

            const res = makeRes();
            await createUserHabit(makeReq() as any, res, (() => {}) as any);

            expect(res.statusCode).to.equal(403);
            expect(getOrCreateStub.called).to.equal(false);
        });

        it('unlocks exactly at the threshold', async () => {
            countInvitedStub.resolves(HABITS_SOLO_UNLOCK_INVITE_COUNT);

            const res = makeRes();
            await createUserHabit(makeReq() as any, res, (() => {}) as any);

            expect(res.statusCode).to.equal(201);
            expect(getOrCreateStub.calledOnce).to.equal(true);
        });

        it('unlocks on invites SENT, without waiting for anyone to accept', async () => {
            // The dead end this avoids: gating on acceptance makes the user's
            // own progress depend on a friend who may never install the app.
            // The stub counts partner rows in any status by construction.
            countInvitedStub.resolves(HABITS_SOLO_UNLOCK_INVITE_COUNT);

            const res = makeRes();
            await createUserHabit(makeReq() as any, res, (() => {}) as any);

            expect(res.statusCode).to.equal(201);
        });

        it('returns the progress numbers on the denial', async () => {
            // The client draws "invite N more friends" from this response, so a
            // bare 403 would force a second round trip to say anything useful.
            countInvitedStub.resolves(1);

            const res = makeRes();
            await createUserHabit(makeReq() as any, res, (() => {}) as any);

            expect(res.body.invitedCount).to.equal(1);
            expect(res.body.requiredCount).to.equal(HABITS_SOLO_UNLOCK_INVITE_COUNT);
        });

        it('counts people, not invitations', async () => {
            // Guards the store method the gate reads. Counting membership rows
            // would let one friend invited to three pacts clear a bar that
            // exists to put the app in front of three people.
            countInvitedStub.resolves(0);

            const res = makeRes();
            await createUserHabit(makeReq() as any, res, (() => {}) as any);

            expect(res.statusCode).to.equal(403);
            expect(countInvitedStub.calledOnceWithExactly('user-1')).to.equal(true);
        });

        it('fails CLOSED when eligibility cannot be determined', async () => {
            // Unlike the habit cap: wrongly allowing solo habits skips the
            // onboarding the growth loop depends on and cannot be undone.
            countInvitedStub.rejects(new Error('connection terminated'));

            const res = makeRes();
            await createUserHabit(makeReq() as any, res, (() => {}) as any);

            expect(res.statusCode).to.equal(403);
            expect(getOrCreateStub.called).to.equal(false);
        });

        it('answers 403, not 402, when locked AND at the habit cap', async () => {
            // Order matters. Being short of invites is not a paywall, and
            // selling a habit slot to someone who could unlock the feature for
            // free by inviting a friend is the wrong answer to give.
            countInvitedStub.resolves(0);
            countActiveStub.resolves(HABITS_FREE_HABIT_LIMIT);

            const res = makeRes();
            await createUserHabit(makeReq() as any, res, (() => {}) as any);

            expect(res.statusCode).to.equal(403);
            expect(res.body.error).to.equal('solo-locked');
        });
    });

    /**
     * The invite requirement is a free-tier limit, like the habit cap, so the founder unlock and
     * the premium subscription lift it too. Before this, a customer who had paid was still told
     * to "choose a friend — or invite 3 more to unlock solo habits".
     */
    describe('a paid account', () => {
        beforeEach(() => {
            countInvitedStub.resolves(0);
        });

        [AccessLevels.HABITS_LIFETIME, AccessLevels.HABITS_PREMIUM].forEach((accessLevel) => {
            it(`starts a solo habit with no invites for ${accessLevel}, spending no grace`, async () => {
                findUserStub.resolves([{ accessLevels: [accessLevel] }]);

                const res = makeRes();
                await createUserHabit(makeReq() as any, res, (() => {}) as any);

                expect(res.statusCode).to.equal(201);
                expect(claimGraceStub.called).to.equal(false);
            });
        });

        it('selects accessLevels explicitly, since the JSONB column is otherwise undefined', async () => {
            findUserStub.resolves([{ accessLevels: [AccessLevels.HABITS_LIFETIME] }]);

            const res = makeRes();
            await createUserHabit(makeReq() as any, res, (() => {}) as any);

            expect(findUserStub.calledWith({ id: 'user-1' }, ['accessLevels'])).to.equal(true);
        });

        it('still blocks a free account with the same invite count', async () => {
            const res = makeRes();
            await createUserHabit(makeReq() as any, res, (() => {}) as any);

            expect(res.statusCode).to.equal(403);
            expect(res.body.error).to.equal('solo-locked');
        });

        it('continues a habit solo with no invites, spending no grace', async () => {
            findUserStub.resolves([{ accessLevels: [AccessLevels.HABITS_LIFETIME] }]);
            sinon.stub(Store.userHabits, 'getById').resolves({
                id: 'uh-1', userId: 'user-1', habitGoalId: 'goal-1', status: 'active',
            } as any);
            sinon.stub(Store.pacts, 'get').resolves([]);

            const res = makeRes();
            await continueSoloHabit(makeReq({ params: { id: 'uh-1' } }) as any, res, (() => {}) as any);

            expect(res.statusCode).to.equal(200);
            expect(claimGraceStub.called).to.equal(false);
        });

        it('fails closed when the account cannot be read', async () => {
            findUserStub.rejects(new Error('connection terminated'));

            const res = makeRes();
            await createUserHabit(makeReq() as any, res, (() => {}) as any);

            expect(res.statusCode).to.equal(403);
            expect(getOrCreateStub.called).to.equal(false);
        });

        it('reports solo as unlocked on eligibility, with no grace window, even one spent before paying', async () => {
            findUserStub.resolves([{ accessLevels: [AccessLevels.HABITS_PREMIUM] }]);
            const startedAt = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000);
            graceRowStub.resolves({ id: 'uh-g', habitGoalId: 'goal-g', soloGraceStartedAt: startedAt } as any);

            const res = makeRes();
            await getSoloEligibility(makeReq() as any, res, (() => {}) as any);

            expect(res.body).to.include({
                canCreateSolo: true,
                isSoloUnlockedByEntitlement: true,
                isSoloGraceAvailable: false,
                soloGrace: null,
            });
        });
    });

    describe('the free-tier cap', () => {
        it('denies a start when the user is at the limit', async () => {
            countActiveStub.resolves(HABITS_FREE_HABIT_LIMIT);

            const res = makeRes();
            await createUserHabit(makeReq() as any, res, (() => {}) as any);

            expect(res.statusCode).to.equal(402);
            expect(res.body.error).to.equal('habit-limit-reached');
            expect(getOrCreateStub.called).to.equal(false);
        });

        it('denies a start when the user has started too many habits this window', async () => {
            // Slots free, but the window is spent: the archive-and-recreate loop.
            countActiveStub.resolves(HABITS_FREE_HABIT_LIMIT - 1);
            countStartedStub.resolves(HABITS_FREE_HABIT_STARTS_PER_WINDOW);

            const res = makeRes();
            await createUserHabit(makeReq() as any, res, (() => {}) as any);

            expect(res.statusCode).to.equal(402);
            expect(res.body.error).to.equal('habit-start-limit-reached');
            expect(res.body.startLimit).to.equal(HABITS_FREE_HABIT_STARTS_PER_WINDOW);
            expect(res.body.startWindowDays).to.equal(HABITS_FREE_HABIT_START_WINDOW_DAYS);
            expect(getOrCreateStub.called).to.equal(false);
        });

        it('checks capacity BEFORE writing the tracking row', async () => {
            const res = makeRes();
            await createUserHabit(makeReq() as any, res, (() => {}) as any);

            // Otherwise the new habit would be counted against its own limit.
            expect(countActiveStub.calledBefore(getOrCreateStub)).to.equal(true);
        });

        it('gates a restore the same way as a start', async () => {
            sinon.stub(Store.userHabits, 'getById').resolves({
                id: 'uh-1', userId: 'user-1', status: 'archived',
            } as any);
            countActiveStub.resolves(HABITS_FREE_HABIT_LIMIT);

            const res = makeRes();
            await restoreUserHabit(makeReq({ params: { id: 'uh-1' } }) as any, res, (() => {}) as any);

            expect(res.statusCode).to.equal(402);
            expect(setStatusStub.called).to.equal(false);
        });

        it('lets a restore into a free slot through when the start window is spent', async () => {
            // A restore is not a start, so the window must not turn archiving
            // into a trap: slots free, starts used up, the habit still comes back.
            sinon.stub(Store.userHabits, 'getById').resolves({
                id: 'uh-1', userId: 'user-1', status: 'archived',
            } as any);
            countActiveStub.resolves(HABITS_FREE_HABIT_LIMIT - 1);
            countStartedStub.resolves(HABITS_FREE_HABIT_STARTS_PER_WINDOW);

            const res = makeRes();
            await restoreUserHabit(makeReq({ params: { id: 'uh-1' } }) as any, res, (() => {}) as any);

            expect(res.statusCode).to.equal(200);
            expect(setStatusStub.firstCall.args[2]).to.equal('active');
        });

        it('lets an entitled user past the limit', async () => {
            findUserStub.resolves([{ accessLevels: ['user.habits.lifetime'] }]);
            countActiveStub.resolves(HABITS_FREE_HABIT_LIMIT + 5);

            const res = makeRes();
            await createUserHabit(makeReq() as any, res, (() => {}) as any);

            expect(res.statusCode).to.equal(201);
        });

        it('does not charge a slot for a habit already tracked actively', async () => {
            // The active row already occupies its slot, so re-starting it consumes
            // nothing. Charging for it puts a paywall in front of a no-op.
            getByUserAndHabitStub.resolves({
                id: 'uh-1', userId: 'user-1', habitGoalId: 'goal-1', status: 'active',
            } as any);
            countActiveStub.resolves(HABITS_FREE_HABIT_LIMIT);

            const res = makeRes();
            await createUserHabit(makeReq() as any, res, (() => {}) as any);

            expect(res.statusCode).to.equal(201);
            expect(countActiveStub.called).to.equal(false);
        });

        it('still charges a slot when re-starting an archived habit', async () => {
            // Restoring an archived habit does take a slot back, so the cap has to
            // apply on this path even though the tracking row already exists.
            getByUserAndHabitStub.resolves({
                id: 'uh-1', userId: 'user-1', habitGoalId: 'goal-1', status: 'archived',
            } as any);
            countActiveStub.resolves(HABITS_FREE_HABIT_LIMIT);

            const res = makeRes();
            await createUserHabit(makeReq() as any, res, (() => {}) as any);

            expect(res.statusCode).to.equal(402);
            expect(res.body.error).to.equal('habit-limit-reached');
        });

        it('does not charge the start window for re-starting an archived habit', async () => {
            // Same row, same `startedAt`: from the window's point of view this is
            // a restore, so a spent window must not block it.
            getByUserAndHabitStub.resolves({
                id: 'uh-1', userId: 'user-1', habitGoalId: 'goal-1', status: 'archived',
            } as any);
            getOrCreateStub.resolves({
                id: 'uh-1', userId: 'user-1', habitGoalId: 'goal-1', status: 'archived',
            } as any);
            countActiveStub.resolves(HABITS_FREE_HABIT_LIMIT - 1);
            countStartedStub.resolves(HABITS_FREE_HABIT_STARTS_PER_WINDOW);

            const res = makeRes();
            await createUserHabit(makeReq() as any, res, (() => {}) as any);

            expect(res.statusCode).to.equal(201);
            expect(setStatusStub.firstCall.args[2]).to.equal('active');
        });

        it('still charges the start window for a habit never tracked before', async () => {
            countActiveStub.resolves(HABITS_FREE_HABIT_LIMIT - 1);
            countStartedStub.resolves(HABITS_FREE_HABIT_STARTS_PER_WINDOW);

            const res = makeRes();
            await createUserHabit(makeReq() as any, res, (() => {}) as any);

            expect(res.statusCode).to.equal(402);
            expect(res.body.error).to.equal('habit-start-limit-reached');
        });

        it('applies the cap to an inline goal, which cannot already be tracked', async () => {
            countActiveStub.resolves(HABITS_FREE_HABIT_LIMIT);

            const res = makeRes();
            await createUserHabit(
                makeReq({ body: { habitGoalId: undefined, goal: { name: 'Stretch' } } }) as any,
                res,
                (() => {}) as any,
            );

            expect(res.statusCode).to.equal(402);
            expect(getByUserAndHabitStub.called).to.equal(false);
        });
    });

    describe('eligibility', () => {
        it('reports both free-tier caps and where the user stands, before either is hit', async () => {
            countActiveStub.resolves(2);
            countStartedStub.resolves(3);

            const res = makeRes();
            await getSoloEligibility(makeReq() as any, res, (() => {}) as any);

            expect(res.statusCode).to.equal(200);
            expect(res.body).to.deep.include({
                activeHabitCount: 2,
                isAtHabitLimit: false,
                habitLimitReason: null,
                habitLimit: HABITS_FREE_HABIT_LIMIT,
                habitStartLimit: HABITS_FREE_HABIT_STARTS_PER_WINDOW,
                habitStartWindowDays: HABITS_FREE_HABIT_START_WINDOW_DAYS,
                recentHabitStartCount: 3,
            });
        });

        it('names the cap that was hit', async () => {
            countActiveStub.resolves(1);
            countStartedStub.resolves(HABITS_FREE_HABIT_STARTS_PER_WINDOW);

            const res = makeRes();
            await getSoloEligibility(makeReq() as any, res, (() => {}) as any);

            expect(res.body.isAtHabitLimit).to.equal(true);
            expect(res.body.habitLimitReason).to.equal('habit-start-limit-reached');
        });

        it('reports no caps for an entitled account, but still its count', async () => {
            findUserStub.resolves([{ accessLevels: [AccessLevels.HABITS_LIFETIME] }]);
            countActiveStub.resolves(7);

            const res = makeRes();
            await getSoloEligibility(makeReq() as any, res, (() => {}) as any);

            expect(res.body.isAtHabitLimit).to.equal(false);
            expect(res.body.habitLimit).to.equal(null);
            expect(res.body.habitStartLimit).to.equal(null);
            expect(res.body.activeHabitCount).to.equal(7);
        });

        it('answers 500 rather than a guessed status when the counts cannot be read', async () => {
            countActiveStub.rejects(new Error('connection terminated'));

            const res = makeRes();
            await getSoloEligibility(makeReq() as any, res, (() => {}) as any);

            expect(res.statusCode).to.equal(500);
        });
    });

    describe('archiving', () => {
        it('archives a habit the caller owns', async () => {
            setStatusStub.resolves({ id: 'uh-1', userId: 'user-1', status: 'archived' } as any);

            const res = makeRes();
            await archiveUserHabit(makeReq({ params: { id: 'uh-1' } }) as any, res, (() => {}) as any);

            expect(res.statusCode).to.equal(200);
            expect(setStatusStub.firstCall.args[2]).to.equal('archived');
        });

        it('404s on a habit belonging to someone else', async () => {
            setStatusStub.resolves(undefined);
            sinon.stub(Store.userHabits, 'getById').resolves({
                id: 'uh-1', userId: 'someone-else', status: 'active',
            } as any);

            const res = makeRes();
            await archiveUserHabit(makeReq({ params: { id: 'uh-1' } }) as any, res, (() => {}) as any);

            expect(res.statusCode).to.equal(404);
        });

        it('treats a repeat archive as a no-op rather than an error', async () => {
            setStatusStub.resolves(undefined);
            sinon.stub(Store.userHabits, 'getById').resolves({
                id: 'uh-1', userId: 'user-1', status: 'archived',
            } as any);

            const res = makeRes();
            await archiveUserHabit(makeReq({ params: { id: 'uh-1' } }) as any, res, (() => {}) as any);

            expect(res.statusCode).to.equal(200);
        });
    });

    /**
     * "Continue solo" is the other half of the escape hatch for a habit whose
     * invite went unanswered (archive is the first). It has to do two things the
     * other paths don't, and both are easy to get wrong:
     *   1. Re-gate on the solo-unlock threshold — an unanswered pact does not buy
     *      a way around the growth loop.
     *   2. Abandon the outstanding invite so the habit stops being "waiting on a
     *      friend", without deleting the pact rows (which would silently re-lock
     *      the user's other habits by dropping their invite count).
     */
    describe('continue solo', () => {
        let getByIdStub: sinon.SinonStub;
        let pactsGetStub: sinon.SinonStub;
        let abandonStub: sinon.SinonStub;

        beforeEach(() => {
            getByIdStub = sinon.stub(Store.userHabits, 'getById').resolves({
                id: 'uh-1', userId: 'user-1', habitGoalId: 'goal-1', status: 'active',
            } as any);
            pactsGetStub = sinon.stub(Store.pacts, 'get').resolves([
                {
                    id: 'pact-1', creatorUserId: 'user-1', habitGoalId: 'goal-1', status: 'pending',
                },
            ] as any);
            abandonStub = sinon.stub(Store.pacts, 'abandon').resolves({} as any);
        });

        it('abandons the outstanding invite and keeps the habit for an eligible user', async () => {
            const res = makeRes();
            await continueSoloHabit(makeReq({ params: { id: 'uh-1' } }) as any, res, (() => {}) as any);

            expect(res.statusCode).to.equal(200);
            expect(abandonStub.calledOnceWithExactly('pact-1', 'user-1', true)).to.equal(true);
            // The habit is already active, so no slot is charged and no status flip.
            expect(setStatusStub.called).to.equal(false);
        });

        it('does not consult the cap for an already-active habit', async () => {
            const res = makeRes();
            await continueSoloHabit(makeReq({ params: { id: 'uh-1' } }) as any, res, (() => {}) as any);

            // Re-committing an active habit to solo consumes nothing; a cap check
            // here would 402 a no-op.
            expect(countActiveStub.called).to.equal(false);
        });

        // A creator whose invite went unanswered has already sent one, which is what keeps a grace
        // habit past its window — so continuing solo on the grace never locks later.
        it('lets a creator short of the invite threshold continue solo on the first-habit grace', async () => {
            countInvitedStub.resolves(1);
            graceRowStub.resolves(undefined);

            const res = makeRes();
            await continueSoloHabit(makeReq({ params: { id: 'uh-1' } }) as any, res, (() => {}) as any);

            expect(res.statusCode).to.equal(200);
            expect(claimGraceStub.calledOnceWith('uh-1', 'user-1')).to.equal(true);
            expect(abandonStub.calledOnce).to.equal(true);
        });

        it('re-gates on the solo unlock and does not touch the pact when locked', async () => {
            countInvitedStub.resolves(HABITS_SOLO_UNLOCK_INVITE_COUNT - 1);

            const res = makeRes();
            await continueSoloHabit(makeReq({ params: { id: 'uh-1' } }) as any, res, (() => {}) as any);

            expect(res.statusCode).to.equal(403);
            expect(res.body.error).to.equal('solo-locked');
            expect(res.body.requiredCount).to.equal(HABITS_SOLO_UNLOCK_INVITE_COUNT);
            expect(abandonStub.called).to.equal(false);
        });

        it('abandons every outstanding invite on the habit, not just one', async () => {
            pactsGetStub.resolves([
                {
                    id: 'pact-1', creatorUserId: 'user-1', habitGoalId: 'goal-1', status: 'pending',
                },
                {
                    id: 'pact-2', creatorUserId: 'user-1', habitGoalId: 'goal-1', status: 'pending',
                },
            ] as any);

            const res = makeRes();
            await continueSoloHabit(makeReq({ params: { id: 'uh-1' } }) as any, res, (() => {}) as any);

            expect(abandonStub.callCount).to.equal(2);
        });

        it('un-archives into solo, gated by the cap like restore', async () => {
            getByIdStub.resolves({
                id: 'uh-1', userId: 'user-1', habitGoalId: 'goal-1', status: 'archived',
            } as any);
            countActiveStub.resolves(HABITS_FREE_HABIT_LIMIT);

            const res = makeRes();
            await continueSoloHabit(makeReq({ params: { id: 'uh-1' } }) as any, res, (() => {}) as any);

            // Reviving an archived habit takes a slot, so the cap applies here —
            // and blocks before the pact is touched.
            expect(res.statusCode).to.equal(402);
            expect(setStatusStub.called).to.equal(false);
            expect(abandonStub.called).to.equal(false);
        });

        it('flips an archived habit active before abandoning the invite when there is room', async () => {
            getByIdStub.resolves({
                id: 'uh-1', userId: 'user-1', habitGoalId: 'goal-1', status: 'archived',
            } as any);
            countActiveStub.resolves(0);

            const res = makeRes();
            await continueSoloHabit(makeReq({ params: { id: 'uh-1' } }) as any, res, (() => {}) as any);

            expect(res.statusCode).to.equal(200);
            expect(setStatusStub.firstCall.args[2]).to.equal('active');
            expect(abandonStub.calledOnce).to.equal(true);
        });

        it('un-archives into solo when the start window is spent, since it is not a start', async () => {
            getByIdStub.resolves({
                id: 'uh-1', userId: 'user-1', habitGoalId: 'goal-1', status: 'archived',
            } as any);
            countActiveStub.resolves(HABITS_FREE_HABIT_LIMIT - 1);
            countStartedStub.resolves(HABITS_FREE_HABIT_STARTS_PER_WINDOW);

            const res = makeRes();
            await continueSoloHabit(makeReq({ params: { id: 'uh-1' } }) as any, res, (() => {}) as any);

            expect(res.statusCode).to.equal(200);
            expect(setStatusStub.firstCall.args[2]).to.equal('active');
        });

        it('404s on a habit belonging to someone else', async () => {
            getByIdStub.resolves({
                id: 'uh-1', userId: 'someone-else', habitGoalId: 'goal-1', status: 'active',
            } as any);

            const res = makeRes();
            await continueSoloHabit(makeReq({ params: { id: 'uh-1' } }) as any, res, (() => {}) as any);

            expect(res.statusCode).to.equal(404);
            expect(abandonStub.called).to.equal(false);
        });
    });
});
