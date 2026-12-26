/**
 * Integration Tests — deleting an account keeps what others did on shared habits (#3728)
 *
 * What a deleted account takes with it is decided by ON DELETE CASCADE from main.users, which a
 * stubbed store cannot show.
 *
 * Prerequisites:
 * - Start infrastructure: docker compose -f docker-compose.infra.yml up -d
 * - Run migrations: npm run migrations:run
 * - Run tests: npm run test:integration
 */
import { expect } from 'chai';
import { randomUUID } from 'crypto';
import { AccessLevels } from 'therr-js-utilities/constants';
import Store from '../../src/store';
import { autoContinuePact } from '../../src/handlers/helpers/pactAutoContinue';
import { getTestConnection, closeTestConnection, checkConnection } from './testDbConnection';

const DAY_MS = 24 * 60 * 60 * 1000;

describe('Integration Tests - deleting an account that started shared habits (#3728)', () => {
    let skipTests = false;
    let userIds: string[] = [];
    let ownerId: string;
    let partnerId: string;
    let thirdId: string;

    const query = (sql: string, bindings: any[] = []) => getTestConnection().write.query(sql, bindings).then((response) => response.rows);
    const findById = (table: string, id: string) => query(`SELECT * FROM habits.${table} WHERE id = $1`, [id]).then((rows) => rows[0]);

    const createUser = async (): Promise<string> => {
        const suffix = randomUUID().slice(0, 12);
        const [user] = await Store.users.createUser({
            email: `delete-account-${suffix}@example-test.com`,
            password: randomUUID(), // nobody signs in as them
            firstName: 'First',
            lastName: 'Last',
            userName: `delacct${suffix}`,
            hasAgreedToTerms: true,
            accessLevels: JSON.stringify([AccessLevels.DEFAULT, AccessLevels.EMAIL_VERIFIED]),
            verificationCodes: JSON.stringify({ email: {} }),
        } as any);
        userIds.push(user.id);
        return user.id;
    };

    const createGoal = async (createdByUserId: string): Promise<string> => {
        const goal = await Store.habitGoals.create({ name: 'Read', createdByUserId } as any);
        return goal.id;
    };

    const track = (userId: string, habitGoalId: string, startedDaysAgo = 1, status = 'active') => query(
        'INSERT INTO habits.user_habits ("userId", "habitGoalId", status, "startedAt") VALUES ($1, $2, $3, $4)',
        [userId, habitGoalId, status, new Date(Date.now() - startedDaysAgo * DAY_MS)],
    );

    const checkIn = (userId: string, habitGoalId: string, pactId?: string): Promise<string> => query(
        `INSERT INTO habits.habit_checkins ("userId", "habitGoalId", "pactId", "scheduledDate", status, "completedAt")
         VALUES ($1, $2, $3, CURRENT_DATE, 'completed', NOW()) RETURNING id`,
        [userId, habitGoalId, pactId || null],
    ).then((rows) => rows[0].id);

    const createPact = async (habitGoalId: string, status: string, columns: any = {}): Promise<string> => {
        const pact = await Store.pacts.create({ creatorUserId: ownerId, habitGoalId, durationDays: 30 } as any);
        await Store.pacts.update(pact.id, { status, ...columns } as any);
        await Store.pactMembers.create({
            pactId: pact.id, userId: ownerId, role: 'creator', status: 'active', joinedAt: new Date(Date.now() - 20 * DAY_MS),
        } as any);
        return pact.id;
    };

    const addMember = (pactId: string, userId: string, status: string, joinedDaysAgo?: number) => Store.pactMembers.create({
        pactId,
        userId,
        role: 'partner',
        status,
        ...(joinedDaysAgo === undefined ? {} : { joinedAt: new Date(Date.now() - joinedDaysAgo * DAY_MS) }),
    } as any);

    /** The owner joins as the challenge is created; everyone else later. */
    const createChallenge = async (habitGoalId: string, memberIds: string[]): Promise<string> => {
        const [{ id }] = await query(
            `INSERT INTO habits.challenges ("creatorUserId", "habitGoalId", "joinToken", "startDate", "endDate", "createdAt")
             VALUES ($1, $2, $3, CURRENT_DATE, CURRENT_DATE + 30, NOW() - interval '5 days') RETURNING id`,
            [ownerId, habitGoalId, randomUUID().slice(0, 30)],
        );
        await Promise.all([ownerId, ...memberIds].map((userId, index) => query(
            `INSERT INTO habits.challenge_members ("challengeId", "userId", "joinedAt")
             VALUES ($1, $2, NOW() - interval '5 days' + $3 * interval '1 hour')`,
            [id, userId, index],
        )));
        return id;
    };

    before(async () => {
        skipTests = !(await checkConnection());
        if (skipTests) {
            console.log('\n⚠️  Database not available. Skipping integration tests.\n');
        }
    });

    beforeEach(async () => {
        if (skipTests) return;
        ownerId = await createUser();
        partnerId = await createUser();
        thirdId = await createUser();
    });

    afterEach(async () => {
        if (skipTests) return;
        await query('DELETE FROM main.users WHERE id = ANY($1::uuid[])', [userIds]);
        userIds = [];
    });

    after(async () => {
        await closeTestConnection();
    });

    it('keeps a partner\'s habit, check-in and streak, and hands them the habit and the pact', async function run() {
        if (skipTests) this.skip();
        const goalId = await createGoal(ownerId);
        await Promise.all([track(ownerId, goalId, 20), track(partnerId, goalId, 10)]);
        const pactId = await createPact(goalId, 'active', { partnerUserId: partnerId });
        await addMember(pactId, partnerId, 'active', 10);
        const ownersCheckinId = await checkIn(ownerId, goalId, pactId);
        const partnersCheckinId = await checkIn(partnerId, goalId, pactId);
        await Store.streaks.getOrCreate(partnerId, goalId, pactId);

        const deleted = await Store.users.deleteAccount(ownerId);

        expect(deleted.deletedUser.id).to.equal(ownerId);
        expect(deleted.handedOverPacts).to.deep.equal([{
            id: pactId, habitGoalId: goalId, creatorUserId: partnerId, status: 'active',
        }]);
        expect(deleted.handedOverChallenges).to.deep.equal([]);
        expect(await query('SELECT id FROM main.users WHERE id = $1', [ownerId])).to.have.length(0);
        expect(await findById('habit_checkins', ownersCheckinId)).to.equal(undefined);
        expect(await findById('habit_checkins', partnersCheckinId)).to.include({ userId: partnerId, pactId });
        expect(await query('SELECT id FROM habits.streaks WHERE "userId" = $1', [partnerId])).to.have.length(1);
        expect(await query('SELECT id FROM habits.user_habits WHERE "userId" = $1', [partnerId])).to.have.length(1);
        expect(await findById('habit_goals', goalId)).to.include({ createdByUserId: partnerId, name: 'Read' });
        expect(await findById('pacts', pactId)).to.include({ creatorUserId: partnerId, partnerUserId: null, status: 'active' });
        const members = await Store.pactMembers.getByPactId(pactId);
        expect(members.map(({ userId, role, status }: any) => ({ userId, role, status })))
            .to.deep.equal([{ userId: partnerId, role: 'creator', status: 'active' }]);
        expect((await Store.habitGoals.getByUserId(partnerId)).map((goal) => goal.id)).to.deep.equal([goalId]);
    });

    it('hands a group pact to the member who joined first, and leaves the others as they are', async function run() {
        if (skipTests) this.skip();
        const goalId = await createGoal(ownerId);
        await Promise.all([track(partnerId, goalId), track(thirdId, goalId)]);
        const pactId = await createPact(goalId, 'active');
        await addMember(pactId, partnerId, 'active', 3);
        await addMember(pactId, thirdId, 'active', 9);
        const referred = (userId: string) => Store.referralRewards.getReferredFriends(userId).then((friends) => friends.map((friend) => friend.userId));
        expect((await referred(ownerId)).sort()).to.deep.equal([partnerId, thirdId].sort());

        await Store.users.deleteAccount(ownerId);

        // The new host did not invite the others, but does get credit for whoever joins from now on.
        expect(await referred(thirdId)).to.deep.equal([]);
        expect(await Store.referralRewards.getReferrersOf(partnerId)).to.deep.equal([]);
        const newcomerId = await createUser();
        await addMember(pactId, newcomerId, 'active', 0);
        expect(await referred(thirdId)).to.deep.equal([newcomerId]);
        expect(await Store.referralRewards.getReferrersOf(newcomerId)).to.deep.equal([thirdId]);

        expect((await findById('pacts', pactId)).creatorUserId).to.equal(thirdId);
        expect((await Store.pactMembers.getByPactAndUser(pactId, thirdId)).role).to.equal('creator');
        expect((await Store.pactMembers.getByPactAndUser(pactId, partnerId)).role).to.equal('partner');
    });

    it('prefers a host whose account is not deactivated, but keeps the data when nobody else is left', async function run() {
        if (skipTests) this.skip();
        const goalId = await createGoal(ownerId);
        await Promise.all([track(partnerId, goalId, 9), track(thirdId, goalId, 3)]);
        const pactId = await createPact(goalId, 'active');
        await addMember(pactId, partnerId, 'active', 9);
        await addMember(pactId, thirdId, 'active', 3);
        const challengeId = await createChallenge(goalId, [partnerId, thirdId]);
        await query('UPDATE main.users SET "settingsIsAccountSoftDeleted" = true WHERE id = $1', [partnerId]);

        await Store.users.deleteAccount(ownerId);
        expect((await findById('pacts', pactId)).creatorUserId).to.equal(thirdId);
        expect((await findById('challenges', challengeId)).creatorUserId).to.equal(thirdId);
        expect((await findById('habit_goals', goalId)).createdByUserId).to.equal(thirdId);

        await Store.users.deleteAccount(thirdId);
        expect((await findById('pacts', pactId)).creatorUserId).to.equal(partnerId);
        expect((await findById('habit_goals', goalId)).createdByUserId).to.equal(partnerId);
    });

    it('tells a finished pact from the partner\'s side', async function run() {
        if (skipTests) this.skip();
        const goalId = await createGoal(ownerId);
        await track(partnerId, goalId);
        const completedId = await createPact(goalId, 'completed', {
            partnerUserId: partnerId, creatorCompletionRate: 40, partnerCompletionRate: 90, endReason: 'completed',
        });
        await addMember(completedId, partnerId, 'active', 10);
        const abandonedId = await createPact(goalId, 'abandoned', { partnerUserId: partnerId, endReason: 'abandoned_creator' });
        await addMember(abandonedId, partnerId, 'active', 10);

        await Store.users.deleteAccount(ownerId);

        const completed = await findById('pacts', completedId);
        expect(completed).to.include({ creatorUserId: partnerId, partnerUserId: null, partnerCompletionRate: null });
        expect(Number(completed.creatorCompletionRate)).to.equal(90);
        expect(await findById('pacts', abandonedId)).to.include({ creatorUserId: partnerId, endReason: 'abandoned_partner' });
    });

    it('deletes what only the deleted person used, an unanswered invite included', async function run() {
        if (skipTests) this.skip();
        const goalId = await createGoal(ownerId);
        await track(ownerId, goalId);
        const pactId = await createPact(goalId, 'pending', { partnerUserId: partnerId });
        await addMember(pactId, partnerId, 'pending');

        await Store.users.deleteAccount(ownerId);

        expect(await findById('habit_goals', goalId)).to.equal(undefined);
        expect(await findById('pacts', pactId)).to.equal(undefined);
    });

    it('gives a habit to somebody who still tracks it before somebody who archived it', async function run() {
        if (skipTests) this.skip();
        const goalId = await createGoal(ownerId);
        await track(partnerId, goalId, 30, 'archived');
        await track(thirdId, goalId, 2);
        const checkinId = await checkIn(partnerId, goalId);

        await Store.users.deleteAccount(ownerId);

        expect((await findById('habit_goals', goalId)).createdByUserId).to.equal(thirdId);
        expect((await findById('habit_checkins', checkinId)).userId).to.equal(partnerId);
    });

    it('keeps a check-in whose owner has no tracking row', async function run() {
        if (skipTests) this.skip();
        const goalId = await createGoal(ownerId);
        const checkinId = await checkIn(partnerId, goalId);

        await Store.users.deleteAccount(ownerId);

        expect((await findById('habit_checkins', checkinId)).userId).to.equal(partnerId);
        expect((await findById('habit_goals', goalId)).createdByUserId).to.equal(partnerId);
    });

    it('keeps a challenge going without crediting its new host for the people in it', async function run() {
        if (skipTests) this.skip();
        const goalId = await createGoal(ownerId);
        await Promise.all([track(partnerId, goalId), track(thirdId, goalId)]);
        const challengeId = await createChallenge(goalId, [partnerId, thirdId]);
        const referred = (userId: string) => Store.referralRewards.getReferredFriends(userId)
            .then((friends) => friends.map((friend) => friend.userId).sort());
        expect(await referred(ownerId)).to.deep.equal([partnerId, thirdId].sort());
        expect(await Store.referralRewards.getReferrersOf(thirdId)).to.deep.equal([ownerId]);

        await Store.users.deleteAccount(ownerId);

        expect((await findById('challenges', challengeId)).creatorUserId).to.equal(partnerId);
        expect(await query('SELECT id FROM habits.challenge_members WHERE "challengeId" = $1', [challengeId])).to.have.length(2);
        expect(await referred(partnerId)).to.deep.equal([]);
        expect(await Store.referralRewards.getReferrersOf(thirdId)).to.deep.equal([]);
    });

    // New pods run before the migration that adds the column.
    it('still deletes the account and hands over while handedOverAt does not exist', async function run() {
        if (skipTests) this.skip();
        const goalId = await createGoal(ownerId);
        await track(partnerId, goalId);
        const pactId = await createPact(goalId, 'active');
        await addMember(pactId, partnerId, 'active', 3);
        await query('ALTER TABLE habits.challenges RENAME COLUMN "handedOverAt" TO "handedOverAtHidden"');
        try {
            await Store.users.deleteAccount(ownerId);
        } finally {
            await query('ALTER TABLE habits.challenges RENAME COLUMN "handedOverAtHidden" TO "handedOverAt"');
        }

        expect(await query('SELECT id FROM main.users WHERE id = $1', [ownerId])).to.have.length(0);
        expect((await findById('pacts', pactId)).creatorUserId).to.equal(partnerId);
    });

    describe('a host who took it over leaves (#3730)', () => {
        const membersOf = (pactId: string) => query(
            'SELECT "userId", role, status FROM habits.pact_members WHERE "pactId" = $1 ORDER BY role, "userId"',
            [pactId],
        );

        it('passes a pact to the next member, and ends nothing', async function run() {
            if (skipTests) this.skip();
            const goalId = await createGoal(ownerId);
            await Promise.all([track(partnerId, goalId), track(thirdId, goalId)]);
            const pactId = await createPact(goalId, 'active', { partnerUserId: thirdId });
            await addMember(pactId, partnerId, 'active', 9);
            await addMember(pactId, thirdId, 'active', 3);
            expect(await Store.pacts.passToNextMember(pactId, ownerId), 'whoever started it').to.equal(undefined);

            await Store.users.deleteAccount(ownerId);
            const passedOn = await Store.pacts.passToNextMember(pactId, partnerId);

            expect(passedOn).to.include({
                id: pactId, creatorUserId: thirdId, partnerUserId: null, status: 'active',
            });
            expect(await membersOf(pactId)).to.deep.equal([
                { userId: thirdId, role: 'creator', status: 'active' },
                { userId: partnerId, role: 'partner', status: 'left' },
            ]);
            // Nobody is left to take it, and a second call by the one who left changes nothing.
            expect(await Store.pacts.passToNextMember(pactId, thirdId)).to.equal(undefined);
            expect(await Store.pacts.passToNextMember(pactId, partnerId)).to.equal(undefined);
            expect(await membersOf(pactId)).to.deep.include({ userId: thirdId, role: 'creator', status: 'active' });
        });

        it('still knows, after the digest continues the pact, that its host did not start it', async function run() {
            if (skipTests) this.skip();
            const goalId = await createGoal(ownerId);
            await Promise.all([track(partnerId, goalId), track(thirdId, goalId)]);
            const pactId = await createPact(goalId, 'active', { endDate: new Date() });
            await addMember(pactId, partnerId, 'active', 9);
            await addMember(pactId, thirdId, 'active', 3);
            const continueCycle = async (id: string) => autoContinuePact(
                await findById('pacts', id),
                (await Store.pactMembers.getByPactId(id)).filter((member: any) => member.status === 'active'),
            );
            const ownersCycle = await continueCycle(pactId);
            expect((await findById('pacts', ownersCycle.id)).handedOverAt).to.equal(null);

            await Store.users.deleteAccount(ownerId);
            const next = await continueCycle(ownersCycle.id);

            // Both joined the owner's second cycle at once, so either may host it.
            const [hostId, otherId] = next.creatorUserId === partnerId ? [partnerId, thirdId] : [thirdId, partnerId];
            expect(await Store.referralRewards.getReferredFriends(hostId)).to.deep.equal([]);
            expect((await Store.pacts.passToNextMember(next.id, hostId))?.creatorUserId).to.equal(otherId);
        });

        it('passes a challenge to the next member', async function run() {
            if (skipTests) this.skip();
            const goalId = await createGoal(ownerId);
            await Promise.all([track(partnerId, goalId), track(thirdId, goalId)]);
            const challengeId = await createChallenge(goalId, [partnerId, thirdId]);
            expect((await Store.challenges.getDetailById(challengeId))?.handedOverAt).to.equal(null);
            expect(await Store.challenges.passToNextMember(challengeId, ownerId), 'whoever started it').to.equal(undefined);

            const { handedOverChallenges } = await Store.users.deleteAccount(ownerId);
            expect(handedOverChallenges).to.have.length(1);
            expect(handedOverChallenges[0]).to.include({ id: challengeId, creatorUserId: partnerId, isRunning: true });
            expect((await Store.challenges.getDetailById(challengeId))?.handedOverAt).to.be.a('string');

            expect(await Store.challenges.passToNextMember(challengeId, partnerId))
                .to.include({ id: challengeId, creatorUserId: thirdId, isRunning: true });
            expect((await Store.challenges.getMember(challengeId, partnerId))?.status).to.equal('left');
            expect(await Store.challenges.passToNextMember(challengeId, thirdId)).to.equal(undefined);
            expect((await Store.challenges.getMember(challengeId, thirdId))?.status).to.equal('active');
        });

        it('opens a challenge while handedOverAt does not exist', async function run() {
            if (skipTests) this.skip();
            const challengeId = await createChallenge(await createGoal(ownerId), []);
            await query('ALTER TABLE habits.challenges RENAME COLUMN "handedOverAt" TO "handedOverAtHidden"');
            try {
                expect(await Store.challenges.getDetailById(challengeId)).to.include({ id: challengeId, handedOverAt: null });
            } finally {
                await query('ALTER TABLE habits.challenges RENAME COLUMN "handedOverAtHidden" TO "handedOverAt"');
            }
        });
    });

    it('leaves other people\'s habits and pacts with their owners', async function run() {
        if (skipTests) this.skip();
        const goalId = await createGoal(partnerId);
        await Promise.all([track(ownerId, goalId, 30), track(thirdId, goalId, 20), track(partnerId, goalId, 10)]);

        await Store.users.deleteAccount(ownerId);

        expect((await findById('habit_goals', goalId)).createdByUserId).to.equal(partnerId);
    });
});
