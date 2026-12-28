import { expect } from 'chai';
import sinon from 'sinon';
import Store from '../../src/store';
import { completePact } from '../../src/handlers/pacts';
import { attachMemberStatsToPact } from '../../src/handlers/helpers/pactMemberStats';
import { excuseArchivedDays } from '../../src/handlers/helpers/habitPause';

const CREATOR = 'aaaaaaaa-0000-4000-8000-000000000001';
const PARTNER = 'aaaaaaaa-0000-4000-8000-000000000002';
const GOAL = 'cccccccc-0000-4000-8000-000000000001';

const days = (from: number, count: number) => Array.from({ length: count }, (_, i) => `2026-12-${String(from + i).padStart(2, '0')}`);

describe('Paused days in a pact (#3830)', () => {
    let clock: sinon.SinonFakeTimers;
    const pact = {
        id: 'pact-1',
        habitGoalId: GOAL,
        creatorUserId: CREATOR,
        partnerUserId: PARTNER,
        status: 'active',
        // Ten days, the 1st to the 10th.
        startDate: '2026-12-01',
        endDate: '2026-12-10',
    };
    const members = [
        {
            id: 'm-1', userId: CREATOR, role: 'creator', status: 'active',
        },
        {
            id: 'm-2', userId: PARTNER, role: 'partner', status: 'active',
        },
    ];

    beforeEach(() => {
        clock = sinon.useFakeTimers({ now: new Date('2026-12-15T18:00:00Z'), toFake: ['Date'] });
    });

    afterEach(() => {
        clock.restore();
        sinon.restore();
    });

    /** The creator pauses [pausedOn, resumedOn); the partner never does. */
    const stub = (creatorDays: string[], partnerDays: string[], pause?: { pausedOn: string; resumedOn: string | null }) => {
        const done: Record<string, string[]> = { [CREATOR]: creatorDays, [PARTNER]: partnerDays };
        sinon.stub(Store.users, 'getTimeZonesByIds').resolves({});
        sinon.stub(Store.habitGoals, 'getByIds').resolves([{ id: GOAL, frequencyType: 'daily' }] as any);
        sinon.stub(Store.streaks, 'getByUserHabitPairs').resolves([]);
        sinon.stub(Store.habitCheckins, 'getCompletedOnDateForPairs').resolves(new Set());
        sinon.stub(Store.habitCheckins, 'getCompletedCountsForWindows').callsFake(async (targets) => Object.fromEntries(
            targets.map((target) => [target.key, done[target.userId].length]),
        ));
        sinon.stub(Store.habitCheckins, 'getByUserAndDateRange').callsFake(async (userId) => done[userId]
            .map((scheduledDate) => ({ scheduledDate, status: 'completed' })) as any);
        sinon.stub(Store.habitPauses, 'getOverlappingForPairs')
            .resolves((pause ? [{ userId: CREATOR, habitGoalId: GOAL, ...pause }] : []) as any);
    };

    const rates = async () => (await attachMemberStatsToPact({ ...pact, members })).members.map((member: any) => member.completionRate);

    it('leaves them out of that member\'s rate, and nobody else\'s', async () => {
        stub(days(1, 7), days(1, 8), { pausedOn: '2026-12-08', resumedOn: '2026-12-11' });
        expect(await rates()).to.deep.equal([100, 80]);
    });

    it('still counts a day as missed when only another day was checked in while paused', async () => {
        // Missed the 7th. Checked in on the 8th and then paused from it.
        stub([...days(1, 6), '2026-12-08'], days(1, 8), { pausedOn: '2026-12-08', resumedOn: '2026-12-11' });
        expect(await rates()).to.deep.equal([87.5, 80]);
    });

    it('reads no check-ins for members who never paused', async () => {
        stub(days(1, 7), days(1, 8));
        expect(await rates()).to.deep.equal([70, 80]);
        expect((Store.habitCheckins.getByUserAndDateRange as sinon.SinonStub).called).to.equal(false);
    });

    describe('the winner', () => {
        const winner = async () => {
            sinon.stub(Store.pacts, 'getById').resolves(pact as any);
            sinon.stub(Store.pactMembers, 'getByPactId').resolves(members as any);
            sinon.stub(Store.pactMembers, 'update').resolves({} as any);
            sinon.stub(Store.habitGoals, 'getById').resolves({ id: GOAL, goalType: 'build_good' } as any);
            sinon.stub(Store.streaks, 'getByPactId').resolves([]);
            const complete = sinon.stub(Store.pacts, 'complete').resolves(pact as any);
            const res = { status: () => res, send: (body: any) => body } as any;
            const req = { headers: { 'x-userid': CREATOR, 'x-localecode': 'en-us' }, params: { id: pact.id }, body: {} } as any;
            await completePact(req, res, (() => undefined) as any);
            return complete.firstCall.args.slice(1);
        };

        it('is whoever did every day they had not paused', async () => {
            stub(days(1, 7), days(1, 8), { pausedOn: '2026-12-08', resumedOn: '2026-12-11' });
            expect(await winner()).to.deep.equal([CREATOR, 100, 80]);
        });

        it('is not someone who paused nearly everything and did the rest', async () => {
            stub(days(1, 2), days(1, 8), { pausedOn: '2026-12-03', resumedOn: '2026-12-11' });
            expect(await winner()).to.deep.equal([PARTNER, 100, 80]);
        });
    });
});

describe('Days a habit spent archived (#3736)', () => {
    let clock: sinon.SinonFakeTimers;
    let createClosed: sinon.SinonStub;

    // Friday 2027-01-01, 12:00 in Chicago. Archived on Monday the 28th.
    beforeEach(() => {
        clock = sinon.useFakeTimers({ now: new Date('2027-01-01T18:00:00Z'), toFake: ['Date'] });
        sinon.stub(Store.users, 'getUserById').resolves([{ settingsTimezone: 'America/Chicago' }] as any);
        sinon.stub(Store.streaks, 'getByUserAndHabit').resolves({ currentStreak: 6 } as any);
        createClosed = sinon.stub(Store.habitPauses, 'createClosed').resolves();
    });

    afterEach(() => {
        clock.restore();
        sinon.restore();
    });

    const restore = async (archivedAt: string | null, lastClosedPause?: Record<string, any>) => {
        sinon.stub(Store.habitPauses, 'getLastClosed').resolves(lastClosedPause as any);
        await excuseArchivedDays({ userId: CREATOR, habitGoalId: GOAL, archivedAt });
        return createClosed.firstCall?.args[0];
    };

    it('are recorded as a pause, in the user\'s own dates', async () => {
        // 04:00 UTC on the 29th is still the 28th in Chicago.
        expect(await restore('2026-12-29T04:00:00Z')).to.deep.equal({
            userId: CREATOR, habitGoalId: GOAL, pausedOn: '2026-12-28', resumedOn: '2027-01-01', streakAtPause: 6,
        });
    });

    it('are not excused within the cooldown of an earlier pause', async () => {
        expect(await restore('2026-12-29T04:00:00Z', {
            resumedOn: '2026-12-26', resumedAt: new Date('2026-12-26T15:00:00Z'),
        })).to.equal(undefined);
    });

    it('carry on a pause that archiving ended', async () => {
        expect(await restore('2026-12-29T04:00:00Z', {
            resumedOn: '2026-12-28', resumedAt: new Date('2026-12-29T04:00:01Z'),
        })).to.include({ pausedOn: '2026-12-28', resumedOn: '2027-01-01' });
    });

    it('are none when it comes back the same day', async () => {
        expect(await restore('2027-01-01T15:00:00Z')).to.equal(undefined);
    });

    it('are none for a habit that was not archived', async () => {
        expect(await restore(null)).to.equal(undefined);
    });

    it('are not recorded, and start no cooldown, when there was no streak to keep', async () => {
        (Store.streaks.getByUserAndHabit as sinon.SinonStub).resolves({ currentStreak: 0 });
        expect(await restore('2026-12-29T04:00:00Z')).to.equal(undefined);
    });

    it('never fail the restore', async () => {
        createClosed.rejects(new Error('db down'));
        await restore('2026-12-29T04:00:00Z');
        expect(createClosed.calledOnce).to.equal(true);
    });
});
