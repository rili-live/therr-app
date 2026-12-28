import { expect } from 'chai';
import sinon from 'sinon';
import Store from '../../src/store';
import { loadLiveStreaks } from '../../src/handlers/helpers/liveStreakRead';
import { addDays } from '../../src/utilities/dailyStreak';
import {
    countMissedPeriods, describeWeekProgress, expandExcusedDates, getCadence, getStreakJudgedFrom, getWarnableFrom, isStreakSafeOn,
} from '../../src/utilities/habitCadence';

/**
 * "Your streak is at risk" may only be said on a day whose miss `countMissedPeriods` would count
 * (#3799). Each case asks both: is the day called safe, and does the verdict let it go?
 */

// 2026-12-28 is a Monday.
const MON = '2026-12-28';
const TUE = '2026-12-29';
const WED = '2026-12-30';
const THU = '2026-12-31';
const SUN = '2027-01-03';
const NEXT_MON = '2027-01-04';
const LAST_SUN = '2026-12-27';
const STARTED = '2026-11-02';

const fivePerWeek = getCadence({ frequencyType: 'weekly', frequencyCount: 5 });
const daily = getCadence({ frequencyType: 'daily' });

describe('Days on which a streak can\'t be lost (#3799)', () => {
    afterEach(() => sinon.restore());

    describe('a weekly habit after a pause', () => {
        // Checked in up to last Sunday, then nothing. Paused on `from`, back on `until`.
        const missedThisWeek = (from: string, until: string) => countMissedPeriods(fivePerWeek, {
            lastCompletedDate: LAST_SUN,
            throughDate: NEXT_MON,
            completedDates: ['2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24', LAST_SUN],
            effectiveFrom: getStreakJudgedFrom(fivePerWeek, null, STARTED),
            excusedDates: expandExcusedDates([{ from, until }], '2026-12-21', NEXT_MON),
        });
        const isSafe = (day: string, resumedOn: string) => isStreakSafeOn(fivePerWeek, day, getWarnableFrom(fivePerWeek, null, STARTED, resumedOn));

        it('agrees with the verdict for every day the pause could have ended on', () => {
            for (let i = 0; i < 7; i += 1) {
                const resumedOn = addDays(MON, i);
                const expected = missedThisWeek('2026-12-25', resumedOn) === 0;
                expect(isSafe(SUN, resumedOn), `resumed on ${resumedOn}`).to.equal(expected);
                // Back on Monday means no paused day this week, so it is judged like any other.
                expect(expected).to.equal(resumedOn !== MON);
            }
        });

        it('is over the week after', () => {
            expect(isSafe(NEXT_MON, WED)).to.equal(false);
        });

        it('still asks for the days, without calling them required', () => {
            const progress = (resumedOn: string | null) => describeWeekProgress(
                fivePerWeek,
                THU,
                0,
                getWarnableFrom(fivePerWeek, null, STARTED, resumedOn),
            );
            expect(progress(WED)).to.include({ isRequiredToday: false, urgency: 'soon' });
            expect(progress(null)).to.include({ isRequiredToday: true, urgency: 'required' });
        });
    });

    describe('the day the cadence changed', () => {
        // Checked in every day up to `changedOn`, not on it, and again two days later.
        const missed = (cadence: typeof daily, lastCompletedDate: string, changedOn: string, throughDate: string) => countMissedPeriods(cadence, {
            lastCompletedDate, throughDate, effectiveFrom: getStreakJudgedFrom(cadence, changedOn, STARTED),
        });

        it('is safe for a habit that became daily, and the next day is not', () => {
            const warnableFrom = getWarnableFrom(daily, WED, STARTED);

            expect(missed(daily, TUE, WED, THU)).to.equal(0);
            expect(isStreakSafeOn(daily, WED, warnableFrom)).to.equal(true);
            expect(describeWeekProgress(daily, WED, 1, warnableFrom)).to.include({ isRequiredToday: false, urgency: 'flexible' });

            expect(missed(daily, TUE, WED, '2027-01-01')).to.equal(1);
            expect(isStreakSafeOn(daily, THU, warnableFrom)).to.equal(false);
            expect(describeWeekProgress(daily, THU, 1, warnableFrom)).to.include({ isRequiredToday: true, urgency: 'required' });
        });

        it('is safe for a habit that got fixed weekdays', () => {
            const monWedFri = getCadence({ targetDaysOfWeek: [1, 3, 5] });

            expect(missed(monWedFri, TUE, WED, THU)).to.equal(0);
            expect(isStreakSafeOn(monWedFri, WED, getWarnableFrom(monWedFri, WED, STARTED))).to.equal(true);
        });

        it('covers the evening west of UTC, when the change is stamped with tomorrow', () => {
            expect(missed(daily, MON, WED, THU)).to.equal(0);
            expect(isStreakSafeOn(daily, TUE, getWarnableFrom(daily, WED, STARTED))).to.equal(true);
        });
    });

    it('does not let a day-by-day habit off after a pause: the days since it are judged', () => {
        expect(countMissedPeriods(daily, {
            lastCompletedDate: MON, throughDate: THU, excusedDates: expandExcusedDates([{ from: TUE, until: WED }], MON, THU),
        })).to.equal(1);
        expect(isStreakSafeOn(daily, WED, getWarnableFrom(daily, null, STARTED, WED))).to.equal(false);
    });

    it('never warns about a habit without a change or a pause any less', () => {
        expect(isStreakSafeOn(daily, WED, getWarnableFrom(daily, null, STARTED))).to.equal(false);
        expect(isStreakSafeOn(fivePerWeek, THU, getWarnableFrom(fivePerWeek, null, STARTED, null))).to.equal(false);
    });

    describe('the streak badge on the Sunday that closes the week', () => {
        const read = async (pauses: any[] | Error, frequencyCount = 1) => {
            const streak = {
                userId: 'user-1',
                habitGoalId: 'goal-1',
                currentStreak: 8,
                isActive: true,
                lastCompletedDate: LAST_SUN,
                currentStreakStartDate: STARTED,
                gracePeriodDays: 0,
                graceDaysUsed: 0,
                shieldRefilledAt: new Date(),
            };
            sinon.stub(Store.pacts, 'getActiveByUserAndHabitGoal').resolves([] as any);
            sinon.stub(Store.pacts, 'getCoveringByUserAndHabitGoal').resolves([] as any);
            sinon.stub(Store.habitGoals, 'getByIds').resolves([{ id: 'goal-1', frequencyType: 'weekly', frequencyCount }] as any);
            const getOverlapping = sinon.stub(Store.habitPauses, 'getOverlapping');
            sinon.stub(Store.dailyStreakDays, 'getDatesFrozenByHabit').resolves(new Set<string>());
            if (pauses instanceof Error) {
                getOverlapping.rejects(pauses);
            } else {
                getOverlapping.resolves(pauses);
            }
            sinon.stub(Store.habitCheckins, 'getByUserAndDateRange').resolves([{ scheduledDate: LAST_SUN, status: 'completed' }] as any);
            sinon.stub(Store.userHabits, 'getByUserAndHabit').resolves({ id: 'uh-1', startedAt: new Date(`${STARTED}T12:00:00Z`) } as any);
            sinon.stub(Store.users, 'getUserById').resolves([{ id: 'user-1', settingsTimezone: 'UTC' }] as any);
            return (await loadLiveStreaks([streak], () => SUN)).get(streak);
        };

        it('is not critical when part of the week was paused', async () => {
            const live = await read([{ habitGoalId: 'goal-1', pausedOn: MON, resumedOn: WED }]);
            expect(live).to.include({ liveStreak: 8, risk: 'safe' });
        });

        it('still is when none of it was', async () => {
            expect(await read([])).to.include({ liveStreak: 8, risk: 'critical' });
        });

        it('keeps the warning when the pauses can\'t be read', async () => {
            expect(await read(new Error('db down'))).to.include({ liveStreak: 8, risk: 'critical' });
        });

        it('judges last week on what was done in it, as the next check-in will (#3805)', async () => {
            // One check-in against five, and no pact that covered the rest.
            expect(await read([], 5)).to.include({ liveStreak: 0, isBroken: true });
        });
    });
});
