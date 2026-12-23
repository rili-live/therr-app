/**
 * DELETE /test-account-content deletes rows, so what must hold is who it refuses and how it ages
 * rows (docs/TEST_ACCOUNTS.md, #3073).
 */
import { expect } from 'chai';
import sinon from 'sinon';
import { AccessLevels } from 'therr-js-utilities/constants';
import Store from '../../src/store';
import deleteTestAccountContent from '../../src/handlers/deleteTestAccountContent';
import EventReactionsStore from '../../src/store/EventReactionsStore';
import MomentReactionsStore from '../../src/store/MomentReactionsStore';
import SpaceReactionsStore from '../../src/store/SpaceReactionsStore';
import ThoughtReactionsStore from '../../src/store/ThoughtReactionsStore';

const USER_ID = 'aaaaaaaa-0000-4000-8000-000000000001';
const CUTOFF = '2026-10-06T12:00:00.000Z';
const stores = ['momentReactions', 'spaceReactions', 'eventReactions', 'thoughtReactions'] as const;

const buildRes = () => {
    const res: any = {};
    res.status = sinon.stub().returns(res);
    res.send = sinon.stub().returns(res);
    res.json = sinon.stub().returns(res);
    res.end = sinon.stub().returns(res);
    return res;
};

describe('deleteTestAccountContent', () => {
    let stubs: sinon.SinonStub[];

    beforeEach(() => {
        stubs = stores.map((name, index) => sinon.stub(Store[name], 'deleteTestAccountContent').resolves(index));
    });

    afterEach(() => {
        sinon.restore();
    });

    it('deletes from all four reaction tables for a test account', async () => {
        const res = buildRes();
        await deleteTestAccountContent({
            headers: { 'x-userid': USER_ID, 'x-user-access-levels': JSON.stringify([AccessLevels.TEST_ACCOUNT]) },
            body: { createdBefore: CUTOFF },
        }, res);

        stubs.forEach((stub) => expect(stub.args).to.deep.equal([[USER_ID, new Date(CUTOFF)]]));
        expect(res.status.calledWith(202)).to.equal(true);
        expect(res.send.firstCall.args[0].thoughtReactions).to.deep.equal({ deleted: 3 });
    });

    it('refuses a user who is not a test account', async () => {
        const res = buildRes();
        await deleteTestAccountContent({
            headers: { 'x-userid': USER_ID, 'x-user-access-levels': JSON.stringify([AccessLevels.EMAIL_VERIFIED]) },
            body: { createdBefore: CUTOFF },
        }, res);

        expect(res.status.calledWith(403)).to.equal(true);
        stubs.forEach((stub) => expect(stub.called).to.equal(false));
    });

    it('refuses a missing or invalid cutoff', async () => {
        const res = buildRes();
        await deleteTestAccountContent({
            headers: { 'x-userid': USER_ID, 'x-user-access-levels': JSON.stringify([AccessLevels.TEST_ACCOUNT]) },
            body: {},
        }, res);

        expect(res.status.calledWith(400)).to.equal(true);
        stubs.forEach((stub) => expect(stub.called).to.equal(false));
    });
});

describe('reaction stores: deleteTestAccountContent', () => {
    ([
        ['eventReactions', EventReactionsStore],
        ['momentReactions', MomentReactionsStore],
        ['spaceReactions', SpaceReactionsStore],
        ['thoughtReactions', ThoughtReactionsStore],
    ] as [string, any][]).forEach(([table, ReactionsStore]) => {
        it(`${table}: deletes one user's rows by last update, not creation`, async () => {
            const query = sinon.stub().resolves({ rowCount: 2, rows: [] });
            const deleted = await new ReactionsStore({ write: { query } }).deleteTestAccountContent(USER_ID, new Date(CUTOFF));

            const sql = query.firstCall.args[0];
            expect(sql).to.contain(`delete from "main"."${table}"`);
            expect(sql).to.contain(`"userId" = '${USER_ID}'`);
            expect(sql).to.contain('"updatedAt" < ');
            expect(sql).to.not.contain('createdAt');
            expect(deleted).to.equal(2);
        });
    });
});
