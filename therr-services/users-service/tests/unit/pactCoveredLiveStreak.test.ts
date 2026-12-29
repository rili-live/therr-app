import { expect } from 'chai';
import sinon from 'sinon';
import { AccessLevels, BrandVariations } from 'therr-js-utilities/constants';
import Store from '../../src/store';
import { createCheckin } from '../../src/handlers/habitCheckins';
import { liveStreakCountForNudge, loadLiveStreaks, loadNudgeStreak } from '../../src/handlers/helpers/liveStreakRead';
import { getCadence, getWarnableFrom } from '../../src/utilities/habitCadence';

/**
 * A day the user's pact won is not held against their own streak at the next check-in. The screens
 * and reminders judged the same streak without those days, and showed it as broken (#3803).
 *
 * Later the same for a short week, a push that names one of two pacts, and a Plus member's due freeze
 * (#3805).
 *
 * Each case puts one set of facts through both: does the live read call the streak broken, and does
 * the check-in reset it?
 */

const USER_ID = 'aaaaaaaa-0000-4000-8000-00000000000a';
const GOAL_ID = 'cccccccc-0000-4000-8000-00000000000c';
const PACT_ID = 'pact-1';
const OTHER_PACT_ID = 'pact-2';
const STARTED = '2026-11-02';

const daily = { frequencyType: 'daily' };
const threePerWeek = { frequencyType: 'weekly', frequencyCount: 3 };
const monWedFri = { frequencyType: 'custom', targetDaysOfWeek: [1, 3, 5] };

interface IFacts {
    goal: Record<string, any>;
    today: string;
    lastCompletedDate: string;
    /** The user's own check-ins from the Monday of the last one's week. */
    ownDays?: string[];
    /** The days the pact won. */
    coveredDays: string[];
    /** The days the daily streak covered with a freeze from this habit. */
    frozenDays?: string[];
    freezes?: number;
    hasPact?: boolean;
    /** The days won by a second pact on the same habit. Absent, there is no second pact. */
    otherPactCoveredDays?: string[];
    /** The pact the check-in names, as a tapped push does. */
    requestedPactId?: string;
    isPlus?: boolean;
    /** What the login token says, when it is older than the purchase or the lapse. */
    isPlusInToken?: boolean;
    shieldRefilledAt?: Date | null;
    /** The pact ended or was renewed after the days it won, so the check-in is not credited to it. */
    hasPactEnded?: boolean;
    /** When the user joined the pact. Null: from the start. */
    joinedAt?: Date | null;
    pause?: { pausedOn: string; resumedOn: string | null };
}

describe('A streak that pact-covered days save (#3803)', () => {
    let clock: sinon.SinonFakeTimers | undefined;
    let resetStreak: sinon.SinonStub;
    let useGraceDay: sinon.SinonStub;
    let sentBody: any;

    afterEach(() => {
        clock?.restore();
        clock = undefined;
        sinon.restore();
    });

    const stubFacts = ({
        goal, today, lastCompletedDate, ownDays = [lastCompletedDate], coveredDays, frozenDays = [], freezes = 0, hasPact = true,
        otherPactCoveredDays, isPlus = false, shieldRefilledAt = null, hasPactEnded = false, joinedAt = null, pause,
    }: IFacts) => {
        clock = sinon.useFakeTimers({ now: new Date(`${today}T12:00:00Z`), toFake: ['Date'] });
        const streak = {
            id: 'streak-1',
            userId: USER_ID,
            habitGoalId: GOAL_ID,
            currentStreak: 8,
            longestStreak: 8,
            isActive: true,
            lastCompletedDate,
            currentStreakStartDate: STARTED,
            gracePeriodDays: freezes,
            graceDaysUsed: 0,
            shieldRefilledAt,
        };
        const habitGoal = { id: GOAL_ID, goalType: 'build_good', ...goal };

        sinon.stub(Store.habitGoals, 'getByIds').resolves([habitGoal] as any);
        sinon.stub(Store.habitGoals, 'getByIdForUser').resolves(habitGoal as any);
        const wonDays: Record<string, string[]> = {
            ...(hasPact ? { [PACT_ID]: coveredDays } : {}),
            ...(otherPactCoveredDays ? { [OTHER_PACT_ID]: otherPactCoveredDays } : {}),
        };
        const daysWonBy = (pactIds: string[]) => [...new Set(pactIds.flatMap((id) => wonDays[id] || []))];
        const activePacts = Object.keys(wonDays).map((id) => ({
            id,
            creatorUserId: USER_ID,
            habitGoalId: GOAL_ID,
            status: 'active',
            startDate: new Date(STARTED),
            endDate: null,
            currentPactStreak: 0,
            longestPactStreak: 0,
        }));
        sinon.stub(Store.pacts, 'getActiveByUserAndHabitGoal').resolves((hasPactEnded ? [] : activePacts) as any);
        sinon.stub(Store.pacts, 'getCoveringByUserAndHabitGoal').resolves(activePacts.map(({ id }) => ({ id, joinedAt })));
        sinon.stub(Store.pacts, 'getById').callsFake(async (id: string) => activePacts.find((pact) => pact.id === id) as any);
        // The ledger read honours its bounds, so a wrong window fails here.
        sinon.stub(Store.pactStreakDays, 'getCreditedDatesForPacts').callsFake(async (pactIds, from, to) => new Set(
            daysWonBy(pactIds).filter((day) => day >= from && day <= to),
        ));
        sinon.stub(Store.habitPauses, 'getOverlapping').resolves((pause ? [{ habitGoalId: GOAL_ID, ...pause }] : []) as any);
        sinon.stub(Store.dailyStreakDays, 'getDatesFrozenByHabit').callsFake(async (_user, _goal, from, to) => new Set(
            frozenDays.filter((day) => day >= from && day <= to),
        ));
        sinon.stub(Store.habitCheckins, 'getByUserAndDateRange').callsFake(async (_user, from, to) => ownDays
            .filter((day) => day >= from && day <= to)
            .map((scheduledDate) => ({ scheduledDate, status: 'completed' })) as any);
        const trackedHabit = {
            id: 'uh-1', habitGoalId: GOAL_ID, status: 'active', startedAt: new Date(`${STARTED}T12:00:00Z`),
        };
        sinon.stub(Store.userHabits, 'getByUserAndHabit').resolves(trackedHabit as any);
        sinon.stub(Store.users, 'getUserById').resolves([{ id: USER_ID, settingsTimezone: 'UTC' }] as any);

        // The rest of the check-in, which is not under test.
        sinon.stub(Store.userHabits, 'getOrCreate').resolves(trackedHabit as any);
        sinon.stub(Store.userHabits, 'getNotificationPreferencesForPairs').resolves({} as any);
        sinon.stub(Store.users, 'findUser').resolves([{ id: USER_ID, accessLevels: isPlus ? [AccessLevels.HABITS_PREMIUM] : [] }] as any);
        sinon.stub(Store.habitCheckins, 'createOrUpdate').resolves({
            id: 'checkin-1', userId: USER_ID, habitGoalId: GOAL_ID, scheduledDate: today, localDate: today, status: 'completed', contributedToStreak: false,
        } as any);
        sinon.stub(Store.habitCheckins, 'update').resolves({} as any);
        sinon.stub(Store.habitCheckins, 'claimStreakContribution').resolves(true);
        sinon.stub(Store.habitCheckins, 'releaseStreakContribution').resolves(true);
        sinon.stub(Store.habitCheckins, 'countCompletedActiveMembersForPact').resolves(1);
        sinon.stub(Store.streaks, 'getOrCreate').resolves(streak as any);
        // What the check-in writes to the row is there when it reads it again.
        let row: any = streak;
        sinon.stub(Store.streaks, 'getById').callsFake(async () => row);
        sinon.stub(Store.streaks, 'getDayHistory').resolves({ wasUndone: false, paidStreaks: [] } as any);
        sinon.stub(Store.streaks, 'incrementStreak').resolves({} as any);
        resetStreak = sinon.stub(Store.streaks, 'resetStreak').resolves({} as any);
        useGraceDay = sinon.stub(Store.streaks, 'useGraceDay').resolves({} as any);
        ['recordCompletion', 'recordMilestone', 'recordMissed', 'recordGraceUsed', 'recordBroken'].forEach((method) => {
            sinon.stub(Store.streaks, method as any).resolves({} as any);
        });
        sinon.stub(Store.streaks, 'update').callsFake(async (_id: string, patch: any) => {
            row = { ...row, ...patch };
            return row;
        });
        sinon.stub(Store.streaks, 'hasGraceUsedForCheckin').resolves(false);
        sinon.stub(Store.pactMembers, 'getByPactAndUser').callsFake(async (pactId: string) => ({ id: `member-of-${pactId}`, status: 'active' }) as any);
        sinon.stub(Store.pactMembers, 'getByPactId').resolves([] as any);
        sinon.stub(Store.pactMembers, 'getByPactIds').resolves([] as any);
        sinon.stub(Store.pactMembers, 'countActiveByPactId').resolves(3);
        sinon.stub(Store.pactMembers, 'incrementCheckinStats').resolves({} as any);
        sinon.stub(Store.pactMembers, 'updateCompletionRate').resolves({} as any);
        sinon.stub(Store.pactStreakDays, 'create').resolves(undefined as any);
        sinon.stub(Store.pacts, 'updatePactStreak').resolves({} as any);
        sinon.stub(Store.userDailyStreaks, 'getOrCreate').rejects(new Error('not under test'));
        sinon.stub(Store.userLeaderboardScores, 'incrementPoints').resolves([] as any);
        sinon.stub(Store.checkinXpAwards, 'claim').resolves(true);

        return streak;
    };

    /** What the app shows today, and what the check-in made today does to the streak and the freezes. */
    const judge = async (facts: IFacts) => {
        const streak = stubFacts(facts);
        const live = (await loadLiveStreaks([streak], () => facts.today)).get(streak);
        const nudgeCount = await liveStreakCountForNudge(streak, getCadence(facts.goal), null, facts.today);

        let statusCode: number | undefined;
        const res = { status: (code: number) => { statusCode = code; return { send: (payload: any) => { sentBody = payload; } }; } } as any;
        await createCheckin({
            headers: {
                'x-userid': USER_ID,
                'x-localecode': 'en-us',
                'x-brand-variation': BrandVariations.HABITS,
                'x-user-access-levels': JSON.stringify(facts.isPlusInToken ?? facts.isPlus ? [AccessLevels.HABITS_PREMIUM] : []),
            },
            body: {
                habitGoalId: GOAL_ID, status: 'completed', scheduledDate: facts.today, pactId: facts.requestedPactId,
            },
        } as any, res, (() => undefined) as any);
        expect(statusCode).to.equal(201);

        const wasReset = resetStreak.called;
        expect(live?.isBroken, 'the live read and the check-in disagree').to.equal(wasReset);
        expect(live?.liveStreak).to.equal(wasReset ? 0 : 8);
        expect(nudgeCount).to.equal(live?.liveStreak);
        if (!wasReset) {
            expect(live?.missedPeriods, 'freezes the check-in spends').to.equal(useGraceDay.callCount);
        }
        return live;
    };

    // 2026-12-14 and 2026-12-21 are Mondays.
    describe('a daily habit, last checked in on Monday, seen on Thursday', () => {
        const gap = { goal: daily, lastCompletedDate: '2026-12-21', today: '2026-12-24' };

        it('is not broken when the pact won both days', async () => {
            expect((await judge({ ...gap, coveredDays: ['2026-12-22', '2026-12-23'] }))?.isBroken).to.equal(false);
        });

        it('counts only the uncovered day against the freezes', async () => {
            const live = await judge({ ...gap, coveredDays: ['2026-12-22'], freezes: 1 });
            expect(live).to.include({ isBroken: false, missedPeriods: 1, risk: 'critical' });
        });

        it('is broken when one day is left uncovered and there is no freeze', async () => {
            expect((await judge({ ...gap, coveredDays: ['2026-12-22'] }))?.isBroken).to.equal(true);
        });

        it('gets no credit for the days at either end of the gap', async () => {
            const live = await judge({ ...gap, coveredDays: ['2026-12-21', '2026-12-24'] });
            expect(live).to.include({ isBroken: true, missedPeriods: 2 });
        });

        it('is judged as before with no covered days, or no pact', async () => {
            expect((await judge({ ...gap, coveredDays: [] }))?.isBroken).to.equal(true);
            clock?.restore();
            sinon.restore();
            expect((await judge({ ...gap, coveredDays: ['2026-12-22', '2026-12-23'], hasPact: false }))?.isBroken).to.equal(true);
        });
    });

    it('is not broken for a habit with fixed weekdays when the pact won the day', async () => {
        // Monday, then nothing on Wednesday, seen on Friday.
        const gap = { goal: monWedFri, lastCompletedDate: '2026-12-21', today: '2026-12-25' };
        expect((await judge({ ...gap, coveredDays: ['2026-12-23'] }))?.isBroken).to.equal(false);
    });

    describe('a 3x per week habit, last checked in two weeks ago', () => {
        // One check-in of their own in the week of the 7th, none in the week of the 14th.
        const gap = {
            goal: threePerWeek, lastCompletedDate: '2026-12-09', ownDays: ['2026-12-07', '2026-12-08', '2026-12-09'], today: '2026-12-22',
        };

        it('is not broken when the pact filled the empty week', async () => {
            expect((await judge({ ...gap, coveredDays: ['2026-12-14', '2026-12-16', '2026-12-18'] }))?.isBroken).to.equal(false);
        });

        it('adds covered days to the week of the last check-in, without counting a shared day twice', async () => {
            const filled = ['2026-12-14', '2026-12-16', '2026-12-18'];
            const short = { ...gap, ownDays: ['2026-12-08', '2026-12-09'] };
            expect((await judge({ ...short, coveredDays: ['2026-12-07', ...filled] }))?.isBroken).to.equal(false);
            clock?.restore();
            sinon.restore();
            expect((await judge({ ...short, coveredDays: ['2026-12-09', ...filled] }))?.isBroken).to.equal(true);
        });

        it('is broken when the covered days leave the week short', async () => {
            expect((await judge({ ...gap, coveredDays: ['2026-12-14', '2026-12-16'] }))?.isBroken).to.equal(true);
        });
    });

    describe('a 3x per week habit, last checked in last week (#3805)', () => {
        // The week of the 14th has closed; 2026-12-22 is the Tuesday after it.
        const gap = {
            goal: threePerWeek, lastCompletedDate: '2026-12-15', today: '2026-12-22', coveredDays: [],
        };
        const short = { ...gap, ownDays: ['2026-12-14', '2026-12-15'] };

        it('is broken when that week closed short', async () => {
            expect((await judge(short))?.isBroken).to.equal(true);
        });

        it('goes on when that week met its target', async () => {
            const met = { ...gap, ownDays: ['2026-12-14', '2026-12-15', '2026-12-19'], lastCompletedDate: '2026-12-19' };
            expect(await judge(met)).to.include({ isBroken: false, missedPeriods: 0 });
        });

        it('goes on when a freeze or the pact covers what was missing', async () => {
            expect(await judge({ ...short, freezes: 1 })).to.include({ isBroken: false, missedPeriods: 1 });
            clock?.restore();
            sinon.restore();
            expect(await judge({ ...short, coveredDays: ['2026-12-17'] })).to.include({ isBroken: false, missedPeriods: 0 });
        });
    });

    describe('a pact that has ended or was renewed (#3832)', () => {
        it('still covers the days it won, for a daily habit and a weekly target', async () => {
            expect(await judge({
                goal: daily, lastCompletedDate: '2026-12-21', today: '2026-12-24', coveredDays: ['2026-12-22', '2026-12-23'], hasPactEnded: true,
            })).to.include({ isBroken: false, missedPeriods: 0 });
            clock?.restore();
            sinon.restore();
            expect(await judge({
                goal: threePerWeek,
                lastCompletedDate: '2026-12-15',
                today: '2026-12-22',
                ownDays: ['2026-12-14', '2026-12-15'],
                coveredDays: ['2026-12-17'],
                hasPactEnded: true,
            })).to.include({ isBroken: false, missedPeriods: 0 });
        });

        it('covers nothing after its last day', async () => {
            expect((await judge({
                goal: daily, lastCompletedDate: '2026-12-21', today: '2026-12-24', coveredDays: ['2026-12-22'], hasPactEnded: true,
            }))?.isBroken).to.equal(true);
        });
    });

    it('gets nothing from days the pact won before the user joined, or while they were away (#3832)', async () => {
        const gap = {
            goal: daily, lastCompletedDate: '2026-12-21', today: '2026-12-24', coveredDays: ['2026-12-22', '2026-12-23'],
        };
        expect(await judge({ ...gap, joinedAt: new Date('2026-12-23T09:00:00Z') })).to.include({ isBroken: true, missedPeriods: 1 });
        clock?.restore();
        sinon.restore();
        expect((await judge({ ...gap, joinedAt: new Date('2026-12-22T23:00:00Z') }))?.isBroken).to.equal(false);
    });

    it('does not let a paused day the pact won forgive another day (#3832)', async () => {
        // Paused on the 18th and 19th, which the pact won. Nothing on the 20th and 21st.
        expect((await judge({
            goal: daily,
            lastCompletedDate: '2026-12-17',
            today: '2026-12-22',
            coveredDays: ['2026-12-18', '2026-12-19'],
            pause: { pausedOn: '2026-12-18', resumedOn: '2026-12-20' },
        }))?.isBroken).to.equal(true);
    });

    it('does not let a day a fixed-weekday habit never asked for forgive one it did', async () => {
        // Monday, then the pact won Tuesday. Wednesday was missed.
        expect((await judge({
            goal: monWedFri, lastCompletedDate: '2026-12-21', today: '2026-12-25', coveredDays: ['2026-12-22'],
        }))?.isBroken).to.equal(true);
    });

    ['daily', 'weekly'].forEach((kind) => it(`fails a ${kind} check-in rather than reset the streak when the pact's days can't be read`, async () => {
        stubFacts(kind === 'daily'
            ? {
                goal: daily, lastCompletedDate: '2026-12-21', today: '2026-12-24', coveredDays: [],
            }
            : {
                goal: threePerWeek, lastCompletedDate: '2026-12-15', today: '2026-12-22', coveredDays: [],
            });
        (Store.pacts.getCoveringByUserAndHabitGoal as sinon.SinonStub).rejects(new Error('db down'));
        const status = sinon.stub().returns({ send: () => undefined });

        await createCheckin({
            headers: { 'x-userid': USER_ID, 'x-localecode': 'en-us', 'x-brand-variation': BrandVariations.HABITS },
            body: { habitGoalId: GOAL_ID, status: 'completed', scheduledDate: kind === 'daily' ? '2026-12-24' : '2026-12-22' },
        } as any, { status } as any, (() => undefined) as any);

        expect(status.firstCall.args[0]).to.equal(500);
        expect(resetStreak.called).to.equal(false);
    }));

    describe('two pacts on one habit, and a push that names one (#3805)', () => {
        const gap = { goal: daily, lastCompletedDate: '2026-12-21', today: '2026-12-24' };
        const covered = { coveredDays: ['2026-12-22'], otherPactCoveredDays: ['2026-12-22', '2026-12-23'] };

        it('counts the days either pact won, whichever one the check-in names', async () => {
            expect((await judge({ ...gap, ...covered, requestedPactId: PACT_ID }))?.isBroken).to.equal(false);
            clock?.restore();
            sinon.restore();
            expect((await judge({ ...gap, ...covered, requestedPactId: OTHER_PACT_ID }))?.isBroken).to.equal(false);
        });

        it('does the same for a weekly target', async () => {
            const facts = {
                goal: threePerWeek, lastCompletedDate: '2026-12-15', today: '2026-12-22', ownDays: ['2026-12-15'],
            };
            expect((await judge({
                ...facts, coveredDays: ['2026-12-16'], otherPactCoveredDays: ['2026-12-17'], requestedPactId: PACT_ID,
            }))?.isBroken).to.equal(false);
        });

        it('still credits only the pact it names', async () => {
            await judge({ ...gap, ...covered, requestedPactId: PACT_ID });
            const credited = (Store.pactMembers.incrementCheckinStats as sinon.SinonStub).getCalls().map((call) => call.args[0]);
            expect(credited).to.deep.equal([`member-of-${PACT_ID}`]);
        });
    });

    // The daily streak runs first and takes the freeze out of the habit's pool, so `freezes` is what it left.
    describe('a day the daily streak already spent a freeze of this habit on (#3842)', () => {
        const gap = {
            goal: daily, lastCompletedDate: '2026-12-21', today: '2026-12-23', coveredDays: [],
        };
        const twoDays = { ...gap, today: '2026-12-24' };
        const again = async (facts: IFacts) => {
            clock?.restore();
            sinon.restore();
            return judge(facts);
        };

        it('is not charged a second time', async () => {
            expect(await judge({ ...gap, frozenDays: ['2026-12-22'] })).to.include({ isBroken: false, missedPeriods: 0 });
            expect(await again({ ...gap, frozenDays: ['2026-12-22'], freezes: 1 })).to.include({ missedPeriods: 0, freezesRemaining: 1 });
        });

        it('pays for that day only', async () => {
            expect((await judge({ ...twoDays, frozenDays: ['2026-12-22'] }))?.isBroken).to.equal(true);
            expect(await again({ ...twoDays, frozenDays: ['2026-12-22'], freezes: 1 })).to.include({ isBroken: false, missedPeriods: 1 });
        });

        it('does not count twice when the pact won the same day', async () => {
            const both = { ...twoDays, coveredDays: ['2026-12-22'], frozenDays: ['2026-12-22'] };
            expect((await judge(both))?.isBroken).to.equal(true);
            expect((await again({ ...both, frozenDays: ['2026-12-23'] }))?.isBroken).to.equal(false);
        });

        it('pays for nothing on a day this habit did not ask for', async () => {
            // Wednesday was missed. The freeze went to another habit's Tuesday.
            const facts = { ...gap, goal: monWedFri, today: '2026-12-25' };
            expect((await judge({ ...facts, frozenDays: ['2026-12-22'] }))?.isBroken).to.equal(true);
            expect((await again({ ...facts, frozenDays: ['2026-12-23'] }))?.isBroken).to.equal(false);
        });

        it('pays for the week of a weekly target, and for no other week', async () => {
            const facts = {
                goal: threePerWeek, lastCompletedDate: '2026-12-15', today: '2026-12-22', ownDays: ['2026-12-15'], coveredDays: [],
            };
            expect((await judge({ ...facts, frozenDays: ['2026-12-19'] }))?.isBroken).to.equal(false);
            expect((await again({ ...facts, frozenDays: ['2026-12-21'] }))?.isBroken).to.equal(true);
        });

        it('is recorded and reported like any freeze that saved a streak', async () => {
            await judge({ ...gap, frozenDays: ['2026-12-22'] });
            expect((Store.streaks.recordGraceUsed as sinon.SinonStub).calledOnce).to.equal(true);
            expect(sentBody).to.include({ graceDaysConsumed: 1, streakSavedByFreeze: 8 });
        });

        it('is settled before the check-in judges the gap', async () => {
            stubFacts({ ...gap, freezes: 1 });
            const yesterday = '2026-12-22';
            const frozen = new Set<string>();
            (Store.userDailyStreaks.getOrCreate as sinon.SinonStub).resolves({
                currentStreak: 8,
                longestStreak: 8,
                consecutivePerfectWeeks: 0,
                lastResetFromStreak: 0,
                lastEvaluatedDate: '2026-12-21',
                lastUpheldDate: '2026-12-21',
            });
            sinon.stub(Store.habitCheckins, 'getCompletedLocalDates').resolves(new Set());
            sinon.stub(Store.habitCheckins, 'getCompletedHabitLocalDates').resolves([]);
            sinon.stub(Store.userHabits, 'getActiveCadencesByUser').resolves([{
                habitGoalId: GOAL_ID, ...daily, startedAt: new Date(`${STARTED}T12:00:00Z`),
            }] as any);
            sinon.stub(Store.streaks, 'getByUserId').callsFake(async () => [await Store.streaks.getById('streak-1')] as any);
            // Whether the habit can spare the freeze (#3859)
            sinon.stub(Store.habitPauses, 'getOverlappingForPairs').resolves([]);
            sinon.stub(Store.dailyStreakDays, 'getFrozenForUsers').resolves([]);
            sinon.stub(Store.dailyStreakDays, 'getMovedFreezes').resolves([]);
            sinon.stub(Store.pacts, 'getCoveringByUserHabitPairs').resolves({});
            sinon.stub(Store.pactStreakDays, 'getCreditedDatesByPact').resolves({});
            sinon.stub(Store.users, 'findUsers').resolves([{ id: USER_ID, accessLevels: [] }] as any);
            sinon.stub(Store.dailyStreakDays, 'getRange').resolves([{ localDate: '2026-12-21', status: 'upheld', streakAfter: 8 }] as any);
            const settle = sinon.stub(Store.dailyStreakDays, 'settle').callsFake(async (_userId, { basedOn, days, state }) => {
                (days || []).filter((day) => day.status === 'frozen').forEach((day) => frozen.add(day.localDate));
                return { ...basedOn, ...state } as any;
            });
            (Store.dailyStreakDays.getDatesFrozenByHabit as sinon.SinonStub).callsFake(async () => frozen);

            await createCheckin({
                headers: { 'x-userid': USER_ID, 'x-localecode': 'en-us', 'x-brand-variation': BrandVariations.HABITS },
                body: { habitGoalId: GOAL_ID, status: 'completed', scheduledDate: gap.today },
            } as any, { status: () => ({ send: (payload: any) => { sentBody = payload; } }) } as any, (() => undefined) as any);

            expect([...frozen]).to.deep.equal([yesterday]);
            expect([...(settle.firstCall.args[1].freezesBorrowed || [])], 'freezes the daily streak spent').to.deep.equal([['streak-1', 1]]);
            expect(useGraceDay.called, 'spent a second freeze on the same day').to.equal(false);
            expect(resetStreak.called).to.equal(false);
            expect(sentBody.graceDaysConsumed).to.equal(1);
        });

        it('leaves nothing to warn about in a week it has paid for', async () => {
            const facts = {
                goal: threePerWeek,
                lastCompletedDate: '2026-12-20',
                today: '2026-12-27',
                ownDays: ['2026-12-14', '2026-12-16', '2026-12-20'],
                coveredDays: [],
            };
            const read = async (frozenDays: string[]) => {
                clock?.restore();
                sinon.restore();
                const streak = stubFacts({ ...facts, frozenDays });
                const live = (await loadLiveStreaks([streak], () => facts.today)).get(streak);
                const nudge = await loadNudgeStreak({
                    streak,
                    cadence: getCadence(facts.goal),
                    effectiveFrom: null,
                    warnableFrom: getWarnableFrom(getCadence(facts.goal), null, STARTED),
                    today: facts.today,
                    completionsEarlierThisWeek: 0,
                });
                return { risk: live?.risk, isSafe: nudge.isStreakSafeToday, isRequired: nudge.isRequiredToday };
            };
            expect(await read([])).to.deep.equal({ risk: 'critical', isSafe: false, isRequired: true });
            // The daily streak still needs today.
            expect(await read(['2026-12-26'])).to.deep.equal({ risk: 'safe', isSafe: true, isRequired: true });
        });
    });

    describe('a Plus member\'s weekly freeze (#3805)', () => {
        // One day missed, no freeze left.
        const gap = {
            goal: daily, lastCompletedDate: '2026-12-21', today: '2026-12-23', coveredDays: [],
        };

        it('counts when it is due', async () => {
            expect(await judge({ ...gap, isPlus: true })).to.include({ isBroken: false, missedPeriods: 1 });
        });

        it('goes by the account, not by a login token from before the purchase or the lapse', async () => {
            expect((await judge({ ...gap, isPlus: true, isPlusInToken: false }))?.isBroken).to.equal(false);
            clock?.restore();
            sinon.restore();
            expect((await judge({ ...gap, isPlus: false, isPlusInToken: true }))?.isBroken).to.equal(true);
        });

        it('does the same for a weekly target closed on Sunday and seen on Monday', async () => {
            expect((await judge({
                goal: threePerWeek,
                lastCompletedDate: '2026-12-20',
                today: '2026-12-21',
                coveredDays: [],
                isPlus: true,
                isPlusInToken: false,
            }))?.isBroken).to.equal(false);
        });

        it('does not count again within the week, or without Plus', async () => {
            expect((await judge({ ...gap, isPlus: true, shieldRefilledAt: new Date('2026-12-20T12:00:00Z') }))?.isBroken).to.equal(true);
            clock?.restore();
            sinon.restore();
            expect((await judge(gap))?.isBroken).to.equal(true);
        });

        it('does not save a longer gap', async () => {
            expect((await judge({ ...gap, today: '2026-12-24', isPlus: true }))?.isBroken).to.equal(true);
        });
    });

    [
        { name: 'a daily habit checked in today', goal: daily, lastCompletedDate: '2026-12-23' },
        { name: 'a 3x per week habit checked in this week', goal: threePerWeek, lastCompletedDate: '2026-12-22' },
        {
            name: 'a once a week habit checked in last week',
            goal: { frequencyType: 'weekly', frequencyCount: 1 },
            lastCompletedDate: '2026-12-15',
        },
    ].forEach(({ name, goal, lastCompletedDate }) => it(`costs no extra reads for ${name}`, async () => {
        const streak = stubFacts({
            goal, lastCompletedDate, today: '2026-12-23', coveredDays: [], isPlus: true,
        });
        await loadLiveStreaks([streak], () => '2026-12-23');
        await liveStreakCountForNudge(streak, getCadence(goal), null, '2026-12-23');
        [
            Store.pacts.getCoveringByUserAndHabitGoal,
            Store.pactStreakDays.getCreditedDatesForPacts,
            Store.habitCheckins.getByUserAndDateRange,
            Store.habitPauses.getOverlapping,
            Store.userHabits.getByUserAndHabit,
            Store.users.findUser,
        ].forEach((read) => expect((read as sinon.SinonStub).called).to.equal(false));
    }));

    it('costs the dashboard no extra reads for a daily habit checked in yesterday', async () => {
        const streak = stubFacts({
            goal: daily, lastCompletedDate: '2026-12-22', today: '2026-12-23', coveredDays: [], isPlus: true,
        });
        expect(await liveStreakCountForNudge(streak, getCadence(daily), null, '2026-12-23')).to.equal(8);
        expect((Store.pacts.getCoveringByUserAndHabitGoal as sinon.SinonStub).called).to.equal(false);
        expect((Store.users.findUser as sinon.SinonStub).called).to.equal(false);
    });

    describe('the warning on a day the pact has won (#3815)', () => {
        const riskOf = async (facts: IFacts) => {
            const streak = stubFacts(facts);
            return (await loadLiveStreaks([streak], () => facts.today)).get(streak)?.risk;
        };
        const reset = () => {
            clock?.restore();
            sinon.restore();
        };

        it('is safe for a daily habit, and critical without the pact\'s day', async () => {
            const facts = { goal: daily, lastCompletedDate: '2026-12-22', today: '2026-12-23' };
            expect(await riskOf({ ...facts, coveredDays: ['2026-12-23'] })).to.equal('safe');
            reset();
            expect(await riskOf({ ...facts, coveredDays: [] })).to.equal('critical');
        });

        it('is safe for weekly targets on a Sunday', async () => {
            const sunday = { lastCompletedDate: '2026-12-19', today: '2026-12-27' };
            const once = { goal: { frequencyType: 'weekly', frequencyCount: 1 }, ...sunday };
            expect(await riskOf({ ...once, coveredDays: ['2026-12-27'] })).to.equal('safe');
            reset();
            expect(await riskOf({ ...once, coveredDays: [] })).to.equal('critical');
            reset();
            const thrice = { goal: threePerWeek, ...sunday, ownDays: ['2026-12-14', '2026-12-15', '2026-12-19'] };
            expect(await riskOf({ ...thrice, coveredDays: ['2026-12-23', '2026-12-25', '2026-12-27'] })).to.equal('safe');
            reset();
            expect(await riskOf({ ...thrice, coveredDays: ['2026-12-23', '2026-12-25'] })).to.equal('critical');
        });

        it('keeps the warning when the pact\'s days can\'t be read', async () => {
            const streak = stubFacts({
                goal: daily, lastCompletedDate: '2026-12-22', today: '2026-12-23', coveredDays: ['2026-12-23'],
            });
            (Store.pactStreakDays.getCreditedDatesForPacts as sinon.SinonStub).rejects(new Error('db down'));
            expect((await loadLiveStreaks([streak], () => '2026-12-23')).get(streak)?.risk).to.equal('critical');
        });

        it('counts a Plus member\'s due freeze (#3807)', async () => {
            const facts = {
                goal: daily, lastCompletedDate: '2026-12-22', today: '2026-12-23', coveredDays: [], isPlus: true,
            };
            expect(await riskOf(facts)).to.equal('at_risk');
            reset();
            expect(await riskOf({ ...facts, shieldRefilledAt: new Date('2026-12-20T12:00:00Z') })).to.equal('critical');
        });
    });

    describe('what a reminder says', () => {
        const nudgeFor = (facts: IFacts, { arrivesOn, failing }: { arrivesOn?: string; failing?: () => sinon.SinonStub } = {}) => {
            const streak = stubFacts(facts);
            failing?.().rejects(new Error('db down'));
            const cadence = getCadence(facts.goal);
            const thisWeek = (facts.ownDays || [facts.lastCompletedDate]).filter((day) => day >= '2026-12-21' && day < facts.today);
            return loadNudgeStreak({
                streak,
                cadence,
                effectiveFrom: null,
                warnableFrom: getWarnableFrom(cadence, null, STARTED),
                today: facts.today,
                completionsEarlierThisWeek: thisWeek.length,
                getArrivalDate: arrivesOn ? async () => arrivesOn : undefined,
            });
        };
        const oneMissed = {
            goal: daily, lastCompletedDate: '2026-12-21', today: '2026-12-23', coveredDays: [],
        };

        it('leaves out the freeze a missed day already needs (#3807)', async () => {
            expect(await nudgeFor({ ...oneMissed, freezes: 1 })).to.include({ streakCount: 8, freezesRemaining: 0 });
            clock?.restore();
            sinon.restore();
            expect(await nudgeFor({ ...oneMissed, freezes: 2 })).to.include({ streakCount: 8, freezesRemaining: 1 });
        });

        it('counts a Plus member\'s due freeze, for a daily habit and a weekly target (#3807)', async () => {
            expect(await nudgeFor({ ...oneMissed, freezes: 1, isPlus: true })).to.include({ freezesRemaining: 1 });
            clock?.restore();
            sinon.restore();
            expect(await nudgeFor({ ...oneMissed, lastCompletedDate: '2026-12-22', isPlus: true })).to.include({ freezesRemaining: 1 });
            clock?.restore();
            sinon.restore();
            expect(await nudgeFor({
                goal: threePerWeek, lastCompletedDate: '2026-12-22', today: '2026-12-26', coveredDays: [], isPlus: true,
            })).to.include({ freezesRemaining: 1, isRequiredToday: true });
        });

        it('calls nothing at risk for a daily habit on a day the pact has won (#3815)', async () => {
            const yesterday = { ...oneMissed, lastCompletedDate: '2026-12-22' };
            expect(await nudgeFor({ ...yesterday, coveredDays: ['2026-12-23'] })).to.include({
                streakCount: 8, isStreakSafeToday: true, isRequiredToday: false,
            });
            clock?.restore();
            sinon.restore();
            // An earlier missed day still needs its freeze, but skipping today costs nothing more.
            expect(await nudgeFor({ ...oneMissed, freezes: 1, coveredDays: ['2026-12-23'] })).to.include({
                freezesRemaining: 0, isStreakSafeToday: true,
            });
            clock?.restore();
            sinon.restore();
            expect(await nudgeFor(yesterday)).to.include({ isStreakSafeToday: false, isRequiredToday: true });
        });

        it('adds the pact\'s days to a weekly target, without counting a shared day twice (#3815)', async () => {
            // Saturday 26 December, 3x per week, one check-in on Tuesday: both days left are needed.
            const saturday = { goal: threePerWeek, lastCompletedDate: '2026-12-22', today: '2026-12-26' };
            const cases: [string[], Record<string, any>][] = [
                [['2026-12-26'], { isStreakSafeToday: true, isRequiredToday: false }],
                [['2026-12-23', '2026-12-24'], { isStreakSafeToday: true, isRequiredToday: false }],
                // Two of three: Sunday could still do it, so tonight isn't the last chance.
                [['2026-12-23'], { isStreakSafeToday: false, isRequiredToday: false }],
                [['2026-12-22'], { isStreakSafeToday: false, isRequiredToday: true }],
            ];
            // eslint-disable-next-line no-restricted-syntax
            for (const [coveredDays, expected] of cases) {
                // The week's numbers stay the person's own.
                // eslint-disable-next-line no-await-in-loop
                expect(await nudgeFor({ ...saturday, coveredDays }), coveredDays.join()).to.include({ ...expected, weekDone: 1, weekTarget: 3 });
                clock?.restore();
                sinon.restore();
            }
        });

        it('calls nothing at risk on a pact\'s last days either, whose won days go on counting (#3832)', async () => {
            const won = { ...oneMissed, lastCompletedDate: '2026-12-22', coveredDays: ['2026-12-23'] };
            expect(await nudgeFor({ ...won, hasPactEnded: true })).to.include({ isStreakSafeToday: true, isRequiredToday: false });
            clock?.restore();
            sinon.restore();
            expect(await nudgeFor({
                goal: threePerWeek, lastCompletedDate: '2026-12-22', today: '2026-12-26', coveredDays: ['2026-12-26'], hasPactEnded: true,
            })).to.include({ isStreakSafeToday: true, isRequiredToday: false });
            clock?.restore();
            sinon.restore();
            expect(await nudgeFor({
                goal: daily, lastCompletedDate: '2026-12-21', today: '2026-12-23', coveredDays: ['2026-12-22'], freezes: 1, hasPactEnded: true,
            })).to.include({ streakCount: 8, freezesRemaining: 1 });
        });

        it('keeps the warning when the push arrives on a later day than the one the pact won', async () => {
            const won = { ...oneMissed, lastCompletedDate: '2026-12-22', coveredDays: ['2026-12-23'] };
            expect(await nudgeFor(won, { arrivesOn: '2026-12-24' })).to.include({ isStreakSafeToday: false, isRequiredToday: true });
            clock?.restore();
            sinon.restore();
            expect(await nudgeFor(won, { arrivesOn: '2026-12-23' })).to.include({ isStreakSafeToday: true });
        });

        it('promises no freeze, and no safety, when a streak that looks broken can\'t be confirmed', async () => {
            const broken = {
                ...oneMissed, lastCompletedDate: '2026-12-19', freezes: 1, coveredDays: ['2026-12-23'],
            };
            expect(await nudgeFor(broken, { failing: () => Store.pacts.getCoveringByUserAndHabitGoal as sinon.SinonStub }))
                .to.include({ streakCount: 8, freezesRemaining: undefined, isStreakSafeToday: false });
            clock?.restore();
            sinon.restore();
            expect(await nudgeFor(broken, { failing: () => Store.users.findUser as sinon.SinonStub }))
                .to.include({ streakCount: 8, freezesRemaining: undefined, isStreakSafeToday: false });
        });

        it('still names no streak once it is broken', async () => {
            expect(await nudgeFor(oneMissed)).to.include({ streakCount: 0, freezesRemaining: 0 });
        });
    });

    it('keeps the stored streak when the covered days can\'t be read', async () => {
        const streak = stubFacts({
            goal: daily, lastCompletedDate: '2026-12-21', today: '2026-12-24', coveredDays: [],
        });
        (Store.pactStreakDays.getCreditedDatesForPacts as sinon.SinonStub).rejects(new Error('db down'));
        const live = (await loadLiveStreaks([streak], () => '2026-12-24')).get(streak);
        expect(live).to.include({ liveStreak: 8, isBroken: false });
    });
});
