import { expect } from 'chai';
import sinon from 'sinon';
import { achievementsByClass } from 'therr-js-utilities/config';
import UserAchievementsStore from '../../src/store/UserAchievementsStore';

// Each finished rung was subtracted twice from the progress that was left, so an award that
// covered more than one rung lost part of it (#3888).
describe('UserAchievementsStore.updateAndCreateConsecutive — progress across rungs', () => {
    const rungs = Object.entries(achievementsByClass.dailyStreak)
        .filter(([, achievement]: any) => achievement.tier === '1_2')
        .map(([id, achievement]: any) => ({ ...achievement, id }));

    const apply = async (progress: number, latest?: any) => {
        const store = new UserAchievementsStore({} as any);
        const create = sinon.stub(store, 'create').resolves([]);
        const update = sinon.stub(store, 'update').resolves([]);
        await store.updateAndCreateConsecutive('habits' as any, {
            userId: 'user-1', achievementClass: 'dailyStreak', achievementTier: '1_2',
        }, progress, rungs, latest);
        return {
            created: (create.firstCall.args[1] as any[]).map((row) => [row.achievementId, row.progressCount, !!row.completedAt]),
            updated: update.firstCall?.args[2],
        };
    };

    it('carries everything a first rung leaves over to the next one', async () => {
        expect((await apply(1)).created).to.deep.equal([['dailyStreak_1_2', 1, true]]);
        expect((await apply(2)).created).to.deep.equal([['dailyStreak_1_2', 1, true], ['dailyStreak_1_2_1', 1, false]]);
        expect((await apply(5)).created).to.deep.equal([['dailyStreak_1_2', 1, true], ['dailyStreak_1_2_1', 4, true]]);
    });

    it('stops at the last rung', async () => {
        expect((await apply(9)).created).to.deep.equal([['dailyStreak_1_2', 1, true], ['dailyStreak_1_2_1', 4, true]]);
    });

    it('adds to a rung in progress without creating another', async () => {
        const { created, updated } = await apply(2, { id: 'row-1', achievementId: 'dailyStreak_1_2_1', progressCount: 2 });

        expect(created).to.deep.equal([]);
        expect(updated.progressCount).to.equal(4);
        expect(updated.completedAt).to.be.an.instanceOf(Date);
    });
});
