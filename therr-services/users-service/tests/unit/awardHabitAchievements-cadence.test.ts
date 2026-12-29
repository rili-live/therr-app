import { expect } from 'chai';
import sinon from 'sinon';
import Store from '../../src/store';
import { scanMultiHabitConsistency } from '../../src/handlers/helpers/awardHabitAchievements';

/**
 * `consistency_1_2` — Two At Once / Triple Threat / All Things at Once — is the achievement for
 * keeping several habits going simultaneously.
 *
 * It used to require 7 completions in the trailing 7-day window per habit, which a habit on any
 * cadence below daily can never reach. So a user tracking three habits at "4x per week" and
 * keeping every one of them was permanently ineligible for the achievement about exactly that.
 * A habit is now judged against what its own cadence asked for over the window.
 */

const HEADERS = { 'x-userid': 'user-1', 'x-brand-variation': 'habits' } as any;
const USER_ID = 'user-1';
// A Sunday, so the trailing 7-day window is one whole Monday–Sunday week.
const AS_OF = '2026-09-20';

describe('scanMultiHabitConsistency — cadence', () => {
    let achievementCalls: any[];

    beforeEach(() => {
        achievementCalls = [];
        sinon.stub(Store.userAchievements, 'updateAndCreateConsecutive').callsFake((...args: any[]) => {
            achievementCalls.push(args);
            // The real shape: downstream reduces over both lists to value the XP award.
            return Promise.resolve({ created: [], updated: [] } as any);
        });
    });

    afterEach(() => sinon.restore());

    /** Two habits on the given cadence, each with `completions` completed days in the window. */
    const stubHabits = (goal: Record<string, any>, completions: number) => {
        sinon.stub(Store.habitGoals, 'getByUserId').resolves([
            { id: 'goal-1', ...goal },
            { id: 'goal-2', ...goal },
        ] as any);
        sinon.stub(Store.habitCheckins, 'getCompletedCountForPeriod').resolves(completions as any);
    };

    it('credits two habits kept perfectly on a 4x/week cadence', async () => {
        // Four of four, twice. Under the old fixed threshold of 7 this counted as zero perfect
        // habits and awarded nothing.
        stubHabits({ frequencyType: 'weekly', frequencyCount: 4 }, 4);

        await scanMultiHabitConsistency(HEADERS, USER_ID, AS_OF);

        expect(achievementCalls.length).to.be.greaterThan(0);
    });

    it('does not credit a 4x/week habit that fell short of its own target', async () => {
        stubHabits({ frequencyType: 'weekly', frequencyCount: 4 }, 3);

        await scanMultiHabitConsistency(HEADERS, USER_ID, AS_OF);

        expect(achievementCalls.length).to.equal(0);
    });

    it('still requires all seven days of a daily habit', async () => {
        // The regression that matters: a daily habit's bar is unchanged.
        stubHabits({ frequencyType: 'daily' }, 6);

        await scanMultiHabitConsistency(HEADERS, USER_ID, AS_OF);

        expect(achievementCalls.length).to.equal(0);
    });

    it('credits a daily habit that covered every day', async () => {
        stubHabits({ frequencyType: 'daily' }, 7);

        await scanMultiHabitConsistency(HEADERS, USER_ID, AS_OF);

        expect(achievementCalls.length).to.be.greaterThan(0);
    });

    it('holds a fixed weekday schedule to its scheduled days only', async () => {
        // Mon/Wed/Fri is three days in the window, not seven.
        stubHabits({ frequencyType: 'custom', targetDaysOfWeek: [1, 3, 5] }, 3);

        await scanMultiHabitConsistency(HEADERS, USER_ID, AS_OF);

        expect(achievementCalls.length).to.be.greaterThan(0);
    });

    it('awards nothing when the user tracks fewer than two habits', async () => {
        sinon.stub(Store.habitGoals, 'getByUserId').resolves([{ id: 'goal-1', frequencyType: 'daily' }] as any);

        await scanMultiHabitConsistency(HEADERS, USER_ID, AS_OF);

        expect(achievementCalls.length).to.equal(0);
    });
});

// Every check-in reports the same number of perfect habits again. That number used to be added as
// progress each time, so two habits went on to earn "Triple Threat" (#3920).
describe('scanMultiHabitConsistency — repeated check-ins', () => {
    const TWO = 'consistency_1_2';
    const THREE = 'consistency_1_2_1';
    const FIVE = 'consistency_1_2_2';
    let rows: any[];
    let incrementPoints: sinon.SinonStub;

    /** The real rung logic in the store, over an in-memory table. */
    beforeEach(() => {
        rows = [];
        sinon.stub((Store.userAchievements as any).db.write, 'connect').resolves({
            query: async (sql: string) => ({ rows: sql.startsWith('select') ? rows.map((row) => ({ ...row })) : [] }),
            on: () => undefined,
            removeListener: () => undefined,
            release: () => undefined,
        });
        sinon.stub(Store.userAchievements, 'create').callsFake((brand: any, created: any[]) => {
            const stored = created.map((row, index) => ({ ...row, id: `row-${rows.length + index}` }));
            rows.push(...stored);
            return Promise.resolve(stored);
        });
        sinon.stub(Store.userAchievements, 'update').callsFake((brand: any, id: string, params: any) => {
            const row = rows.find((candidate) => candidate.id === id);
            Object.assign(row, params);
            return Promise.resolve([{ ...row }]);
        });
        incrementPoints = sinon.stub(Store.userLeaderboardScores, 'incrementPoints').resolves([] as any);
    });

    afterEach(() => sinon.restore());

    const checkIn = async (perfectHabits: number, times = 1) => {
        (Store.habitGoals.getByUserId as any).restore?.();
        (Store.habitCheckins.getCompletedCountForPeriod as any).restore?.();
        sinon.stub(Store.habitGoals, 'getByUserId').resolves(
            Array.from({ length: perfectHabits }, (_, index) => ({ id: `goal-${index}`, frequencyType: 'daily' })) as any,
        );
        sinon.stub(Store.habitCheckins, 'getCompletedCountForPeriod').resolves(7 as any);
        for (let i = 0; i < times; i += 1) {
            // eslint-disable-next-line no-await-in-loop
            await scanMultiHabitConsistency(HEADERS, USER_ID, AS_OF);
        }
    };
    const summary = () => rows.map((row) => [row.achievementId, row.progressCount, !!row.completedAt]);

    it('two habits complete "Two At Once" and never touch "Triple Threat"', async () => {
        await checkIn(2, 5);

        expect(summary()).to.deep.equal([[TWO, 2, true]]);
        expect(incrementPoints.callCount, 'XP is paid once').to.equal(1);
    });

    it('three habits complete "Triple Threat", and later check-ins add nothing', async () => {
        await checkIn(3, 4);

        expect(summary()).to.deep.equal([[TWO, 2, true], [THREE, 3, true]]);
    });

    it('four habits count as three', async () => {
        await checkIn(4, 3);

        expect(summary()).to.deep.equal([[TWO, 2, true], [THREE, 3, true]]);
    });

    it('five habits complete "All Things at Once" on the first check-in', async () => {
        await checkIn(5);
        expect(summary()).to.deep.equal([[TWO, 2, true], [THREE, 3, true], [FIVE, 5, true]]);

        await checkIn(5, 3);
        expect(summary()).to.deep.equal([[TWO, 2, true], [THREE, 3, true], [FIVE, 5, true]]);
    });

    it('climbs one rung at a time as habits are added', async () => {
        await checkIn(2, 2);
        expect(summary()).to.deep.equal([[TWO, 2, true]]);

        await checkIn(3, 2);
        await checkIn(2, 2);
        expect(summary()).to.deep.equal([[TWO, 2, true], [THREE, 3, true]]);

        await checkIn(5, 2);

        expect(summary()).to.deep.equal([[TWO, 2, true], [THREE, 3, true], [FIVE, 5, true]]);
    });

    it('leaves progress the old bug added alone until the habits are really there', async () => {
        rows = [
            {
                id: 'old-1', achievementId: TWO, progressCount: 2, completedAt: new Date(),
            },
            { id: 'old-2', achievementId: THREE, progressCount: 2 },
        ];

        await checkIn(2, 3);
        expect(summary()).to.deep.equal([[TWO, 2, true], [THREE, 2, false]]);

        await checkIn(3, 2);
        expect(summary()).to.deep.equal([[TWO, 2, true], [THREE, 3, true]]);
    });
});
