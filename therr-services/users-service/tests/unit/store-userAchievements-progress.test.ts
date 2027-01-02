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

    const commonProps = { userId: 'user-1', achievementClass: 'dailyStreak', achievementTier: '1_2' };

    const setUp = (rows: any[] = []) => {
        const client = {
            query: sinon.stub().callsFake(async (sql: string) => ({ rows: sql.startsWith('select') ? rows : [] })),
            on: sinon.stub(),
            removeListener: sinon.stub(),
            release: sinon.stub(),
        };
        const store = new UserAchievementsStore({ write: { connect: async () => client } } as any);
        return { client, store };
    };

    const apply = async (progress: number, ...rows: any[]) => {
        const { store } = setUp(rows);
        const create = sinon.stub(store, 'create').resolves([]);
        const update = sinon.stub(store, 'update').resolves([]);
        const { priorInProgressCount } = await store.updateAndCreateConsecutive('habits' as any, commonProps, progress, rungs);
        return {
            created: (create.firstCall.args[1] as any[]).map((row) => [row.achievementId, row.progressCount, !!row.completedAt]),
            updatedId: update.firstCall?.args[1],
            updated: update.firstCall?.args[2],
            priorInProgressCount,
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

    // Awards that overlapped before #3922 left two rows for one rung.
    it('continues from the twin that is furthest along', async () => {
        const row = (id: string, progressCount: number, completedAt: Date | null = null) => ({
            id, achievementId: 'dailyStreak_1_2_1', progressCount, completedAt,
        });

        expect((await apply(1, row('a', 1), row('b', 2))).updatedId).to.equal('b');
        expect((await apply(1, row('b', 2), row('a', 1))).priorInProgressCount).to.equal(2);

        const finished = await apply(1, row('done', 4, new Date()), row('open', 3));
        expect(finished.updated).to.equal(undefined);
        expect(finished.created).to.deep.equal([]);
        expect(finished.priorInProgressCount).to.equal(0);
    });

    it('locks before it reads, and commits', async () => {
        const { client, store } = setUp();
        await store.updateAndCreateConsecutive('habits' as any, commonProps, 1, rungs);

        const statements = client.query.getCalls().map((call) => call.args[0].split(' ')[0]);
        expect(statements).to.deep.equal(['BEGIN', 'SELECT', 'select', 'insert', 'COMMIT']);
        expect(client.query.secondCall.args[1]).to.deep.equal(['userAchievements:habits:user-1:dailyStreak:1_2']);
        expect(client.release.calledOnceWithExactly(undefined)).to.equal(true);
    });

    it('rolls back and frees the connection when a write fails', async () => {
        const { client, store } = setUp();
        sinon.stub(store, 'create').rejects(new Error('insert failed'));

        const error = await store.updateAndCreateConsecutive('habits' as any, commonProps, 1, rungs).catch((err) => err);

        expect(error.message).to.equal('insert failed');
        expect(client.query.lastCall.args[0]).to.equal('ROLLBACK');
        expect(client.release.calledOnce).to.equal(true);
    });
});
