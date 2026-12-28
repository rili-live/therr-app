import { expect } from 'chai';
import sinon from 'sinon';
import Store from '../../src/store';
import { createCheckin, getCheckinProofs } from '../../src/handlers/habitCheckins';

/**
 * `GET /habits/checkins/:id/proofs` — the handler around the pure helpers in
 * checkinProofs.test.ts.
 *
 * The rule this file exists for is the store rejection. `id` is a uuid column,
 * so a malformed path segment does not return no rows — Postgres throws. This
 * service registers no async-handler wrapper and runs Express 4, which does not
 * catch a rejected handler promise, so an unguarded `await` answers nothing at
 * all: the request hangs to its timeout and the only trace is an unhandled
 * rejection. Every sibling handler routes failures through `handleHttpError`,
 * and a test is the only thing that notices when a new one does not.
 */

const OWNER = 'aaaaaaaa-0000-4000-8000-00000000000a';
const OTHER = 'bbbbbbbb-0000-4000-8000-00000000000b';
const CHECKIN_ID = 'cccccccc-0000-4000-8000-00000000000c';
const PACT_ID = 'dddddddd-0000-4000-8000-00000000000d';

const proofRow = (id: string, isVisibleToPact: boolean, verificationStatus: string) => ({
    id,
    userId: OWNER,
    checkinId: CHECKIN_ID,
    mediaType: 'image',
    mediaPath: `${OWNER}/content/${id}.jpeg`,
    createdAt: new Date('2026-12-19T10:00:00.000Z'),
    isVisibleToPact,
    verificationStatus,
});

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

const callHandler = async (userId: string, id = CHECKIN_ID) => {
    const { captured, res } = buildRes();
    await getCheckinProofs({
        headers: { 'x-userid': userId, 'x-localecode': 'en-us', 'x-brand-variation': 'habits' },
        params: { id },
    } as any, res, (() => undefined) as any);
    return captured;
};

describe('getCheckinProofs', () => {
    afterEach(() => {
        sinon.restore();
    });

    it('answers with an error instead of hanging when the check-in lookup rejects', async () => {
        // A non-uuid `:id` reaches Postgres as `invalid input syntax for type
        // uuid` — the realistic trigger, and one any client can produce.
        sinon.stub(Store.habitCheckins, 'getById').rejects(new Error('invalid input syntax for type uuid'));

        const captured = await callHandler(OWNER, 'not-a-uuid');

        expect(captured.statusCode, 'handler returned no response at all').to.be.a('number');
        expect(captured.statusCode).to.be.greaterThanOrEqual(400);
    });

    it('returns an empty set without querying when the check-in carries no proof', async () => {
        sinon.stub(Store.habitCheckins, 'getById').resolves({ id: CHECKIN_ID, userId: OWNER, hasProof: false } as any);
        const getByCheckinId = sinon.stub(Store.proofs, 'getByCheckinId').resolves([] as any);

        const captured = await callHandler(OWNER);

        expect(captured.statusCode).to.equal(200);
        expect(captured.body).to.deep.equal({ proofs: [] });
        expect(getByCheckinId.called, 'skipped the query for a check-in with no proof').to.equal(false);
    });

    it('serializes the proofs for the owner', async () => {
        sinon.stub(Store.habitCheckins, 'getById').resolves({ id: CHECKIN_ID, userId: OWNER, hasProof: true } as any);
        sinon.stub(Store.proofs, 'getByCheckinId').resolves([{
            id: 'proof-1',
            checkinId: CHECKIN_ID,
            mediaType: 'image',
            mediaPath: 'user/content/proof.jpeg',
            createdAt: new Date('2026-08-20T10:00:00.000Z'),
        }] as any);

        const captured = await callHandler(OWNER);

        expect(captured.statusCode).to.equal(200);
        expect(captured.body.proofs).to.have.length(1);
        expect(captured.body.proofs[0].path).to.equal('user/content/proof.jpeg');
    });

    it('refuses a requester who does not own the check-in', async () => {
        sinon.stub(Store.habitCheckins, 'getById').resolves({ id: CHECKIN_ID, userId: OWNER, hasProof: true } as any);
        const getByCheckinId = sinon.stub(Store.proofs, 'getByCheckinId').resolves([] as any);

        const captured = await callHandler(OTHER);

        // A proof path IS the access control for the image behind it — private
        // media resolves to a deterministic URL, not a signed one.
        expect(captured.statusCode).to.equal(403);
        expect(getByCheckinId.called).to.equal(false);
    });

    it('gives an active pact partner only the shared, auto-verified proofs, with URLs', async () => {
        sinon.stub(process, 'env').value({ ...process.env, IMAGE_KIT_URL_PRIVATE: 'https://ik.example/private/' });
        sinon.stub(Store.habitCheckins, 'getById').resolves({
            id: CHECKIN_ID, userId: OWNER, pactId: PACT_ID, hasProof: true,
        } as any);
        sinon.stub(Store.pactMembers, 'getByPactAndUser').resolves({ pactId: PACT_ID, userId: OTHER, status: 'active' } as any);
        sinon.stub(Store.proofs, 'getByCheckinId').resolves([
            proofRow('proof-shared', true, 'auto_verified'),
            proofRow('proof-pending', true, 'pending'),
            proofRow('proof-legacy', false, 'auto_verified'),
        ] as any);

        const captured = await callHandler(OTHER);

        expect(captured.statusCode).to.equal(200);
        expect(captured.body.proofs.map((p: any) => p.id)).to.deep.equal(['proof-shared']);
        expect(captured.body.proofs[0].url).to.equal(`https://ik.example/private/${OWNER}/content/proof-shared.jpeg`);
    });

    it('refuses a pending invitee or a member who left', async () => {
        sinon.stub(Store.habitCheckins, 'getById').resolves({
            id: CHECKIN_ID, userId: OWNER, pactId: PACT_ID, hasProof: true,
        } as any);
        const membership = sinon.stub(Store.pactMembers, 'getByPactAndUser');
        const getByCheckinId = sinon.stub(Store.proofs, 'getByCheckinId').resolves([] as any);

        membership.resolves({ pactId: PACT_ID, userId: OTHER, status: 'pending' } as any);
        expect((await callHandler(OTHER)).statusCode).to.equal(403);
        membership.resolves({ pactId: PACT_ID, userId: OTHER, status: 'left' } as any);
        expect((await callHandler(OTHER)).statusCode).to.equal(403);
        expect(getByCheckinId.called).to.equal(false);
    });

    it('gives the owner every proof, shared or not', async () => {
        sinon.stub(Store.habitCheckins, 'getById').resolves({
            id: CHECKIN_ID, userId: OWNER, pactId: PACT_ID, hasProof: true,
        } as any);
        const membership = sinon.stub(Store.pactMembers, 'getByPactAndUser');
        sinon.stub(Store.proofs, 'getByCheckinId').resolves([
            proofRow('proof-shared', true, 'auto_verified'),
            proofRow('proof-legacy', false, 'pending'),
        ] as any);

        const captured = await callHandler(OWNER);

        expect(captured.body.proofs).to.have.length(2);
        expect(membership.called, 'no membership lookup for the owner').to.equal(false);
    });

    it('builds no URL for a stored path outside the owner\'s own uploads', async () => {
        sinon.stub(process, 'env').value({ ...process.env, IMAGE_KIT_URL_PRIVATE: 'https://ik.example/private/' });
        sinon.stub(Store.habitCheckins, 'getById').resolves({ id: CHECKIN_ID, userId: OWNER, hasProof: true } as any);
        sinon.stub(Store.proofs, 'getByCheckinId').resolves([
            { ...proofRow('proof-foreign', true, 'auto_verified'), mediaPath: `${OTHER}/content/private.jpeg` },
        ] as any);

        const captured = await callHandler(OWNER);

        expect(captured.statusCode).to.equal(200);
        expect(captured.body.proofs[0]).to.not.have.property('url');
    });

    it('reports a missing check-in as 404 rather than an empty proof set', async () => {
        sinon.stub(Store.habitCheckins, 'getById').resolves(undefined as any);

        const captured = await callHandler(OWNER);

        expect(captured.statusCode).to.equal(404);
    });
});

/**
 * A proof path comes from the client, and the read path turns it into a private-media URL, so a
 * path naming someone else's upload must never be stored.
 */
describe('createCheckin — proof paths must be the caller\'s own uploads', () => {
    const GOAL_ID = 'eeeeeeee-0000-4000-8000-00000000000e';
    let createMany: sinon.SinonStub;
    let createOrUpdate: sinon.SinonStub;

    const checkIn = async (proofMedias: any) => {
        const { captured, res } = buildRes();
        await createCheckin({
            headers: { 'x-userid': OWNER, 'x-localecode': 'en-us', 'x-brand-variation': 'habits' },
            // Pending, so nothing past the proof write (streaks, XP, pushes) runs.
            body: { habitGoalId: GOAL_ID, status: 'pending', proofMedias },
        } as any, res, (() => undefined) as any);
        return captured;
    };

    beforeEach(() => {
        sinon.stub(Store.habitGoals, 'getByIdForUser').resolves({ id: GOAL_ID, goalType: 'build_good', frequencyType: 'daily' } as any);
        sinon.stub(Store.pacts, 'getActiveByUserAndHabitGoal').resolves([]);
        sinon.stub(Store.pacts, 'getCoveringByUserAndHabitGoal').resolves([]);
        sinon.stub(Store.userHabits, 'getByUserAndHabit').resolves({ id: 'uh-1', habitGoalId: GOAL_ID, status: 'active' } as any);
        sinon.stub(Store.userHabits, 'getOrCreate').resolves({ id: 'uh-1' } as any);
        sinon.stub(Store.users, 'getUserById').resolves([{ id: OWNER, settingsTimezone: 'America/Chicago' }] as any);
        createOrUpdate = sinon.stub(Store.habitCheckins, 'createOrUpdate').resolves({
            id: CHECKIN_ID, userId: OWNER, habitGoalId: GOAL_ID, status: 'pending', contributedToStreak: false,
        } as any);
        sinon.stub(Store.proofs, 'deleteByCheckinId').resolves([] as any);
        createMany = sinon.stub(Store.proofs, 'createMany').resolves([]);
    });

    afterEach(() => sinon.restore());

    it('stores a photo the caller uploaded', async () => {
        const path = `${OWNER}/content/habits_proof_1.jpeg`;

        expect((await checkIn([{ path, type: 'image' }])).statusCode).to.equal(201);
        expect(createMany.firstCall.args[0].map((p: any) => p.mediaPath)).to.deep.equal([path]);
        expect(createOrUpdate.firstCall.args[0].hasProof).to.equal(true);
    });

    it('keeps the caller\'s photo and drops one that belongs to someone else', async () => {
        const path = `${OWNER}/content/habits_proof_1.jpeg`;
        await checkIn([
            { path: `${OTHER}/content/private.jpeg`, type: 'image' },
            { path, type: 'image', thumbnailPath: `${OTHER}/content/thumb.jpeg` },
        ]);

        const stored = createMany.firstCall.args[0];
        expect(stored.map((p: any) => p.mediaPath)).to.deep.equal([path]);
        expect(stored[0].thumbnailPath).to.equal(undefined);
    });

    it('records the check-in without proof when no path is the caller\'s own', async () => {
        const captured = await checkIn([
            { path: `${OTHER}/content/private.jpeg`, type: 'image' },
            { path: `${OWNER}/../${OTHER}/content/private.jpeg`, type: 'image' },
            { path: `${OWNER}/%2e%2e/${OTHER}/content/private.jpeg`, type: 'image' },
            { path: `${OWNER}x/content/private.jpeg`, type: 'image' },
            null,
        ]);

        expect(captured.statusCode).to.equal(201);
        expect(createMany.called).to.equal(false);
        expect(createOrUpdate.firstCall.args[0].hasProof).to.equal(undefined);
    });
});
