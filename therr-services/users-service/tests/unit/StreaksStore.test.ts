import { expect } from 'chai';
import sinon from 'sinon';
import StreaksStore from '../../src/store/StreaksStore';

const buildStore = () => {
    const mockConnection = {
        read: { query: sinon.stub().callsFake(() => Promise.resolve({ rows: [] })) },
        write: { query: sinon.stub().callsFake(() => Promise.resolve({ rows: [{}] })) },
    };

    return { store: new StreaksStore(mockConnection as any), mockConnection };
};

const STREAK_ID = 'streak-1';

/** The params incrementStreak / resetStreak hand to `update`, for a given stored row. */
const updatesFor = async (
    method: 'incrementStreak' | 'resetStreak',
    row: Record<string, any>,
    completionDate = '2026-10-14',
) => {
    const { store } = buildStore();
    sinon.stub(store, 'getById').resolves({ id: STREAK_ID, ...row });
    const update = sinon.stub(store, 'update').resolves({});

    if (method === 'incrementStreak') {
        await store.incrementStreak(STREAK_ID, completionDate);
    } else {
        await store.resetStreak(STREAK_ID);
    }

    return update.firstCall.args[1];
};

describe('StreaksStore', () => {
    afterEach(() => {
        sinon.restore();
    });

    describe('incrementStreak', () => {
        it('re-activates a row that an abandoned pact deactivated', async () => {
            // Nothing else ever sets it back, so without this the habit's freezes, its
            // /streaks/active entry and its at-risk warning stayed off for good.
            const updates = await updatesFor('incrementStreak', {
                currentStreak: 4, longestStreak: 9, currentStreakStartDate: '2026-10-10', isActive: false,
            });

            expect(updates.isActive).to.equal(true);
            expect(updates.currentStreak).to.equal(5);
        });

        it('leaves isActive alone on an already-active row', async () => {
            const updates = await updatesFor('incrementStreak', {
                currentStreak: 4, longestStreak: 9, currentStreakStartDate: '2026-10-10', isActive: true,
            });

            expect(updates).to.not.have.property('isActive');
        });

        it('dates a new record from the run that set it, not from the previous record', async () => {
            // The old guard only wrote longestStreakStartDate when it was empty, so once a later
            // run beat an earlier one the record kept the earlier run's start date.
            const updates = await updatesFor('incrementStreak', {
                currentStreak: 5,
                longestStreak: 5,
                currentStreakStartDate: '2026-10-09',
                longestStreakStartDate: '2026-08-01',
                longestStreakEndDate: '2026-08-05',
                isActive: true,
            }, '2026-10-14');

            expect(updates.longestStreak).to.equal(6);
            expect(updates.longestStreakStartDate).to.equal('2026-10-09');
            expect(updates.longestStreakEndDate).to.equal('2026-10-14');
        });

        it('starts a new run on the completion date, ignoring a stale start date', async () => {
            const updates = await updatesFor('incrementStreak', {
                currentStreak: 0,
                longestStreak: 0,
                currentStreakStartDate: '2026-01-01',
                isActive: true,
            }, '2026-10-14');

            expect(updates.currentStreakStartDate).to.equal('2026-10-14');
            expect(updates.longestStreakStartDate).to.equal('2026-10-14');
        });
    });

    // #3325 follow-up: the check-in path's retry guard against spending a freeze twice.
    describe('grace_used history for a check-in', () => {
        it('records the check-in id on the grace_used row when given one', async () => {
            const { store, mockConnection } = buildStore();

            await store.recordGraceUsed(STREAK_ID, 'user-1', '2026-10-14', 4, 'checkin-1');

            const sql = mockConnection.write.query.lastCall.args[0];
            expect(sql).to.match(/"checkinId"/);
            expect(sql).to.contain("'checkin-1'");
            expect(sql).to.contain("'grace_used'");
        });

        it('leaves checkinId off for the manual freeze endpoint', async () => {
            const { store, mockConnection } = buildStore();

            await store.recordGraceUsed(STREAK_ID, 'user-1', '2026-10-14', 4);

            expect(mockConnection.write.query.lastCall.args[0]).not.to.match(/"checkinId"/);
        });

        it('looks the marker up by streak, check-in and event type, on the write pool', async () => {
            const { store, mockConnection } = buildStore();

            const found = await store.hasGraceUsedForCheckin(STREAK_ID, 'checkin-1');

            expect(found).to.equal(true);
            expect(mockConnection.read.query.called, 'a replica can lag the failed attempt').to.equal(false);
            const sql = mockConnection.write.query.lastCall.args[0];
            expect(sql).to.contain(`"streakId" = '${STREAK_ID}'`);
            expect(sql).to.contain('"checkinId" = \'checkin-1\'');
            expect(sql).to.contain('"eventType" = \'grace_used\'');
        });
    });

    describe('resetStreak', () => {
        it('clears the current run\'s start date rather than leaving it on a streak of 0', async () => {
            const updates = await updatesFor('resetStreak', {
                currentStreak: 3, longestStreak: 8, currentStreakStartDate: '2026-10-10', lastCompletedDate: '2026-10-12',
            });

            expect(updates.currentStreak).to.equal(0);
            // `undefined` is dropped by Knex, which is how the old value survived the reset.
            expect(updates.currentStreakStartDate).to.equal(null);
        });

        it('writes a NULL start date into the SQL', async () => {
            const { store, mockConnection } = buildStore();
            sinon.stub(store, 'getById').resolves({ id: STREAK_ID, currentStreak: 3, longestStreak: 8 });

            await store.resetStreak(STREAK_ID);

            expect(mockConnection.write.query.lastCall.args[0]).to.match(/"currentStreakStartDate" = NULL/);
        });
    });
    // #3491: the metadata column arrives with a migration that runs after the rollout.
    describe('createHistoryEntry', () => {
        const REPAIR_ROW = {
            streakId: STREAK_ID,
            userId: 'user-1',
            eventType: 'repaired',
            eventDate: '2026-12-15',
            streakBefore: 1,
            streakAfter: 13,
            metadata: { source: 'plus' },
        };

        it('serializes metadata as JSON', async () => {
            const { store, mockConnection } = buildStore();

            await store.createHistoryEntry(REPAIR_ROW);

            const sql: string = mockConnection.write.query.firstCall.args[0];
            expect(sql).to.contain('"metadata"');
            expect(sql).to.contain('{"source":"plus"}');
        });

        it('writes the row again without metadata while the column does not exist yet', async () => {
            const { store, mockConnection } = buildStore();
            const missingColumn = Object.assign(new Error('column "metadata" does not exist'), { code: '42703' });
            mockConnection.write.query.onFirstCall().rejects(missingColumn);

            await store.createHistoryEntry(REPAIR_ROW);

            expect(mockConnection.write.query.calledTwice).to.equal(true);
            const retrySql: string = mockConnection.write.query.secondCall.args[0];
            expect(retrySql).to.contain("'repaired'");
            expect(retrySql).to.not.contain('"metadata"');
        });

        it('does not swallow any other write error', async () => {
            const { store, mockConnection } = buildStore();
            mockConnection.write.query.rejects(Object.assign(new Error('connection reset'), { code: 'ECONNRESET' }));

            let caught: any;
            await store.createHistoryEntry(REPAIR_ROW).catch((err) => { caught = err; });

            expect(caught?.code).to.equal('ECONNRESET');
            expect(mockConnection.write.query.calledOnce).to.equal(true);
        });
    });

    describe('recordBroken / recordFreezeEarned', () => {
        it('records a break with the old length and a streak of 0 after it', async () => {
            const { store } = buildStore();
            const create = sinon.stub(store, 'createHistoryEntry').resolves({});

            await store.recordBroken(STREAK_ID, 'user-1', 'checkin-1', '2026-12-15', 9);

            expect(create.firstCall.args[0]).to.deep.equal({
                streakId: STREAK_ID,
                userId: 'user-1',
                checkinId: 'checkin-1',
                eventType: 'broken',
                eventDate: '2026-12-15',
                streakBefore: 9,
                streakAfter: 0,
            });
        });

        it('records an earned freeze with its milestone and the pool after the grant', async () => {
            const { store, mockConnection } = buildStore();

            await store.recordFreezeEarned(STREAK_ID, 'user-1', 'checkin-1', '2026-12-15', 7, 7, 2);

            const sql: string = mockConnection.write.query.firstCall.args[0];
            expect(sql).to.contain("'freeze_earned'");
            expect(sql).to.contain('{"freezesAfter":2}');
        });
    });
});
