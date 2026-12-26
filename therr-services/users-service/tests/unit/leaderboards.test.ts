/**
 * Leaderboard XP system tests.
 *
 * Covers (1) the pure weekly-period math, (2) the fire-and-forget award helper, and
 * (3) the XP valuation wired into createOrUpdateAchievement — XP must derive from the
 * progress the achievements store actually APPLIED (not the raw progressCount passed in),
 * so repeat calls against an already-complete tier award nothing.
 */
import { expect } from 'chai';
import sinon from 'sinon';
import { AccessLevels, BrandVariations } from 'therr-js-utilities/constants';
import Store from '../../src/store';
import { createOrUpdateAchievement } from '../../src/handlers/helpers/achievements';
import { headersForOtherUser } from '../../src/handlers/helpers/awardHabitAchievements';
import { awardLeaderboardPoints } from '../../src/handlers/helpers/leaderboards';
import {
    detectAndCelebrateRankMilestones,
    notifyUsersDisplacedFromPodium,
} from '../../src/handlers/helpers/leaderboardRankMilestones';
import * as sendModule from '../../src/utilities/sendEmailAndOrPushNotification';
import CheckinXpAwardsStore from '../../src/store/CheckinXpAwardsStore';
import {
    LeaderboardXpValues,
    PROOF_NOTE_MIN_LENGTH,
    checkinProofXp,
    getCrossedRankMilestones,
    getLeaderboardPeriodStart,
    getRankLostDedupeKey,
    getLeaderboardPeriodEnd,
    weeklyQuotaBonus,
    withCompetitionRanks,
} from '../../src/utilities/leaderboardHelpers';

const therrHeaders = {
    'x-userid': 'user-1',
    'x-brand-variation': BrandVariations.THERR,
    'x-platform': 'mobile',
    'x-localecode': 'en-us',
};

describe('leaderboardHelpers — weekly period math', () => {
    it('anchors any day of the week to that week\'s Monday (UTC)', () => {
        // 2026-07-13 is a Monday
        expect(getLeaderboardPeriodStart(new Date('2026-07-13T00:00:00Z'))).to.equal('2026-07-13');
        expect(getLeaderboardPeriodStart(new Date('2026-07-15T12:30:00Z'))).to.equal('2026-07-13');
        expect(getLeaderboardPeriodStart(new Date('2026-07-18T23:59:59Z'))).to.equal('2026-07-13');
        // Sunday belongs to the week started the previous Monday
        expect(getLeaderboardPeriodStart(new Date('2026-07-19T23:59:59Z'))).to.equal('2026-07-13');
        // Next Monday rolls over
        expect(getLeaderboardPeriodStart(new Date('2026-07-20T00:00:00Z'))).to.equal('2026-07-20');
    });

    it('handles month boundaries', () => {
        // 2026-07-01 is a Wednesday; its week began Monday 2026-06-29
        expect(getLeaderboardPeriodStart(new Date('2026-07-01T08:00:00Z'))).to.equal('2026-06-29');
    });

    it('returns the following Monday as the exclusive period end', () => {
        expect(getLeaderboardPeriodEnd('2026-07-13')).to.equal('2026-07-20');
        expect(getLeaderboardPeriodEnd('2026-06-29')).to.equal('2026-07-06');
    });
});

describe('withCompetitionRanks', () => {
    // Regression: entry ranks came from the array index (1, 2, 3…) while the sticky
    // current-user row came from getRankForScore ("1 + users strictly ahead"). Two tied
    // leaders were listed as ranks 1 and 2, yet BOTH were told they were #1 in their own
    // row. Competition ranking makes the two agree.
    it('gives tied scores the same rank and skips the next one', () => {
        const ranked = withCompetitionRanks([
            { userId: 'a', points: 100 },
            { userId: 'b', points: 100 },
            { userId: 'c', points: 90 },
            { userId: 'd', points: 80 },
        ]);

        expect(ranked.map((entry) => entry.rank)).to.deep.equal([1, 1, 3, 4]);
    });

    it('agrees with getRankForScore semantics (1 + count strictly ahead)', () => {
        const entries = [
            { userId: 'a', points: 50 },
            { userId: 'b', points: 50 },
            { userId: 'c', points: 50 },
            { userId: 'd', points: 10 },
        ];

        withCompetitionRanks(entries).forEach((entry) => {
            const strictlyAhead = entries.filter((other) => other.points > entry.points).length;
            expect(entry.rank).to.equal(1 + strictlyAhead);
        });
    });

    it('numbers a tie-free board sequentially and handles an empty board', () => {
        expect(withCompetitionRanks([
            { userId: 'a', points: 30 },
            { userId: 'b', points: 20 },
        ]).map((entry) => entry.rank)).to.deep.equal([1, 2]);
        expect(withCompetitionRanks([])).to.deep.equal([]);
    });

    it('preserves the original entry fields', () => {
        expect(withCompetitionRanks([{ userId: 'a', points: 5, userName: 'tester' }])[0]).to.include({
            userId: 'a',
            points: 5,
            userName: 'tester',
            rank: 1,
        });
    });
});

describe('awardLeaderboardPoints', () => {
    afterEach(() => {
        sinon.restore();
    });

    it('increments the current weekly period for the requesting user and brand', async () => {
        const incrementStub = sinon.stub(Store.userLeaderboardScores, 'incrementPoints').resolves([]);

        await awardLeaderboardPoints(therrHeaders as any, 25, 'test');

        expect(incrementStub.calledOnce).to.equal(true);
        const [brand, userId, periodStart, points] = incrementStub.firstCall.args;
        expect(brand).to.equal(BrandVariations.THERR);
        expect(userId).to.equal('user-1');
        expect(periodStart).to.equal(getLeaderboardPeriodStart());
        expect(points).to.equal(25);
    });

    it('no-ops without a user id or with a non-positive amount', async () => {
        const incrementStub = sinon.stub(Store.userLeaderboardScores, 'incrementPoints');

        await awardLeaderboardPoints({ ...therrHeaders, 'x-userid': undefined } as any, 25, 'test');
        await awardLeaderboardPoints(therrHeaders as any, 0, 'test');
        await awardLeaderboardPoints(therrHeaders as any, -5, 'test');

        expect(incrementStub.called).to.equal(false);
    });

    it('swallows store failures (never throws into the earning action)', async () => {
        sinon.stub(Store.userLeaderboardScores, 'incrementPoints').rejects(new Error('db-down'));

        const result = await awardLeaderboardPoints(therrHeaders as any, 25, 'test');
        expect(result).to.equal(null);
    });
});

describe('createOrUpdateAchievement — leaderboard XP valuation', () => {
    afterEach(() => {
        sinon.restore();
    });

    it('awards XP for the progress applied to newly created rows', async () => {
        sinon.stub(Store.userAchievements, 'get').resolves([]);
        sinon.stub(Store.userAchievements, 'updateAndCreateConsecutive').resolves({
            created: [{ achievementId: 'socialite_1_1', progressCount: 2 }],
            updated: [],
            action: 'created-first-of-tier',
        } as any);
        const incrementStub = sinon.stub(Store.userLeaderboardScores, 'incrementPoints').resolves([]);

        await createOrUpdateAchievement(therrHeaders as any, {
            achievementClass: 'socialite',
            achievementTier: '1_1',
            progressCount: 2,
        });

        expect(incrementStub.calledOnce).to.equal(true);
        expect(incrementStub.firstCall.args[3]).to.equal(2 * LeaderboardXpValues.activityUnit);
    });

    it('adds the achievement\'s own xp as a completion bonus', async () => {
        sinon.stub(Store.userAchievements, 'get').resolves([]);
        sinon.stub(Store.userAchievements, 'updateAndCreateConsecutive').resolves({
            // socialite_1_1 config: countToComplete 3, xp 10
            created: [{ achievementId: 'socialite_1_1', progressCount: 3, completedAt: new Date() }],
            updated: [],
            action: 'created-first-of-tier',
        } as any);
        const incrementStub = sinon.stub(Store.userLeaderboardScores, 'incrementPoints').resolves([]);

        // No authorization header: the ACHIEVEMENT_COMPLETED notification path is skipped,
        // keeping this a pure XP test.
        await createOrUpdateAchievement(therrHeaders as any, {
            achievementClass: 'socialite',
            achievementTier: '1_1',
            progressCount: 3,
        });

        expect(incrementStub.calledOnce).to.equal(true);
        expect(incrementStub.firstCall.args[3]).to.equal((3 * LeaderboardXpValues.activityUnit) + 10);
    });

    it('only values the delta added to an in-progress row, not its whole progress', async () => {
        sinon.stub(Store.userAchievements, 'get').resolves([{
            id: 'ach-row-1',
            achievementId: 'socialite_1_1',
            progressCount: 2,
            completedAt: null,
        }]);
        sinon.stub(Store.userAchievements, 'updateAndCreateConsecutive').resolves({
            created: [],
            updated: [{ achievementId: 'socialite_1_1', progressCount: 3, completedAt: null }],
            action: 'updated-in-progress-tier',
        } as any);
        const incrementStub = sinon.stub(Store.userLeaderboardScores, 'incrementPoints').resolves([]);

        await createOrUpdateAchievement(therrHeaders as any, {
            achievementClass: 'socialite',
            achievementTier: '1_1',
            progressCount: 1,
        });

        expect(incrementStub.calledOnce).to.equal(true);
        expect(incrementStub.firstCall.args[3]).to.equal(1 * LeaderboardXpValues.activityUnit);
    });

    it('awards nothing when the tier is already complete (idempotent repeat calls)', async () => {
        sinon.stub(Store.userAchievements, 'get').resolves([]);
        sinon.stub(Store.userAchievements, 'updateAndCreateConsecutive').resolves({
            created: [],
            updated: [],
            action: 'achievement-tier-already-complete',
        } as any);
        const incrementStub = sinon.stub(Store.userLeaderboardScores, 'incrementPoints').resolves([]);

        await createOrUpdateAchievement(therrHeaders as any, {
            achievementClass: 'socialite',
            achievementTier: '1_1',
            progressCount: 5,
        });

        expect(incrementStub.called).to.equal(false);
    });

    it('awards nothing for a brand-disabled class (explorer stays Therr-only)', async () => {
        const incrementStub = sinon.stub(Store.userLeaderboardScores, 'incrementPoints').resolves([]);

        await createOrUpdateAchievement({
            ...therrHeaders,
            'x-brand-variation': BrandVariations.HABITS,
        } as any, {
            achievementClass: 'explorer',
            achievementTier: '1_1',
            progressCount: 1,
        });

        expect(incrementStub.called).to.equal(false);
    });
});

describe('getCrossedRankMilestones', () => {
    it('detects entering the top 10 / top 3 / #1 from outside', () => {
        expect(getCrossedRankMilestones(15, 8)).to.deep.equal([10]);
        expect(getCrossedRankMilestones(8, 2)).to.deep.equal([3]);
        expect(getCrossedRankMilestones(2, 1)).to.deep.equal([1]);
        expect(getCrossedRankMilestones(50, 1)).to.deep.equal([1, 3, 10]);
    });

    it('does not re-trigger while already inside a threshold', () => {
        expect(getCrossedRankMilestones(8, 5)).to.deep.equal([]);
        expect(getCrossedRankMilestones(1, 1)).to.deep.equal([]);
        expect(getCrossedRankMilestones(10, 10)).to.deep.equal([]);
    });

    it('never triggers on a rank drop', () => {
        expect(getCrossedRankMilestones(5, 12)).to.deep.equal([]);
    });
});

describe('detectAndCelebrateRankMilestones', () => {
    const eligibleUser = {
        id: 'user-1',
        userName: 'tester',
        settingsIsLeaderboardEnabled: true,
        settingsIsAccountSoftDeleted: false,
    };

    afterEach(() => {
        sinon.restore();
    });

    it('awards weeklyChampion progress and attempts a push when the user climbs into the top 10', async () => {
        sinon.stub(Store.userLeaderboardScores, 'getRankForScore')
            .onFirstCall().resolves(15) // prev rank
            .onSecondCall()
            .resolves(8); // new rank
        sinon.stub(Store.users, 'getUserById').resolves([eligibleUser]);
        // findUser resolving empty makes sendEmailAndOrPushNotification exit before any HTTP call
        const findUserStub = sinon.stub(Store.users, 'findUser').resolves([] as any);
        const getStub = sinon.stub(Store.userAchievements, 'get').resolves([]);
        sinon.stub(Store.userAchievements, 'updateAndCreateConsecutive').resolves({
            created: [],
            updated: [],
            action: 'incomplete',
        } as any);
        sinon.stub(Store.userLeaderboardScores, 'incrementPoints').resolves([]);

        await detectAndCelebrateRankMilestones(therrHeaders as any, { prevPoints: 10, newPoints: 60 });

        expect(findUserStub.calledOnce, 'push path should be attempted').to.equal(true);
        expect(getStub.calledOnce, 'weeklyChampion award should run').to.equal(true);
        expect(getStub.firstCall.args[1]).to.include({
            achievementClass: 'weeklyChampion',
            achievementTier: '1_1',
        });
    });

    it('awards one weeklyChampion tier per threshold crossed in a single hop', async () => {
        sinon.stub(Store.userLeaderboardScores, 'getRankForScore')
            .onFirstCall().resolves(20)
            .onSecondCall()
            .resolves(1);
        sinon.stub(Store.users, 'getUserById').resolves([eligibleUser]);
        sinon.stub(Store.users, 'findUser').resolves([] as any);
        const getStub = sinon.stub(Store.userAchievements, 'get').resolves([]);
        sinon.stub(Store.userAchievements, 'updateAndCreateConsecutive').resolves({
            created: [],
            updated: [],
            action: 'incomplete',
        } as any);
        sinon.stub(Store.userLeaderboardScores, 'incrementPoints').resolves([]);

        await detectAndCelebrateRankMilestones(therrHeaders as any, { prevPoints: 0, newPoints: 500 });

        const awardedTiers = getStub.getCalls().map((call) => call.args[1].achievementTier).sort();
        expect(awardedTiers).to.deep.equal(['1_1', '1_2', '1_3']);
    });

    it('does nothing when no threshold is crossed', async () => {
        sinon.stub(Store.userLeaderboardScores, 'getRankForScore').resolves(25);
        const getUserByIdStub = sinon.stub(Store.users, 'getUserById');
        const findUserStub = sinon.stub(Store.users, 'findUser');

        await detectAndCelebrateRankMilestones(therrHeaders as any, { prevPoints: 10, newPoints: 15 });

        expect(getUserByIdStub.called).to.equal(false);
        expect(findUserStub.called).to.equal(false);
    });

    it('respects the leaderboard opt-out (no push, no achievement)', async () => {
        sinon.stub(Store.userLeaderboardScores, 'getRankForScore')
            .onFirstCall().resolves(15)
            .onSecondCall()
            .resolves(8);
        sinon.stub(Store.users, 'getUserById').resolves([{
            ...eligibleUser,
            settingsIsLeaderboardEnabled: false,
        }]);
        const findUserStub = sinon.stub(Store.users, 'findUser');
        const getStub = sinon.stub(Store.userAchievements, 'get');

        await detectAndCelebrateRankMilestones(therrHeaders as any, { prevPoints: 10, newPoints: 60 });

        expect(findUserStub.called).to.equal(false);
        expect(getStub.called).to.equal(false);
    });

    it('swallows rank-query failures without throwing', async () => {
        sinon.stub(Store.userLeaderboardScores, 'getRankForScore').rejects(new Error('db-down'));

        const result = await detectAndCelebrateRankMilestones(therrHeaders as any, { prevPoints: 0, newPoints: 100 });
        expect(result).to.equal(null);
    });

    // Regression: the XP award is written BEFORE this detector runs, so a rank query for the
    // user's PREVIOUS score counted the user's own (already-incremented) row as being ahead
    // of it — inflating prevRank by exactly one. A user sitting at rank 1 saw prevRank=2 /
    // newRank=1 on every award and re-crossed the "#1" threshold each time, spamming a push
    // and re-awarding weeklyChampion progress. Both rank queries must exclude the user.
    it('excludes the requesting user from both rank queries so a steady rank never re-triggers', async () => {
        const rankStub = sinon.stub(Store.userLeaderboardScores, 'getRankForScore').resolves(1);
        sinon.stub(Store.users, 'getUserById').resolves([eligibleUser]);
        const findUserStub = sinon.stub(Store.users, 'findUser');

        await detectAndCelebrateRankMilestones(therrHeaders as any, { prevPoints: 100, newPoints: 105 });

        expect(rankStub.callCount).to.equal(2);
        rankStub.getCalls().forEach((call) => {
            expect(call.args[2]).to.include({ excludeUserId: 'user-1' });
        });
        // Rank was 1 before and after — nothing was crossed, so no celebration fires.
        expect(findUserStub.called, 'a user already at #1 must not be re-notified').to.equal(false);
    });
});

describe('UserLeaderboardScoresStore.getRankForScore — excludeUserId', () => {
    const buildStore = () => {
        const query = sinon.stub().resolves({ rows: [{ count: '0' }] });
        // eslint-disable-next-line @typescript-eslint/no-var-requires, global-require
        const StoreClass = require('../../src/store/UserLeaderboardScoresStore').default;
        return { query, store: new StoreClass({ read: { query }, write: { query } }) };
    };

    it('filters out the excluded user in the weekly (periodStart) query', async () => {
        const { query, store } = buildStore();

        await store.getRankForScore(BrandVariations.THERR, 100, {
            periodStart: '2026-07-13',
            excludeUserId: 'user-1',
        });

        expect(query.firstCall.args[0]).to.contain('not "main"."userLeaderboardScores"."userId" = \'user-1\'');
    });

    it('filters out the excluded user in the all-time query', async () => {
        const { query, store } = buildStore();

        await store.getRankForScore(BrandVariations.THERR, 100, { excludeUserId: 'user-1' });

        expect(query.firstCall.args[0]).to.contain('not "main"."userLeaderboardScores"."userId" = \'user-1\'');
    });

    it('omits the exclusion when no excludeUserId is given (public board ranking)', async () => {
        const { query, store } = buildStore();

        await store.getRankForScore(BrandVariations.THERR, 100, { periodStart: '2026-07-13' });

        expect(query.firstCall.args[0]).to.not.contain('not "main"."userLeaderboardScores"."userId" =');
    });
});

describe('leaderboardRankLost — knocked off the podium', () => {
    const eligibleUser = {
        id: 'user-1',
        userName: 'tester',
        settingsIsLeaderboardEnabled: true,
        settingsIsAccountSoftDeleted: false,
    };

    afterEach(() => {
        sinon.restore();
    });

    const stubCelebrationSideEffects = () => {
        sinon.stub(Store.users, 'getUserById').resolves([eligibleUser]);
        sinon.stub(Store.users, 'findUser').resolves([] as any);
        sinon.stub(Store.userAchievements, 'get').resolves([]);
        sinon.stub(Store.userAchievements, 'updateAndCreateConsecutive').resolves({
            created: [],
            updated: [],
            action: 'incomplete',
        } as any);
        sinon.stub(Store.userLeaderboardScores, 'incrementPoints').resolves([]);
    };

    it('looks for a displaced #3 when the climber crosses into the top 3', async () => {
        sinon.stub(Store.userLeaderboardScores, 'getRankForScore')
            .onFirstCall().resolves(5)
            .onSecondCall()
            .resolves(3);
        stubCelebrationSideEffects();
        const displacedStub = sinon.stub(Store.userLeaderboardScores, 'getUsersDisplacedFromRank').resolves([]);

        await detectAndCelebrateRankMilestones(therrHeaders as any, { prevPoints: 40, newPoints: 70 });

        expect(displacedStub.calledOnce).to.equal(true);
        expect(displacedStub.firstCall.args[1]).to.include({
            rank: 3,
            climberUserId: 'user-1',
            prevPoints: 40,
            newPoints: 70,
        });
    });

    describe('when someone else\'s action earned the climber the XP', () => {
        const climb = async (callerAccessLevels: string[]) => {
            sinon.stub(Store.userLeaderboardScores, 'getRankForScore')
                .onFirstCall().resolves(5)
                .onSecondCall()
                .resolves(3);
            stubCelebrationSideEffects();
            (Store.users.getUserById as sinon.SinonStub).resolves([{ ...eligibleUser, accessLevels: [], settingsLocale: 'es' }]);
            const displaced = sinon.stub(Store.userLeaderboardScores, 'getUsersDisplacedFromRank').resolves([]);
            const send = sinon.stub(sendModule, 'default').resolves({} as any);

            await detectAndCelebrateRankMilestones(headersForOtherUser({
                ...therrHeaders,
                'x-userid': 'caller',
                'x-username': 'caller_name',
                'x-localecode': 'en-us',
                'x-user-access-levels': JSON.stringify(callerAccessLevels),
            } as any, 'user-1'), { prevPoints: 40, newPoints: 70 });

            return { displaced, send };
        };

        it('names the climber, in the climber\'s language', async () => {
            const { displaced, send } = await climb([]);

            expect(displaced.calledOnce).to.equal(true);
            expect(send.callCount).to.equal(1);
            expect(send.args[0][1]['x-localecode']).to.equal('es');
            expect(send.args[0][2]).to.deep.include({
                toUserId: 'user-1', locale: 'es', fromUser: { id: 'user-1', userName: 'tester' },
            });
        });

        it('pushes to nobody when the caller is a store-review account', async () => {
            const { displaced, send } = await climb([AccessLevels.TEST_ACCOUNT]);

            expect(displaced.called).to.equal(false);
            expect(send.called).to.equal(false);
        });
    });

    it('does not look for anyone when the climb stays outside the top 3', async () => {
        // Only crossing into the top 3 can push someone out of it — a climb into the
        // top 10, or within the top 3, leaves the #3 → #4 boundary untouched.
        sinon.stub(Store.userLeaderboardScores, 'getRankForScore')
            .onFirstCall().resolves(15)
            .onSecondCall()
            .resolves(8);
        stubCelebrationSideEffects();
        const displacedStub = sinon.stub(Store.userLeaderboardScores, 'getUsersDisplacedFromRank').resolves([]);

        await detectAndCelebrateRankMilestones(therrHeaders as any, { prevPoints: 10, newPoints: 60 });

        expect(displacedStub.called).to.equal(false);
    });

    it('does not look for anyone when the climber is opted out of the board', async () => {
        sinon.stub(Store.userLeaderboardScores, 'getRankForScore')
            .onFirstCall().resolves(5)
            .onSecondCall()
            .resolves(2);
        sinon.stub(Store.users, 'getUserById').resolves([{ ...eligibleUser, settingsIsLeaderboardEnabled: false }]);
        const displacedStub = sinon.stub(Store.userLeaderboardScores, 'getUsersDisplacedFromRank').resolves([]);

        await detectAndCelebrateRankMilestones(therrHeaders as any, { prevPoints: 40, newPoints: 90 });

        expect(displacedStub.called).to.equal(false);
    });

    it('queues one rank-lost push per displaced user, in the recipient\'s locale, deduped per day', async () => {
        sinon.stub(Store.userLeaderboardScores, 'getUsersDisplacedFromRank').resolves([
            { userId: 'user-2', points: 50, settingsLocale: 'es' },
            { userId: 'user-3', points: 50 },
        ]);
        const enqueueStub = sinon.stub(Store.notificationQueue, 'enqueue').resolves({ id: 'row' } as any);

        // 13:00 in the fallback zone (America/Chicago) — outside the default quiet hours.
        const now = new Date('2026-10-07T18:00:00Z');
        const outcomes = await notifyUsersDisplacedFromPodium({
            brandVariation: BrandVariations.HABITS,
            periodStart: '2026-10-05',
            climber: { id: 'user-1', userName: 'tester' },
            prevPoints: 40,
            newPoints: 70,
            now,
        });

        expect(outcomes).to.deep.equal(['queued', 'queued']);
        expect(enqueueStub.callCount).to.equal(2);
        const [brand, row] = enqueueStub.firstCall.args as any[];
        expect(brand).to.equal(BrandVariations.HABITS);
        expect(row).to.include({
            userId: 'user-2',
            type: 'leaderboard-rank-lost',
            dedupeKey: getRankLostDedupeKey(3, now),
        });
        expect(row.payload).to.deep.include({ locale: 'es', rank: 4, fromUserId: 'user-1' });
        expect(row.payload.fromUser).to.deep.equal({ id: 'user-1', userName: 'tester' });
        expect((enqueueStub.secondCall.args as any[])[1].payload.locale).to.equal('en-us');
    });

    it('does not wake a displaced user who is inside their own quiet hours', async () => {
        // 18:00 UTC is 13:00 in Chicago but 03:00 in Tokyo. The climber's afternoon must not
        // become a 3am push on the other side of the world.
        sinon.stub(Store.userLeaderboardScores, 'getUsersDisplacedFromRank').resolves([
            { userId: 'user-2', points: 50, settingsTimezone: 'Asia/Tokyo' },
            { userId: 'user-3', points: 50, settingsTimezone: 'America/Chicago' },
            // Own quiet hours win over the default window.
            {
                userId: 'user-4',
                points: 50,
                settingsTimezone: 'America/Chicago',
                settingsQuietHoursStart: '12:00:00',
                settingsQuietHoursEnd: '14:00:00',
            },
        ]);
        const enqueueStub = sinon.stub(Store.notificationQueue, 'enqueue').resolves({ id: 'row' } as any);

        const outcomes = await notifyUsersDisplacedFromPodium({
            brandVariation: BrandVariations.HABITS,
            periodStart: '2026-10-05',
            climber: { id: 'user-1', userName: 'tester' },
            prevPoints: 40,
            newPoints: 70,
            now: new Date('2026-10-07T18:00:00Z'),
        });

        expect(outcomes).to.deep.equal(['quiet-hours', 'queued', 'quiet-hours']);
        expect(enqueueStub.callCount).to.equal(1);
        expect((enqueueStub.firstCall.args as any[])[1].userId).to.equal('user-3');
    });

    it('queues nothing when no one was sitting at #3 in the jumped band', async () => {
        sinon.stub(Store.userLeaderboardScores, 'getUsersDisplacedFromRank').resolves([]);
        const enqueueStub = sinon.stub(Store.notificationQueue, 'enqueue');

        await notifyUsersDisplacedFromPodium({
            brandVariation: BrandVariations.HABITS,
            periodStart: '2026-10-05',
            climber: { id: 'user-1' },
            prevPoints: 40,
            newPoints: 70,
        });

        expect(enqueueStub.called).to.equal(false);
    });

    it('keys the dedup on the UTC day only, so a see-saw race costs one push a day', () => {
        expect(getRankLostDedupeKey(3, new Date('2026-10-07T01:00:00Z')))
            .to.equal(getRankLostDedupeKey(3, new Date('2026-10-07T23:59:59Z')));
        expect(getRankLostDedupeKey(3, new Date('2026-10-07T12:00:00Z'))).to.equal('leaderboard-rank-lost:top3:2026-10-07');
        expect(getRankLostDedupeKey(3, new Date('2026-10-08T00:00:00Z'))).to.not.equal(getRankLostDedupeKey(3, new Date('2026-10-07T00:00:00Z')));
    });
});

describe('UserLeaderboardScoresStore.getUsersDisplacedFromRank', () => {
    const buildStore = () => {
        const query = sinon.stub().resolves({ rows: [{ userId: 'user-2', points: '50', settingsLocale: 'fr-ca' }] });
        // eslint-disable-next-line @typescript-eslint/no-var-requires, global-require
        const StoreClass = require('../../src/store/UserLeaderboardScoresStore').default;
        return { query, store: new StoreClass({ read: { query }, write: { query } }) };
    };

    it('ranks the climber-less, eligible weekly pool and keeps only #N inside the jumped band', async () => {
        const { query, store } = buildStore();

        const rows = await store.getUsersDisplacedFromRank(BrandVariations.HABITS, {
            periodStart: '2026-10-05',
            rank: 3,
            climberUserId: 'user-1',
            prevPoints: 40,
            newPoints: 70,
        });

        const sql: string = query.firstCall.args[0];
        expect(sql).to.contain('RANK() OVER (ORDER BY "userLeaderboardScores"."points" DESC)');
        expect(sql).to.contain('not "main"."userLeaderboardScores"."userId" = \'user-1\'');
        expect(sql).to.contain('"settingsIsLeaderboardEnabled" = true');
        expect(sql).to.contain('"ranked"."boardRank" = 3');
        expect(sql).to.contain('"ranked"."points" >= 40');
        expect(sql).to.contain('"ranked"."points" < 70');
        // What the producer needs to keep the push out of the recipient's quiet hours.
        expect(sql).to.contain('"ranked"."settingsTimezone"');
        expect(sql).to.contain('"ranked"."settingsQuietHoursStart"');
        expect(sql).to.contain('"ranked"."settingsQuietHoursEnd"');
        // Muting alerts filters the recipients, never the ranking pool.
        expect(sql).to.contain('"ranked"."settingsPushLeaderboardAlerts" IS DISTINCT FROM false');
        expect(sql.indexOf('IS DISTINCT FROM false')).to.be.greaterThan(sql.indexOf('as "ranked"'));
        expect(rows).to.deep.equal([{ userId: 'user-2', points: 50, settingsLocale: 'fr-ca' }]);
    });

    it('skips the query when the score did not go up', async () => {
        const { query, store } = buildStore();

        const rows = await store.getUsersDisplacedFromRank(BrandVariations.HABITS, {
            periodStart: '2026-10-05',
            rank: 3,
            climberUserId: 'user-1',
            prevPoints: 70,
            newPoints: 70,
        });

        expect(query.called).to.equal(false);
        expect(rows).to.deep.equal([]);
    });
});

/**
 * The cadence bonus.
 *
 * The board pays per check-in and per daily-streak day, so a daily habit earns ~105 XP a week
 * and a fully-honoured 4x/week habit earns 60. Both users did exactly what they committed to.
 * Once habits can declare a cadence, leaving that gap in place would make the leaderboard a
 * reason not to — so the bonus pays for the days the cadence did not ask for, capped so that
 * declaring a light cadence is never the better play.
 */
describe('weeklyQuotaBonus', () => {
    it('pays nothing for a daily habit, so existing users are untouched', () => {
        expect(weeklyQuotaBonus(7)).to.equal(0);
    });

    it('closes most of the gap for a mid-range cadence', () => {
        // 4 x (10 + 5) = 60 earned, + 30 bonus = 90, against daily's 105.
        expect(weeklyQuotaBonus(4)).to.equal(30);
    });

    it('is capped so a light cadence can never out-earn the work', () => {
        // Uncapped this would be (7 - 1) * 10 = 60 XP for a single check-in — a far better rate
        // than actually doing the habit, and the obvious way to game the board.
        expect(weeklyQuotaBonus(1)).to.equal(15);
        expect(weeklyQuotaBonus(2)).to.equal(30);
    });

    it('stays monotonic in total weekly earnings, with daily still ahead', () => {
        const totalFor = (target: number) => (target * 15) + weeklyQuotaBonus(target);

        const totals = [1, 2, 3, 4, 5, 6, 7].map(totalFor);
        expect(totals).to.deep.equal([30, 60, 85, 90, 95, 100, 105]);
        totals.forEach((total, i) => {
            if (i > 0) {
                expect(total, `target ${i + 1}`).to.be.at.least(totals[i - 1]);
            }
        });
    });

    it('ignores a nonsensical target rather than paying out on it', () => {
        expect(weeklyQuotaBonus(0)).to.equal(0);
        expect(weeklyQuotaBonus(-3)).to.equal(0);
        expect(weeklyQuotaBonus(99)).to.equal(0);
        expect(weeklyQuotaBonus(NaN)).to.equal(0);
    });
});

describe('checkinProofXp', () => {
    const note = 'Ran 5k around the lake before work';

    it('pays nothing for a bare check-in', () => {
        expect(checkinProofXp({ status: 'completed', notes: null, hasProof: false })).to.equal(0);
    });

    it('pays more for a photo than for a note, and stacks the two', () => {
        const noteOnly = checkinProofXp({ status: 'completed', notes: note, hasProof: false });
        const photoOnly = checkinProofXp({ status: 'completed', notes: null, hasProof: true });
        const both = checkinProofXp({ status: 'completed', notes: note, hasProof: true });

        expect(noteOnly).to.equal(LeaderboardXpValues.proofNote);
        expect(photoOnly).to.equal(LeaderboardXpValues.proofPhoto);
        expect(photoOnly).to.be.greaterThan(noteOnly);
        expect(both).to.equal(noteOnly + photoOnly);
    });

    it('does not count a throwaway note as proof', () => {
        expect(checkinProofXp({ status: 'completed', notes: 'done', hasProof: false })).to.equal(0);
        // Padding with whitespace does not get it over the line.
        expect(checkinProofXp({
            status: 'completed',
            notes: `  ok${' '.repeat(PROOF_NOTE_MIN_LENGTH)}  `,
            hasProof: false,
        })).to.equal(0);
    });

    it('pays nothing on a check-in that is not completed', () => {
        expect(checkinProofXp({ status: 'skipped', notes: note, hasProof: true })).to.equal(0);
        expect(checkinProofXp({ status: 'pending', notes: note, hasProof: true })).to.equal(0);
    });
});

describe('CheckinXpAwardsStore.claimUpTo (proof XP, #3514)', () => {
    const params = {
        userId: 'aaaaaaaa-0000-4000-8000-00000000000a',
        habitGoalId: 'bbbbbbbb-0000-4000-8000-00000000000b',
        brandVariation: 'habits',
        kind: 'proof' as const,
        periodKey: '2026-12-15',
        checkinId: 'cccccccc-0000-4000-8000-00000000000c',
        xp: 15,
    };
    // First call is the ledger insert, second (if any) the guarded raise.
    const buildStore = (insertRows: any[], raiseRows: any[] = []) => {
        const write = sinon.stub();
        write.onFirstCall().resolves({ rows: insertRows });
        write.onSecondCall().resolves({ rows: raiseRows });
        const store = new CheckinXpAwardsStore({ read: { query: sinon.stub() }, write: { query: write } } as any);
        return { store, write };
    };

    it('pays the whole amount to the caller whose ledger row is new', async () => {
        const { store, write } = buildStore([{ id: 'award-1' }]);

        expect(await store.claimUpTo(params)).to.equal(15);
        expect(write.calledOnce).to.equal(true);
        const sql = write.firstCall.args[0];
        expect(sql).to.contain('ON CONFLICT ("userId", "habitGoalId", "kind", "periodKey") DO NOTHING');
        expect(sql).to.contain("'proof'");
        expect(sql).to.contain("'2026-12-15'");
    });

    it('pays only the rise over what the day was already paid', async () => {
        const { store, write } = buildStore([], [{ earnedXp: 10 }]);

        expect(await store.claimUpTo(params)).to.equal(10);
        const sql = write.secondCall.args[0];
        expect(sql).to.contain('"xp" = 15');
        // The high-water guard: never lowers the total, never pays twice.
        expect(sql).to.contain('a."xp" < 15');
        expect(sql).to.contain('FOR UPDATE');
    });

    it('pays nothing when the day was already paid as much or more (undo then redo)', async () => {
        // The guarded UPDATE matches no row, so nothing is returned.
        const { store } = buildStore([], []);

        expect(await store.claimUpTo(params)).to.equal(0);
    });

    it('subtracts proof XP paid on the check-in row before the ledger existed, for a new row only', async () => {
        expect(await buildStore([{ id: 'award-1' }]).store.claimUpTo(params, 5)).to.equal(10);
        expect(await buildStore([{ id: 'award-1' }]).store.claimUpTo(params, 15)).to.equal(0);
        // Once the ledger has a row, it alone decides.
        expect(await buildStore([], [{ earnedXp: 10 }]).store.claimUpTo(params, 15)).to.equal(10);
    });

    it('touches nothing for a total of zero', async () => {
        const { store, write } = buildStore([{ id: 'award-1' }]);

        expect(await store.claimUpTo({ ...params, xp: 0 })).to.equal(0);
        expect(write.called).to.equal(false);
    });
});
