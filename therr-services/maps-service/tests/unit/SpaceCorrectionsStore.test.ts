import { expect } from 'chai';
import sinon from 'sinon';
import SpaceCorrectionsStore from '../../src/store/SpaceCorrectionsStore';

const SUPER_ADMIN_ID = 'super-admin';

const createStore = ({ agreementCount, space }: { agreementCount: number; space?: any }) => {
    const client = {
        query: sinon.stub().callsFake((sql: string) => {
            if (sql.includes('FOR UPDATE')) {
                return Promise.resolve({
                    rowCount: 1,
                    rows: [space || { id: 'space-1', fromUserId: SUPER_ADMIN_ID, requestedByUserId: null }],
                });
            }
            if (sql.includes('COUNT(*)')) {
                return Promise.resolve({ rows: [{ count: agreementCount }] });
            }
            return Promise.resolve({ rows: [], rowCount: 0 });
        }),
        release: sinon.stub(),
    };
    const store = new SpaceCorrectionsStore({ write: { connect: () => Promise.resolve(client) } } as any);
    const getSpaceUpdate = () => client.query.args.find(([sql]) => sql.includes('UPDATE main.spaces'));

    return { store, getSpaceUpdate };
};

const reportClosed = (store: SpaceCorrectionsStore) => store.submitAndMaybeApply({
    spaceId: 'space-1',
    userId: 'user-1',
    fieldName: 'businessStatus',
    submittedValue: 'closed',
    normalizedValue: 'closed',
}, { threshold: 3, superAdminId: SUPER_ADMIN_ID });

describe('SpaceCorrectionsStore - businessStatus', () => {
    it('leaves the space alone until enough people agree', async () => {
        const { store, getSpaceUpdate } = createStore({ agreementCount: 2 });

        const result = await reportClosed(store);

        expect(result.didApply).to.equal(false);
        expect(getSpaceUpdate()).to.equal(undefined);
    });

    it('sets the status once enough people agree, without hiding the space', async () => {
        const { store, getSpaceUpdate } = createStore({ agreementCount: 3 });

        const result = await reportClosed(store);

        expect(result.didApply).to.equal(true);
        const [sql, params] = getSpaceUpdate() as any;
        expect(sql).to.include('SET "businessStatus" = $2');
        expect(sql).to.not.include('isPublic');
        expect(params).to.deep.equal(['space-1', 'closed']);
    });

    it('never changes a space that has an owner', async () => {
        const { store, getSpaceUpdate } = createStore({
            agreementCount: 10,
            space: { id: 'space-1', fromUserId: 'owner-1', requestedByUserId: null },
        });

        const result = await reportClosed(store);

        expect(result).to.include({ didApply: false, isOwnerClaimed: true });
        expect(getSpaceUpdate()).to.equal(undefined);
    });
});
