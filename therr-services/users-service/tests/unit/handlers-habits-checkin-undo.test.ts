import { expect } from 'chai';
import sinon from 'sinon';
import Store from '../../src/store';
import { CHECKIN_UNDO_WINDOW_MS, deleteCheckin, isPastUndoWindow } from '../../src/handlers/habitCheckins';

/**
 * Undo of a check-in (#3458). The habit's streak goes back, but XP and leaderboard points
 * stay paid, so the server only lets a completed check-in be deleted within a short window after
 * it was completed. What happens to the streak is covered on a real database in
 * tests/integration/checkinUndo.integration.test.ts.
 */

const OWNER = 'aaaaaaaa-0000-4000-8000-00000000000a';
const STRANGER = 'cccccccc-0000-4000-8000-00000000000c';
const CHECKIN_ID = 'eeeeeeee-0000-4000-8000-00000000000e';

const call = async (userId: string) => {
    const captured: { statusCode?: number; body?: any } = {};
    const res = {
        status: (statusCode: number) => {
            captured.statusCode = statusCode;
            return { send: (payload: any) => { captured.body = payload; return payload; } };
        },
    } as any;
    await deleteCheckin({
        headers: { 'x-userid': userId, 'x-localecode': 'en-us', 'x-brand-variation': 'habits' },
        params: { id: CHECKIN_ID },
        query: {},
        body: {},
    } as any, res, (() => undefined) as any);
    return captured;
};

describe('deleteCheckin — undo window', () => {
    let getById: sinon.SinonStub;
    let del: sinon.SinonStub;

    beforeEach(() => {
        getById = sinon.stub(Store.habitCheckins, 'getById');
        // No localDate on the deleted row, so the daily-streak re-open is not exercised here.
        del = sinon.stub(Store.habitCheckins, 'undo').resolves({ id: CHECKIN_ID } as any);
    });

    afterEach(() => {
        sinon.restore();
    });

    it('deletes a check-in completed a minute ago', async () => {
        getById.resolves({
            id: CHECKIN_ID, userId: OWNER, status: 'completed', completedAt: new Date(Date.now() - 60 * 1000),
        });

        const captured = await call(OWNER);

        expect(captured.statusCode).to.equal(200);
        expect(captured.body).to.deep.equal({ deleted: true });
        expect(del.calledOnceWith(CHECKIN_ID, OWNER)).to.equal(true);
    });

    it('refuses a check-in completed after the window closed, without deleting it', async () => {
        getById.resolves({
            id: CHECKIN_ID, userId: OWNER, status: 'completed', completedAt: new Date(Date.now() - CHECKIN_UNDO_WINDOW_MS - 1000),
        });

        const captured = await call(OWNER);

        expect(captured.statusCode).to.equal(409);
        expect(captured.body?.reason).to.equal('undoWindowClosed');
        expect(del.called).to.equal(false);
    });

    it('answers 404 for someone else\'s check-in', async () => {
        getById.resolves({
            id: CHECKIN_ID, userId: OWNER, status: 'completed', completedAt: new Date(),
        });

        const captured = await call(STRANGER);

        expect(captured.statusCode).to.equal(404);
        expect(del.called).to.equal(false);
    });

    it('answers (not hangs) when the lookup rejects on a malformed id', async () => {
        getById.rejects(new Error('invalid input syntax for type uuid'));

        const captured = await call(OWNER);

        expect(captured.statusCode).to.be.a('number');
        expect(del.called).to.equal(false);
    });

    describe('isPastUndoWindow', () => {
        const now = Date.parse('2026-12-13T12:00:00Z');

        it('leaves a check-in that was never completed deletable', () => {
            expect(isPastUndoWindow({ status: 'skipped', createdAt: '2026-12-01T00:00:00Z' }, now)).to.equal(false);
        });

        it('still applies to a completed check-in that was marked skipped', () => {
            expect(isPastUndoWindow({ status: 'skipped', completedAt: '2026-12-13T11:50:00Z' }, now)).to.equal(true);
        });

        it('falls back to createdAt when completedAt is missing', () => {
            expect(isPastUndoWindow({ status: 'completed', createdAt: '2026-12-13T11:58:00Z' }, now)).to.equal(false);
            expect(isPastUndoWindow({ status: 'completed', createdAt: '2026-12-13T11:50:00Z' }, now)).to.equal(true);
        });

        it('refuses a completed check-in with no usable timestamp', () => {
            expect(isPastUndoWindow({ status: 'completed' }, now)).to.equal(true);
        });
    });
});
