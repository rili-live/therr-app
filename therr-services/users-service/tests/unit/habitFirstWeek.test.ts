import { expect } from 'chai';
import sinon from 'sinon';
import { BrandVariations } from 'therr-js-utilities/constants';
import Store from '../../src/store';
import { createCheckin } from '../../src/handlers/habitCheckins';
import { getIsAtStakeToday, IDailyStreakView } from '../../src/handlers/helpers/dailyStreak';
import { loadRetentionContext } from '../../src/handlers/helpers/retentionMessaging';
import { loadLiveStreaks } from '../../src/handlers/helpers/liveStreakRead';
import { getCadence, getRequiredFrom, getStreakJudgedFrom } from '../../src/utilities/habitCadence';
import { computeNextPactStreak } from '../../src/utilities/pactStreak';

/**
 * A weekly quota is judged by whole Monday–Sunday weeks. The week a habit starts in is usually a
 * partial one: "5x per week" started on Friday 1 January 2027 leaves three days, so someone who
 * checked in on all of them still lost a freeze, or the streak, on Monday.
 */

const USER_ID = 'aaaaaaaa-0000-4000-8000-0000000000f1';
const GOAL_ID = 'bbbbbbbb-0000-4000-8000-0000000000f1';
const STREAK_ID = 'dddddddd-0000-4000-8000-0000000000f1';

// 2026-12-28 is a Monday.
const LAST_MONDAY = '2026-12-28';
const FRI = '2027-01-01';
const SAT = '2027-01-02';
const SUN = '2027-01-03';
const MON = '2027-01-04';

const fivePerWeek = getCadence({ frequencyType: 'weekly', frequencyCount: 5 });

describe('First week of a weekly-quota habit', () => {
    let clock: sinon.SinonFakeTimers | undefined;

    afterEach(() => {
        clock?.restore();
        clock = undefined;
        sinon.restore();
    });

    describe('getStreakJudgedFrom', () => {
        it('takes the later of the cadence date and the start for a quota', () => {
            expect(getStreakJudgedFrom(fivePerWeek, null, FRI)).to.equal(FRI);
            expect(getStreakJudgedFrom(fivePerWeek, LAST_MONDAY, FRI)).to.equal(FRI);
            expect(getStreakJudgedFrom(fivePerWeek, MON, FRI)).to.equal(MON);
            expect(getStreakJudgedFrom(fivePerWeek, null, null)).to.equal(null);
        });

        it('leaves day-unit cadences alone, so a start date never forgives a missed day', () => {
            expect(getStreakJudgedFrom(getCadence({ frequencyType: 'daily' }), null, FRI)).to.equal(null);
            expect(getStreakJudgedFrom(getCadence({ targetDaysOfWeek: [1, 3] }), LAST_MONDAY, FRI)).to.equal(LAST_MONDAY);
        });
    });

    describe('getRequiredFrom', () => {
        it('waits for the next Monday only when the target was out of reach from the start', () => {
            expect(getRequiredFrom(fivePerWeek, null, FRI)).to.equal(MON);
            // Three days left is exactly enough for 3x, so those days are still required.
            expect(getRequiredFrom(getCadence({ frequencyType: 'weekly', frequencyCount: 3 }), null, FRI)).to.equal(null);
            expect(getRequiredFrom(fivePerWeek, null, LAST_MONDAY)).to.equal(null);
            expect(getRequiredFrom(getCadence({ frequencyType: 'daily' }), null, SUN)).to.equal(null);
        });
    });

    describe('the pact streak', () => {
        const next = (pactStartDate: string | null, streakDate = MON) => computeNextPactStreak({
            lastPactStreakDate: SUN,
            currentPactStreak: 3,
            streakDate,
            cadence: fivePerWeek,
            creditedDates: [FRI, SAT, SUN],
            pactStartDate,
        });

        it('carries over the week the pact began in', () => {
            expect(next(FRI)).to.equal(4);
        });

        it('still resets for a pact that had the whole week', () => {
            expect(next(LAST_MONDAY)).to.equal(1);
        });

        it('judges the first full week', () => {
            expect(next(FRI, '2027-01-11')).to.equal(1);
        });
    });

    describe('the daily streak', () => {
        const view: IDailyStreakView = {
            currentStreak: 5,
            longestStreak: 5,
            today: SAT,
            week: [{
                date: SAT, dow: 5, status: 'pending', isToday: true,
            }],
            pendingCelebration: null,
        };
        const isAtStake = (frequencyCount: number, startedOn: string, settingsTimezone = 'UTC') => {
            sinon.stub(Store.users, 'getUserById').resolves([{ id: USER_ID, settingsTimezone }] as any);
            sinon.stub(Store.userHabits, 'getActiveCadencesByUser').resolves([{
                habitGoalId: GOAL_ID,
                startedAt: new Date(startedOn.length > 10 ? startedOn : `${startedOn}T12:00:00Z`),
                frequencyType: 'weekly',
                frequencyCount,
                targetDaysOfWeek: null,
                cadenceEffectiveFrom: null,
            }] as any);
            sinon.stub(Store.habitCheckins, 'getCompletedHabitLocalDates').resolves([]);
            return getIsAtStakeToday(USER_ID, view);
        };

        it('does not require a day of a week whose target could never be met', async () => {
            expect(await isAtStake(5, FRI)).to.equal(false);
        });

        it('still requires it when the habit had the whole week', async () => {
            expect(await isAtStake(5, LAST_MONDAY)).to.equal(true);
        });

        it('still requires it when the start left enough days', async () => {
            expect(await isAtStake(3, FRI)).to.equal(true);
        });

        it('counts the days left from the user\'s own start day', async () => {
            // Wednesday 19:00 in Chicago leaves five days. The UTC date says Thursday, and four.
            expect(await isAtStake(5, '2026-12-31T01:00:00Z', 'America/Chicago')).to.equal(true);
        });

        it('counts them in a zone ahead of UTC too', async () => {
            // Thursday 08:00 in Tokyo leaves four days. The UTC date says Wednesday, and five.
            expect(await isAtStake(5, '2026-12-30T23:00:00Z', 'Asia/Tokyo')).to.equal(false);
        });
    });

    describe('the lapse count', () => {
        // Checked in on Friday only, read on Monday.
        const classify = async (startedOn: string) => {
            sinon.stub(Store.onboardingMessages, 'getRetentionProfiles').resolves([{
                userId: USER_ID, lastCheckinDate: FRI, firstCheckinDate: FRI, lastCheckinWeekCompletions: [{ habitGoalId: GOAL_ID, localDate: FRI }],
            }] as any);
            sinon.stub(Store.userHabits, 'getActiveCadencesForUsers').resolves([{
                userId: USER_ID,
                habitGoalId: GOAL_ID,
                startedAt: new Date(`${startedOn}T12:00:00Z`),
                frequencyType: 'weekly',
                frequencyCount: 5,
                targetDaysOfWeek: null,
                cadenceEffectiveFrom: null,
            }] as any);
            const context = await loadRetentionContext([USER_ID], MON, {} as any);
            return context.classifications.get(USER_ID)?.state;
        };

        it('does not call a Friday starter lapsed on Monday', async () => {
            expect(await classify(FRI)).to.equal('active');
        });

        it('still does for a habit that had the whole week', async () => {
            expect(await classify(LAST_MONDAY)).to.equal('lapsed');
        });
    });

    describe('the live streak read', () => {
        // Read on the Monday after a second, empty week: that one is a miss, the first is not.
        const read = async (startedOn: string) => {
            const streak = {
                userId: USER_ID,
                habitGoalId: GOAL_ID,
                currentStreak: 3,
                isActive: true,
                lastCompletedDate: SUN,
                gracePeriodDays: 1,
                graceDaysUsed: 0,
            };
            sinon.stub(Store.habitGoals, 'getByIds').resolves([{ id: GOAL_ID, frequencyType: 'weekly', frequencyCount: 5 }] as any);
            sinon.stub(Store.habitPauses, 'getOverlapping').resolves([]);
            sinon.stub(Store.habitCheckins, 'getByUserAndDateRange').resolves([FRI, SAT, SUN]
                .map((scheduledDate) => ({ scheduledDate, status: 'completed' })) as any);
            sinon.stub(Store.userHabits, 'getByUserAndHabit').resolves({ id: 'uh-1', startedAt: new Date(`${startedOn}T12:00:00Z`) } as any);
            sinon.stub(Store.users, 'getUserById').resolves([{ id: USER_ID, settingsTimezone: 'UTC' }] as any);
            return (await loadLiveStreaks([streak], () => '2027-01-11')).get(streak);
        };

        it('counts one missed week, which the freeze covers', async () => {
            const live = await read(FRI);
            expect(live?.missedPeriods).to.equal(1);
            expect(live?.isBroken).to.equal(false);
        });

        it('counts both weeks for a habit that had the whole first one', async () => {
            const live = await read(LAST_MONDAY);
            expect(live?.missedPeriods).to.equal(2);
            expect(live?.isBroken).to.equal(true);
        });
    });

    describe('createCheckin on the Monday after', () => {
        let resetStreak: sinon.SinonStub;
        let useGraceDay: sinon.SinonStub;
        let updatePactStreak: sinon.SinonStub;

        const checkIn = async ({
            startedAt, gracePeriodDays = 0, settingsTimezone = 'UTC',
        }: { startedAt: string; gracePeriodDays?: number; settingsTimezone?: string }) => {
            // Midday on Monday in both zones used below.
            clock = sinon.useFakeTimers({ now: new Date(`${MON}T12:00:00Z`), toFake: ['Date'] });
            const streak = {
                id: STREAK_ID, currentStreak: 3, longestStreak: 3, lastCompletedDate: SUN, gracePeriodDays, graceDaysUsed: 0,
            };
            const week = [FRI, SAT, SUN];

            sinon.stub(Store.habitGoals, 'getByIdForUser').resolves({
                id: GOAL_ID, goalType: 'build_good', frequencyType: 'weekly', frequencyCount: 5,
            } as any);
            sinon.stub(Store.pacts, 'getActiveByUserAndHabitGoal').resolves([{
                id: 'pact-1',
                creatorUserId: USER_ID,
                status: 'active',
                startDate: new Date(startedAt),
                currentPactStreak: 3,
                longestPactStreak: 3,
                lastPactStreakDate: SUN,
            }] as any);
            sinon.stub(Store.userHabits, 'getByUserAndHabit').resolves({ id: 'uh-1', habitGoalId: GOAL_ID, status: 'active' } as any);
            sinon.stub(Store.userHabits, 'getOrCreate').resolves({ id: 'uh-1', startedAt: new Date(startedAt) } as any);
            sinon.stub(Store.userHabits, 'getNotificationPreferencesForPairs').resolves({} as any);
            sinon.stub(Store.users, 'getUserById').resolves([{ id: USER_ID, settingsTimezone }] as any);
            sinon.stub(Store.users, 'findUser').resolves([] as any);
            sinon.stub(Store.habitCheckins, 'createOrUpdate').resolves({
                id: 'checkin-1', userId: USER_ID, habitGoalId: GOAL_ID, scheduledDate: MON, localDate: MON, status: 'completed', contributedToStreak: false,
            } as any);
            sinon.stub(Store.habitCheckins, 'update').resolves({} as any);
            sinon.stub(Store.habitCheckins, 'claimStreakContribution').resolves(true);
            sinon.stub(Store.habitCheckins, 'releaseStreakContribution').resolves(true);
            sinon.stub(Store.habitCheckins, 'getByUserAndDateRange')
                .resolves(week.map((scheduledDate) => ({ scheduledDate, status: 'completed' })) as any);
            sinon.stub(Store.habitCheckins, 'countCompletedActiveMembersForPact').resolves(2);
            sinon.stub(Store.streaks, 'getOrCreate').resolves(streak as any);
            sinon.stub(Store.streaks, 'getById').resolves(streak as any);
            sinon.stub(Store.streaks, 'getDayHistory').resolves({ wasUndone: false, paidStreaks: [] } as any);
            sinon.stub(Store.streaks, 'incrementStreak').resolves({} as any);
            resetStreak = sinon.stub(Store.streaks, 'resetStreak').resolves({} as any);
            useGraceDay = sinon.stub(Store.streaks, 'useGraceDay').resolves({} as any);
            ['recordCompletion', 'recordMilestone', 'recordMissed', 'recordGraceUsed', 'recordBroken', 'update'].forEach((method) => {
                sinon.stub(Store.streaks, method as any).resolves({} as any);
            });
            sinon.stub(Store.streaks, 'hasGraceUsedForCheckin').resolves(false);
            sinon.stub(Store.habitPauses, 'getOverlapping').resolves([]);
            sinon.stub(Store.pactMembers, 'getByPactAndUser').resolves({ id: 'member-1', status: 'active' } as any);
            sinon.stub(Store.pactMembers, 'getByPactId').resolves([] as any);
            sinon.stub(Store.pactMembers, 'getByPactIds').resolves([] as any);
            sinon.stub(Store.pactMembers, 'countActiveByPactId').resolves(2);
            sinon.stub(Store.pactMembers, 'incrementCheckinStats').resolves({} as any);
            sinon.stub(Store.pactMembers, 'updateCompletionRate').resolves({} as any);
            sinon.stub(Store.pactStreakDays, 'getCreditedDatesForPacts').resolves(new Set(week));
            sinon.stub(Store.pactStreakDays, 'create').resolves({ id: 'psd-1' } as any);
            updatePactStreak = sinon.stub(Store.pacts, 'updatePactStreak').resolves({} as any);
            // Best-effort work after the streak; failed fast to keep the test on the verdict.
            sinon.stub(Store.userDailyStreaks, 'getOrCreate').rejects(new Error('not under test'));
            sinon.stub(Store.userLeaderboardScores, 'incrementPoints').resolves([] as any);
            sinon.stub(Store.checkinXpAwards, 'claim').resolves(true);

            const captured: { statusCode?: number } = {};
            const res = {
                status: (statusCode: number) => {
                    captured.statusCode = statusCode;
                    return { send: (payload: any) => payload };
                },
            } as any;
            await createCheckin({
                headers: { 'x-userid': USER_ID, 'x-localecode': 'en-us', 'x-brand-variation': BrandVariations.HABITS },
                body: { habitGoalId: GOAL_ID, status: 'completed', scheduledDate: MON },
            } as any, res, (() => undefined) as any);
            expect(captured.statusCode).to.equal(201);
        };

        it('keeps the streak, the freeze and the pact streak of a habit started on Friday', async () => {
            await checkIn({ startedAt: `${FRI}T12:00:00Z`, gracePeriodDays: 1 });

            expect(useGraceDay.called, 'spent a freeze').to.equal(false);
            expect(resetStreak.called, 'reset the streak').to.equal(false);
            expect(updatePactStreak.firstCall.args[1].currentPactStreak).to.equal(4);
        });

        it('still resets a habit that had the whole week', async () => {
            await checkIn({ startedAt: `${LAST_MONDAY}T12:00:00Z` });

            expect(resetStreak.calledOnce).to.equal(true);
            expect(updatePactStreak.firstCall.args[1].currentPactStreak).to.equal(1);
        });

        it('reads the start in the user\'s own zone', async () => {
            // Monday 20:00 UTC is Tuesday 05:00 in Tokyo, so the habit did not have the whole week.
            await checkIn({ startedAt: `${LAST_MONDAY}T20:00:00Z`, settingsTimezone: 'Asia/Tokyo' });

            expect(resetStreak.called).to.equal(false);
        });
    });
});
