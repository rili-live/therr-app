/**
 * Integration Tests — a pact request sent again after its answer got lost (#3773)
 *
 * What counts as the same request is decided by rows the database holds (settings, members, the
 * database's own clock), so it is checked against real ones.
 *
 * Prerequisites:
 * - Start infrastructure: docker compose -f docker-compose.infra.yml up -d
 * - Run migrations: npm run migrations:run
 * - Run tests: npm run test:integration
 */
import { expect } from 'chai';
import bcrypt from 'bcrypt';
import { AccessLevels } from 'therr-js-utilities/constants';
import Store from '../../src/store';
import { ICreateUserParams } from '../../src/store/UsersStore';
import {
    getTestConnection,
    closeTestConnection,
    checkConnection,
    cleanupTestData,
} from './testDbConnection';

describe('Integration Tests - a pact request sent twice (#3773)', () => {
    let skipTests = false;
    let creatorId: string;
    let friendId: string;
    let otherId: string;
    let goalId: string;

    const createUser = async (suffix: string) => {
        const params: ICreateUserParams = {
            email: `resent-pact-${suffix}@example-test.com`,
            password: await bcrypt.hash('TestPassword123!', 4),
            firstName: 'Resent',
            lastName: 'Pact',
            userName: `resentpact${suffix}`,
            hasAgreedToTerms: true,
            accessLevels: JSON.stringify([AccessLevels.DEFAULT, AccessLevels.EMAIL_VERIFIED]),
            verificationCodes: JSON.stringify({ email: {} }),
        };
        const [user] = await Store.users.createUser(params);
        return user.id;
    };

    before(async () => {
        skipTests = !(await checkConnection());
        if (skipTests) {
            console.log('\n⚠️  Database not available. Skipping integration tests.\n');
        }
    });

    beforeEach(async () => {
        if (skipTests) return;
        const stamp = Date.now() % 1000000;
        creatorId = await createUser(`c${stamp}`);
        friendId = await createUser(`f${stamp}`);
        otherId = await createUser(`o${stamp}`);
        const goal = await Store.habitGoals.create({ name: 'Resent goal', frequencyType: 'daily', createdByUserId: creatorId } as any);
        goalId = goal.id;
    });

    afterEach(async () => {
        if (skipTests) return;
        const { write } = getTestConnection();
        await write.query('DELETE FROM habits.pacts WHERE "habitGoalId" = $1', [goalId]);
        await write.query('DELETE FROM habits.habit_goals WHERE id = $1', [goalId]);
        await cleanupTestData('users', { id: creatorId });
        await cleanupTestData('users', { id: friendId });
        await cleanupTestData('users', { id: otherId });
    });

    after(async () => {
        await closeTestConnection();
    });

    const request = (overrides: any = {}) => ({ creatorUserId: creatorId, habitGoalId: goalId, ...overrides });

    const createPactWith = async (invitedIds: string[], overrides: any = {}) => {
        const pact = await Store.pacts.create(request(overrides));
        await Store.pactMembers.create({
            pactId: pact.id, userId: creatorId, role: 'creator', status: 'active',
        });
        await Promise.all(invitedIds.map((userId) => Store.pactMembers.create({
            pactId: pact.id, userId, role: 'partner', status: 'pending',
        })));
        return pact;
    };

    const findId = async (invitedIds: string[], overrides: any = {}) => (await Store.pacts.getResentPact(request(overrides), invitedIds))?.id;

    it('finds the pact the same request created, whatever order its invitees come in', async () => {
        if (skipTests) return;
        const pact = await createPactWith([friendId, otherId]);

        expect(await findId([otherId, friendId])).to.equal(pact.id);
        expect(await findId([friendId, otherId], { pactType: 'accountability', durationDays: 30 })).to.equal(pact.id);
    });

    it('finds a pact created to share by link or to post, which has nobody invited', async () => {
        if (skipTests) return;
        const linkPact = await createPactWith([]);
        const openPact = await createPactWith([], { isOpen: true });

        expect(await findId([])).to.equal(linkPact.id);
        expect(await findId([], { isOpen: true })).to.equal(openPact.id);
    });

    it('lets a pact with other people, or other settings, be created', async () => {
        if (skipTests) return;
        await createPactWith([friendId], { consequenceType: 'dare', consequenceDetails: { description: 'Sing' } });
        const same = { consequenceType: 'dare', consequenceDetails: { description: 'Sing' } };

        expect(await findId([friendId], same)).to.be.a('string');
        expect(await findId([otherId], same)).to.equal(undefined);
        expect(await findId([friendId, otherId], same)).to.equal(undefined);
        expect(await findId([], same)).to.equal(undefined);
        expect(await findId([friendId])).to.equal(undefined);
        expect(await findId([friendId], { ...same, consequenceDetails: { description: 'Dance' } })).to.equal(undefined);
        expect(await findId([friendId], { ...same, durationDays: 14 })).to.equal(undefined);
        expect(await findId([friendId], { ...same, isOpen: true })).to.equal(undefined);
        expect(await findId([friendId], { ...same, creatorUserId: friendId })).to.equal(undefined);
    });

    it('forgets the request after the window', async () => {
        if (skipTests) return;
        const pact = await createPactWith([friendId]);
        const age = (minutes: number) => getTestConnection().write
            .query(`UPDATE habits.pacts SET "createdAt" = NOW() - INTERVAL '${minutes} minutes' WHERE id = $1`, [pact.id]);

        await age(4);
        expect(await findId([friendId])).to.equal(pact.id);
        await age(6);
        expect(await findId([friendId])).to.equal(undefined);
    });

    it('lets someone who declined be invited again at once', async () => {
        if (skipTests) return;
        const ended = await createPactWith([friendId]);
        await Store.pacts.update(ended.id, { status: 'abandoned' });
        expect(await findId([friendId])).to.equal(undefined);

        const group = await createPactWith([friendId, otherId]);
        await getTestConnection().write
            .query('UPDATE habits.pact_members SET status = \'left\' WHERE "pactId" = $1 AND "userId" = $2', [group.id, friendId]);
        expect(await findId([friendId, otherId])).to.equal(undefined);
    });

    it('does not hand a link request a pact the buddy search made, or a half-made invite', async () => {
        if (skipTests) return;
        const buddyPact = await createPactWith([]);
        await getTestConnection().write.query(
            'INSERT INTO habits.pact_buddy_requests ("userId", "habitGoalId", "pactId", "matchKey") VALUES ($1, $2, $3, $4)',
            [creatorId, goalId, buddyPact.id, `test|n:${goalId}`],
        );
        expect(await findId([])).to.equal(undefined);

        // The friend is on the pact, but their member row was never written.
        await createPactWith([], { partnerUserId: friendId });
        expect(await findId([])).to.equal(undefined);
        expect(await findId([friendId], { partnerUserId: friendId })).to.equal(undefined);
    });

    it('finds a pact with one named partner', async () => {
        if (skipTests) return;
        const pact = await createPactWith([friendId], { partnerUserId: friendId });
        expect(await findId([friendId], { partnerUserId: friendId })).to.equal(pact.id);
    });

    it('ignores a pact whose first attempt failed before its members were written', async () => {
        if (skipTests) return;
        await Store.pacts.create(request());
        expect(await findId([])).to.equal(undefined);
    });
});
