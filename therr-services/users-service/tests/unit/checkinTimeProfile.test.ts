import { expect } from 'chai';
import {
    confidenceFromEffectiveDays,
    ICheckinDaySample,
    isLearnedReminderTimeEnabledFor,
    learnCheckinTimeProfile,
    unwrapCheckinMinute,
    weightedQuantile,
} from '../../src/utilities/checkinTimeProfile';
import {
    getLocalParts,
    localTimeToInstant,
    parseTimeOfDay,
    resolveReminderSchedule,
} from '../../src/utilities/localReminderSchedule';

/**
 * Learned reminder times (#3155 Phase 1a,
 * docs/niche-sub-apps/habits/HABITS_LEARNED_REMINDER_TIME_DESIGN.md).
 *
 * Every case passes the deciding instant in, for the same reason as localReminderSchedule.test.ts:
 * DST weeks, the date line and the midnight wrap are only reachable when the clock is an argument.
 */

const CHICAGO = 'America/Chicago';
const MS_PER_DAY = 24 * 60 * 60 * 1000;

const minutes = (hhmm: string): number => parseTimeOfDay(hhmm) as number;

const addDays = (date: string, days: number): string => new Date(Date.parse(`${date}T00:00:00Z`) + days * MS_PER_DAY)
    .toISOString()
    .slice(0, 10);

const instantOn = (timeZone: string, date: string, hhmm: string): Date => {
    const [year, month, day] = date.split('-').map(Number);
    return localTimeToInstant(timeZone, { year, month, day }, minutes(hhmm)) as Date;
};

/**
 * One day-sample `daysAgo` days before `today`. `lastOnNextDay` puts the last check-in on the
 * following calendar day (the late-night spill, or a backdated log when it is after 04:00).
 */
const sample = (
    timeZone: string,
    today: string,
    daysAgo: number,
    first: string,
    last: string = first,
    lastOnNextDay = false,
): ICheckinDaySample => {
    const localDate = addDays(today, -daysAgo);
    return {
        localDate,
        firstCompletedAt: instantOn(timeZone, localDate, first),
        lastCompletedAt: instantOn(timeZone, lastOnNextDay ? addDays(localDate, 1) : localDate, last),
    };
};

const localTime = (timeZone: string, at: Date | null): string => {
    const parts = getLocalParts(timeZone, at as Date);
    if (!parts) throw new Error('expected local parts');
    return `${String(Math.floor(parts.minutesOfDay / 60)).padStart(2, '0')}:${String(parts.minutesOfDay % 60).padStart(2, '0')}`;
};

describe('checkinTimeProfile', () => {
    // 07:00 CDT on a Wednesday in July.
    const now = new Date('2026-07-15T12:00:00.000Z');
    const today = '2026-07-15';

    describe('unwrapCheckinMinute', () => {
        it('reads a same-day check-in as its local minute', () => {
            expect(unwrapCheckinMinute(CHICAGO, today, instantOn(CHICAGO, today, '07:15'))).to.equal(minutes('07:15'));
        });

        it('unwraps a check-in just after midnight onto the previous habit-day', () => {
            const spill = instantOn(CHICAGO, addDays(today, 1), '00:10');
            expect(unwrapCheckinMinute(CHICAGO, today, spill)).to.equal(24 * 60 + 10);
        });

        it('drops a backdated check-in (logged later in the day after the habit-day)', () => {
            const backdated = instantOn(CHICAGO, addDays(today, 1), '10:00');
            expect(unwrapCheckinMinute(CHICAGO, today, backdated)).to.equal(null);
        });
    });

    describe('weightedQuantile and confidence', () => {
        it('takes the smallest value whose cumulative weight reaches the quantile', () => {
            const samples = [
                { minute: 100, weight: 1 },
                { minute: 300, weight: 1 },
                { minute: 200, weight: 2 },
            ];
            expect(weightedQuantile(samples, 0.25)).to.equal(100);
            expect(weightedQuantile(samples, 0.5)).to.equal(200);
            expect(weightedQuantile(samples, 0.85)).to.equal(300);
            expect(weightedQuantile([], 0.5)).to.equal(null);
        });

        it('ramps confidence from 0 at 3 effective days to 1 at 10', () => {
            expect(confidenceFromEffectiveDays(2)).to.equal(0);
            expect(confidenceFromEffectiveDays(3)).to.equal(0);
            expect(confidenceFromEffectiveDays(6.5)).to.equal(0.5);
            expect(confidenceFromEffectiveDays(10)).to.equal(1);
            expect(confidenceFromEffectiveDays(25)).to.equal(1);
        });
    });

    describe('learnCheckinTimeProfile', () => {
        it('learns nothing for a new user (2 days): both slots stay on the default', () => {
            const profile = learnCheckinTimeProfile([
                sample(CHICAGO, today, 0, '06:15'),
                sample(CHICAGO, today, 1, '06:20'),
            ], CHICAGO, now);
            expect(profile.morningMinutes).to.equal(null);
            expect(profile.eveningMinutes).to.equal(null);
            expect(profile.morningConfidence).to.equal(0);
        });

        it('moves an early runner\'s morning before their start and clamps their evening to the window floor', () => {
            const firsts = ['06:10', '06:20', '06:30', '06:40'];
            const days = Array.from({ length: 28 }, (_, daysAgo) => sample(CHICAGO, today, daysAgo, firsts[daysAgo % 4], '06:40'));
            const profile = learnCheckinTimeProfile(days, CHICAGO, now);
            expect(profile.morningConfidence).to.equal(1);
            // P25 of the first check-ins (06:10–06:20) less the 30-minute lead.
            expect(profile.morningMinutes).to.be.within(minutes('05:40'), minutes('05:50'));
            expect(profile.eveningMinutes).to.equal(minutes('16:00'));
        });

        it('reads a night owl\'s after-midnight check-ins as late, not as early morning', () => {
            const days = Array.from({ length: 28 }, (_, daysAgo) => (daysAgo % 4 === 0
                ? sample(CHICAGO, today, daysAgo, '21:30', '00:20', true)
                : sample(CHICAGO, today, daysAgo, '22:00', '23:40')));
            const profile = learnCheckinTimeProfile(days, CHICAGO, now);
            // Morning clamped to the window ceiling (D1: they still get one), evening to 23:00.
            expect(profile.morningMinutes).to.equal(minutes('11:30'));
            expect(profile.eveningMinutes).to.equal(minutes('23:00'));
            expect(profile.sampleDays).to.equal(28);
        });

        it('ignores backdated check-ins entirely', () => {
            const days = Array.from({ length: 14 }, (_, daysAgo) => {
                const localDate = addDays(today, -daysAgo - 1);
                const loggedNextDay = instantOn(CHICAGO, addDays(localDate, 1), '12:00');
                return { localDate, firstCompletedAt: loggedNextDay, lastCompletedAt: loggedNextDay };
            });
            const profile = learnCheckinTimeProfile(days, CHICAGO, now);
            expect(profile.sampleDays).to.equal(0);
            expect(profile.morningMinutes).to.equal(null);
            expect(profile.eveningMinutes).to.equal(null);
        });

        it('ignores days outside the 28-day window and days in the future', () => {
            const days = [
                sample(CHICAGO, today, 30, '06:00'),
                sample(CHICAGO, today, 40, '06:00'),
                sample(CHICAGO, today, -2, '06:00'),
            ];
            expect(learnCheckinTimeProfile(days, CHICAGO, now).sampleDays).to.equal(0);
        });

        it('down-weights check-ins made within the hour after a nudge, so the reminder cannot chase itself', () => {
            const days = Array.from({ length: 5 }, (_, daysAgo) => sample(CHICAGO, today, daysAgo, '08:05'));
            const prompted = days.map((day) => new Date(day.firstCompletedAt.getTime() - 5 * 60 * 1000));

            const unprompted = learnCheckinTimeProfile(days, CHICAGO, now);
            const afterNudges = learnCheckinTimeProfile(days, CHICAGO, now, prompted);

            expect(unprompted.morningConfidence).to.be.greaterThan(0);
            expect(afterNudges.morningConfidence).to.equal(0);
            expect(afterNudges.morningMinutes).to.equal(null);
        });

        it('shrinks a partly-confident inference toward the default', () => {
            // ~6 effective days → confidence about 0.4: 08:00 + 0.4 × (09:30 − 08:00) ≈ 08:35.
            const days = Array.from({ length: 7 }, (_, daysAgo) => sample(CHICAGO, today, daysAgo, '10:00'));
            const profile = learnCheckinTimeProfile(days, CHICAGO, now);
            expect(profile.morningConfidence).to.be.within(0.2, 0.8);
            expect(profile.morningMinutes).to.be.greaterThan(minutes('08:00'));
            expect(profile.morningMinutes).to.be.lessThan(minutes('09:30'));
            expect((profile.morningMinutes as number) % 5).to.equal(0);
        });

        it('halves the morning confidence for a user whose first check-in has no typical time', () => {
            const firsts = ['05:00', '15:00'];
            const days = Array.from({ length: 28 }, (_, daysAgo) => sample(CHICAGO, today, daysAgo, firsts[daysAgo % 2], '16:00'));
            const profile = learnCheckinTimeProfile(days, CHICAGO, now);
            expect(profile.morningConfidence).to.equal(0.5);
            expect(profile.eveningConfidence).to.equal(1);
        });

        it('reads every sample in local time across the November DST change', () => {
            const dstNow = new Date('2026-11-15T13:00:00.000Z'); // 07:00 CST
            const dstToday = '2026-11-15';
            // 28 days straddling 2026-11-01, when Chicago moves from UTC−5 to UTC−6.
            const days = Array.from({ length: 28 }, (_, daysAgo) => sample(CHICAGO, dstToday, daysAgo, '07:00', '20:00'));
            const profile = learnCheckinTimeProfile(days, CHICAGO, dstNow);
            expect(profile.morningMinutes).to.equal(minutes('06:30'));
            expect(profile.eveningMinutes).to.equal(minutes('21:00'));
        });

        it('works on the far side of the date line', () => {
            const auckland = 'Pacific/Auckland';
            const aucklandNow = new Date('2026-07-15T20:00:00.000Z'); // 08:00 NZST on 07-16
            const aucklandToday = '2026-07-16';
            const days = Array.from({ length: 28 }, (_, daysAgo) => sample(auckland, aucklandToday, daysAgo, '10:00', '19:00'));
            const profile = learnCheckinTimeProfile(days, auckland, aucklandNow);
            expect(profile.morningMinutes).to.equal(minutes('09:30'));
            expect(profile.eveningMinutes).to.equal(minutes('20:00'));
        });

        it('splits a bimodal user into an early morning and a late evening', () => {
            const days = Array.from({ length: 28 }, (_, daysAgo) => sample(CHICAGO, today, daysAgo, '06:30', '22:00'));
            const profile = learnCheckinTimeProfile(days, CHICAGO, now);
            expect(profile.morningMinutes).to.equal(minutes('06:00'));
            expect(profile.eveningMinutes).to.equal(minutes('23:00'));
        });
    });

    describe('isLearnedReminderTimeEnabledFor', () => {
        const saved = {
            enabled: process.env.HABIT_LEARNED_REMINDER_TIME_ENABLED,
            percent: process.env.HABIT_LEARNED_REMINDER_TIME_ROLLOUT_PERCENT,
        };
        const restore = (key: string, value: string | undefined) => {
            if (value === undefined) delete process.env[key]; else process.env[key] = value;
        };
        afterEach(() => {
            restore('HABIT_LEARNED_REMINDER_TIME_ENABLED', saved.enabled);
            restore('HABIT_LEARNED_REMINDER_TIME_ROLLOUT_PERCENT', saved.percent);
        });

        it('is off for everyone while the master flag is off', () => {
            delete process.env.HABIT_LEARNED_REMINDER_TIME_ENABLED;
            process.env.HABIT_LEARNED_REMINDER_TIME_ROLLOUT_PERCENT = '100';
            expect(isLearnedReminderTimeEnabledFor('user-a')).to.equal(false);
        });

        it('honours 0% and 100% rollouts, and is stable per user in between', () => {
            process.env.HABIT_LEARNED_REMINDER_TIME_ENABLED = 'true';
            process.env.HABIT_LEARNED_REMINDER_TIME_ROLLOUT_PERCENT = '100';
            expect(isLearnedReminderTimeEnabledFor('user-a')).to.equal(true);
            process.env.HABIT_LEARNED_REMINDER_TIME_ROLLOUT_PERCENT = '0';
            expect(isLearnedReminderTimeEnabledFor('user-a')).to.equal(false);

            process.env.HABIT_LEARNED_REMINDER_TIME_ROLLOUT_PERCENT = '50';
            const ids = Array.from({ length: 400 }, (_, i) => `user-${i}`);
            const treated = ids.filter(isLearnedReminderTimeEnabledFor);
            expect(treated.length).to.be.within(140, 260);
            expect(ids.filter(isLearnedReminderTimeEnabledFor)).to.deep.equal(treated);
        });
    });

    describe('resolveReminderSchedule with learned times', () => {
        // 05:00 CDT — before every morning target, so the slot is honoured rather than "ASAP".
        const earlyRun = new Date('2026-07-15T10:00:00.000Z');
        const base = { settingsTimezone: CHICAGO };

        it('uses a learned morning time in place of the default', () => {
            const schedule = resolveReminderSchedule({ ...base, learnedMorningMinutes: minutes('10:00') }, earlyRun, { jitterMinutes: 0 });
            expect(schedule.morningSource).to.equal('learned');
            expect(localTime(CHICAGO, schedule.morningAt)).to.equal('10:00');
        });

        it('lets an explicit choice beat a learned time', () => {
            const schedule = resolveReminderSchedule({
                ...base,
                settingsPreferredReminderTime: '09:00:00',
                settingsPreferredEveningReminderTime: '20:00:00',
                learnedMorningMinutes: minutes('10:30'),
                learnedEveningMinutes: minutes('22:00'),
            }, earlyRun, { jitterMinutes: 0 });
            expect(schedule.morningSource).to.equal('explicit');
            expect(schedule.eveningSource).to.equal('explicit');
            expect(localTime(CHICAGO, schedule.morningAt)).to.equal('09:00');
            expect(localTime(CHICAGO, schedule.lastChanceAt)).to.equal('20:00');
        });

        it('never delivers a learned morning inside the default quiet hours', () => {
            const schedule = resolveReminderSchedule({ ...base, learnedMorningMinutes: minutes('05:40') }, earlyRun, { jitterMinutes: 15, jitterSeed: 'u1' });
            expect(schedule.morningSource).to.equal('learned');
            expect(getLocalParts(CHICAGO, schedule.morningAt)?.minutesOfDay).to.be.at.least(minutes('08:00'));
        });

        it('honours an early learned morning once the user has set quiet hours that allow it', () => {
            const schedule = resolveReminderSchedule({
                ...base,
                settingsQuietHoursStart: '21:00:00',
                settingsQuietHoursEnd: '05:30:00',
                learnedMorningMinutes: minutes('05:40'),
            }, earlyRun, { jitterMinutes: 0 });
            expect(localTime(CHICAGO, schedule.morningAt)).to.equal('05:40');
        });

        it('never shrinks the default quiet hours for a learned evening (D2)', () => {
            const schedule = resolveReminderSchedule({ ...base, learnedEveningMinutes: minutes('23:00') }, earlyRun, { jitterMinutes: 0 });
            expect(schedule.eveningSource).to.equal('learned');
            // Default quiet hours start 21:30, so the slot is pulled back to 21:00.
            expect(localTime(CHICAGO, schedule.lastChanceAt)).to.equal('21:00');
        });

        it('ignores a learned time outside the slot window', () => {
            const schedule = resolveReminderSchedule({
                ...base,
                learnedMorningMinutes: minutes('03:00'),
                learnedEveningMinutes: minutes('23:59'),
            }, earlyRun, { jitterMinutes: 0 });
            expect(schedule.morningSource).to.equal('default');
            expect(schedule.eveningSource).to.equal('default');
            expect(localTime(CHICAGO, schedule.morningAt)).to.equal('08:00');
        });

        it('reports the default source when nothing was learned', () => {
            const schedule = resolveReminderSchedule(base, earlyRun, { jitterMinutes: 0 });
            expect(schedule.morningSource).to.equal('default');
            expect(schedule.eveningSource).to.equal('default');
        });
    });
});
