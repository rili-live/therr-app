import { expect } from 'chai';
import sinon from 'sinon';
import { BrandVariations } from 'therr-js-utilities/constants';
import Store from '../../src/store';
import { createCheckin } from '../../src/handlers/habitCheckins';

/**
 * #3291 — `settingsTimezone` used to be written only by push registration, so users with no
 * push token fell back to America/Chicago everywhere a local day matters. A check-in carries the
 * device zone, so the first one saves it — once, and never over a zone the user already has.
 */

const USER_ID = 'aaaaaaaa-0000-4000-8000-0000000000a1';
const GOAL_ID = 'bbbbbbbb-0000-4000-8000-0000000000b1';

const call = async (body: Record<string, any>) => {
    const captured: { statusCode?: number } = {};
    await createCheckin({
        headers: { 'x-userid': USER_ID, 'x-localecode': 'en-us', 'x-brand-variation': BrandVariations.HABITS },
        // A pending check-in: everything this test is about happens before the streak path.
        body: { habitGoalId: GOAL_ID, status: 'pending', ...body },
    } as any, {
        status: (statusCode: number) => {
            captured.statusCode = statusCode;
            return { send: (payload: any) => payload };
        },
    } as any, (() => undefined) as any);
    return captured;
};

describe('createCheckin — saves the device time zone for a user with none (#3291)', () => {
    let setTimeZone: sinon.SinonStub;

    const setup = (savedZone: string | null | undefined, userReadFails = false) => {
        sinon.stub(Store.habitGoals, 'getByIdForUser').resolves({ id: GOAL_ID, goalType: 'build_good', frequencyType: 'daily' } as any);
        sinon.stub(Store.pacts, 'getActiveByUserAndHabitGoal').resolves([]);
        sinon.stub(Store.pacts, 'getCoveringByUserAndHabitGoal').resolves([]);
        sinon.stub(Store.userHabits, 'getByUserAndHabit').resolves({ id: 'uh-1', habitGoalId: GOAL_ID, status: 'active' } as any);
        sinon.stub(Store.userHabits, 'getOrCreate').resolves({ id: 'uh-1' } as any);
        const getUser = sinon.stub(Store.users, 'getUserById');
        if (userReadFails) {
            getUser.rejects(new Error('read failed'));
        } else {
            getUser.resolves([{ id: USER_ID, settingsTimezone: savedZone }] as any);
        }
        sinon.stub(Store.habitCheckins, 'createOrUpdate').resolves({
            id: 'checkin-1', userId: USER_ID, habitGoalId: GOAL_ID, status: 'pending', contributedToStreak: false,
        } as any);
        setTimeZone = sinon.stub(Store.users, 'setTimezoneIfUnset').resolves(true);
    };

    afterEach(() => sinon.restore());

    it('writes the device zone on the first check-in from a user without one', async () => {
        setup(null);
        const res = await call({ timeZone: 'Asia/Kolkata' });
        expect(res.statusCode).to.equal(201);
        expect(setTimeZone.calledOnceWith(USER_ID, 'Asia/Kolkata')).to.equal(true);
    });

    it('never overwrites a zone the user already has', async () => {
        setup('Europe/Berlin');
        await call({ timeZone: 'Asia/Kolkata' });
        expect(setTimeZone.called).to.equal(false);
    });

    it('ignores an invalid device zone', async () => {
        setup(null);
        await call({ timeZone: 'Not/AZone' });
        expect(setTimeZone.called).to.equal(false);
    });

    it('writes nothing when the user read failed', async () => {
        setup(null, true);
        await call({ timeZone: 'Asia/Kolkata' });
        expect(setTimeZone.called).to.equal(false);
    });

    it('does not fail the check-in when the write fails', async () => {
        setup(null);
        setTimeZone.rejects(new Error('write failed'));
        const res = await call({ timeZone: 'Asia/Kolkata' });
        expect(res.statusCode).to.equal(201);
    });
});
