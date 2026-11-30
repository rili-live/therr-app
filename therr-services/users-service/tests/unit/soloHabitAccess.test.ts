import { expect } from 'chai';
import sinon from 'sinon';
import Store from '../../src/store';
import { describeSoloGrace, SOLO_GRACE_DAYS } from '../../src/handlers/helpers/soloHabitAccess';
import { markSoloGraceInviteShared } from '../../src/handlers/userHabits';

const DAY_MS = 24 * 60 * 60 * 1000;
const USER_ID = 'aaaaaaaa-0000-4000-8000-00000000000a';
const USER_HABIT_ID = 'bbbbbbbb-0000-4000-8000-00000000000b';
const OTHER_USER_HABIT_ID = 'cccccccc-0000-4000-8000-00000000000c';

const graceRow = (daysAgo: number, extra: Record<string, any> = {}) => ({
    id: 'uh-1',
    habitGoalId: 'goal-1',
    soloGraceStartedAt: new Date(Date.now() - daysAgo * DAY_MS),
    ...extra,
});

describe('describeSoloGrace', () => {
    it('locks an ended grace with no invites', () => {
        const grace = describeSoloGrace(graceRow(SOLO_GRACE_DAYS + 1), 0);

        expect(grace).to.include({ hasEnded: true, isLocked: true, hasSharedInvite: false });
    });

    // #3267: sharing the /invite/<username> link creates no pact_members row, so it never counted.
    it('counts a shared invite link as one invite', () => {
        const grace = describeSoloGrace(graceRow(SOLO_GRACE_DAYS + 1, { soloGraceInviteSharedAt: new Date() }), 0);

        expect(grace).to.include({ hasEnded: true, isLocked: false, hasSharedInvite: true });
    });

    it('is not locked inside the window', () => {
        expect(describeSoloGrace(graceRow(SOLO_GRACE_DAYS - 1), 0)).to.include({ hasEnded: false, isLocked: false });
    });

    it('is null for a row the grace was not spent on', () => {
        expect(describeSoloGrace({ id: 'uh-1', habitGoalId: 'g', soloGraceStartedAt: null }, 0)).to.equal(null);
    });
});

describe('POST /habits/user-habits/:id/invite-shared', () => {
    const buildRes = () => {
        const captured: { statusCode?: number; body?: any } = {};
        return {
            captured,
            res: {
                status: (statusCode: number) => {
                    captured.statusCode = statusCode;
                    return { send: (payload: any) => { captured.body = payload; return payload; } };
                },
            } as any,
        };
    };

    afterEach(() => sinon.restore());

    it('stamps the share and answers with an unlocked grace', async () => {
        const markStub = sinon.stub(Store.userHabits, 'markSoloGraceInviteShared')
            .resolves(graceRow(SOLO_GRACE_DAYS + 1, { soloGraceInviteSharedAt: new Date() }) as any);
        sinon.stub(Store.pactMembers, 'countDistinctInvitedByCreator').resolves(0);
        const { captured, res } = buildRes();

        await markSoloGraceInviteShared({ headers: { 'x-userid': USER_ID }, params: { id: USER_HABIT_ID } } as any, res, (() => undefined) as any);

        expect(markStub.calledWith(USER_HABIT_ID, USER_ID)).to.equal(true);
        expect(captured.statusCode).to.equal(200);
        expect(captured.body.soloGrace).to.include({ isLocked: false, hasSharedInvite: true });
    });

    it('404s a habit that is not the caller\'s grace habit', async () => {
        sinon.stub(Store.userHabits, 'markSoloGraceInviteShared').resolves(undefined);
        const { captured, res } = buildRes();

        await markSoloGraceInviteShared({ headers: { 'x-userid': USER_ID }, params: { id: OTHER_USER_HABIT_ID } } as any, res, (() => undefined) as any);

        expect(captured.statusCode).to.equal(404);
    });

    it('404s a malformed id without querying, rather than a 500 from Postgres', async () => {
        const markStub = sinon.stub(Store.userHabits, 'markSoloGraceInviteShared').resolves(undefined);
        const { captured, res } = buildRes();

        await markSoloGraceInviteShared({ headers: { 'x-userid': USER_ID }, params: { id: 'not-a-uuid' } } as any, res, (() => undefined) as any);

        expect(captured.statusCode).to.equal(404);
        expect(markStub.called).to.equal(false);
    });
});
