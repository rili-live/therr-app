import { expect } from 'chai';
import sinon from 'sinon';
import { BrandVariations } from 'therr-js-utilities/constants';
import Store from '../../src/store';
import { getHabitGoal } from '../../src/handlers/habitGoals';
import { getStreak } from '../../src/handlers/streaks';

const USER = '11111111-1111-4111-8111-111111111111';
const GOAL = '22222222-2222-4222-8222-222222222222';

const makeRes = () => {
    const send = sinon.spy();
    return { send, status: sinon.stub().returns({ send }) } as any;
};

const makeReq = (id: string) => ({
    headers: { 'x-userid': USER, 'x-localecode': 'en-us', 'x-brand-variation': BrandVariations.HABITS },
    params: { id },
    query: {},
});

describe('GET /habits/goals/:id', () => {
    afterEach(() => sinon.restore());

    it('looks the goal up as the caller, never by its id alone', async () => {
        const getById = sinon.stub(Store.habitGoals, 'getById');
        const getByIdForUser = sinon.stub(Store.habitGoals, 'getByIdForUser').resolves({ id: GOAL, name: 'Read' });
        const res = makeRes();

        await (getHabitGoal as any)(makeReq(GOAL), res);

        expect(getByIdForUser.firstCall.args).to.deep.equal([GOAL, USER]);
        expect(getById.callCount).to.equal(0);
        expect(res.status.firstCall.args[0]).to.equal(200);
        expect(res.send.firstCall.args[0].name).to.equal('Read');
    });

    it('answers 404 for a goal the caller may not see', async () => {
        sinon.stub(Store.habitGoals, 'getByIdForUser').resolves(undefined);
        const res = makeRes();

        await (getHabitGoal as any)(makeReq(GOAL), res);

        expect(res.status.firstCall.args[0]).to.equal(404);
    });

    it('answers 404 for an id that is not a uuid, without asking the database', async () => {
        const getByIdForUser = sinon.stub(Store.habitGoals, 'getByIdForUser');
        const res = makeRes();

        await (getHabitGoal as any)(makeReq('nope'), res);

        expect(getByIdForUser.callCount).to.equal(0);
        expect(res.status.firstCall.args[0]).to.equal(404);
    });
});

describe('GET /habits/streaks/:id', () => {
    afterEach(() => sinon.restore());

    // `/habits/streaks/top` used to list strangers' streaks. It is gone, so `top` arrives here as an id.
    it('answers 404 for an id that is not a uuid, without asking the database', async () => {
        const getById = sinon.stub(Store.streaks, 'getById');
        const res = makeRes();

        await (getStreak as any)(makeReq('top'), res);

        expect(getById.callCount).to.equal(0);
        expect(res.status.firstCall.args[0]).to.equal(404);
    });
});
