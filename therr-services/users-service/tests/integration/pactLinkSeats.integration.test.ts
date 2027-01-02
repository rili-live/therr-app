/**
 * Integration Tests — pact seats behind a share link (#3009)
 *
 * One unclaimed seat per pact, and one winner per seat, are both the database's guarantees (a
 * partial unique index and a conditional UPDATE), so a stubbed store cannot show them.
 *
 * Prerequisites:
 * - Start infrastructure: docker compose -f docker-compose.infra.yml up -d
 * - Run migrations: npm run migrations:run
 * - Run tests: npm run test:integration
 */
import { randomUUID } from 'crypto';
import { expect } from 'chai';
import bcrypt from 'bcrypt';
import { AccessLevels } from 'therr-js-utilities/constants';
import Store from '../../src/store';
import { ICreateUserParams } from '../../src/store/UsersStore';
import { claimLinkSeat, getLinkSeatExpiry } from '../../src/handlers/helpers/pactLinkSeats';
import {
    getTestConnection,
    closeTestConnection,
    checkConnection,
    cleanupTestData,
} from './testDbConnection';

describe('Integration Tests - pact link seats (#3009)', () => {
    let skipTests = false;
    let creatorId: string;
    let friendId: string;
    let otherId: string;
    let goalId: string;
    let pactId: string;

    const createUser = async (suffix: string) => {
        const params: ICreateUserParams = {
            email: `link-seat-${suffix}@example-test.com`,
            password: await bcrypt.hash('TestPassword123!', 4),
            firstName: 'Link',
            lastName: 'Seat',
            userName: `linkseat${suffix}`,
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
        const goal = await Store.habitGoals.create({ name: 'Link goal', frequencyType: 'daily', createdByUserId: creatorId } as any);
        goalId = goal.id;
        const pact = await Store.pacts.create({
            creatorUserId: creatorId, habitGoalId: goalId, pactType: 'accountability', durationDays: 30,
        } as any);
        pactId = pact.id;
        await Store.pactMembers.create({
            pactId, userId: creatorId, role: 'creator', status: 'active',
        });
    });

    afterEach(async () => {
        if (skipTests) return;
        const { write } = getTestConnection();
        await write.query('DELETE FROM habits.pacts WHERE id = $1', [pactId]);
        await write.query('DELETE FROM habits.habit_goals WHERE id = $1', [goalId]);
        await cleanupTestData('users', { id: creatorId });
        await cleanupTestData('users', { id: friendId });
        await cleanupTestData('users', { id: otherId });
    });

    after(async () => {
        await closeTestConnection();
    });

    const reserve = (expiresAt = getLinkSeatExpiry()) => Store.pactLinkSeats.reserve(pactId, randomUUID(), expiresAt, creatorId);

    it('keeps one unclaimed link per pact, and sharing again revives an expired one', async () => {
        if (skipTests) return;
        const first = await reserve(new Date(Date.now() - 1000));
        expect(await claimLinkSeat(first.token, friendId)).to.include({ outcome: 'expired' });

        const again = await reserve();
        expect(first.wasCreated).to.equal(true);
        expect(again).to.include({ wasCreated: false, id: first.id, token: first.token });
        expect(await claimLinkSeat(first.token, friendId)).to.include({ outcome: 'invited', pactId });
    });

    it('gives the seat to one of two people who claim it at once', async () => {
        if (skipTests) return;
        const seat = await reserve();

        const outcomes = await Promise.all([friendId, otherId].map((id) => claimLinkSeat(seat.token, id)));

        expect(outcomes.map(({ outcome }) => outcome).sort()).to.deep.equal(['invited', 'not-redeemable']);
        const members = await Store.pactMembers.getByPactId(pactId);
        const partners = members.filter((member: any) => member.role === 'partner');
        expect(partners).to.have.length(1);
        expect(partners[0]).to.include({ status: 'pending', invitedVia: 'link' });
    });

    it('counts toward the solo unlock when sent, once, before and after it is claimed', async () => {
        if (skipTests) return;
        const count = () => Store.pactMembers.countDistinctInvitedByCreator(creatorId);
        expect(await count()).to.equal(0);

        const seat = await reserve();
        await reserve();
        expect(await count()).to.equal(1);

        await claimLinkSeat(seat.token, friendId);
        expect(await count()).to.equal(1);

        // The first seat is spent, so the next share is a new link.
        expect((await reserve()).token).to.not.equal(seat.token);
        expect(await count()).to.equal(2);
    });

    it('goes with the pact, and outlives the account that claimed it', async () => {
        if (skipTests) return;
        const seat = await reserve();
        await claimLinkSeat(seat.token, friendId);

        await cleanupTestData('users', { id: friendId });
        const spent = await Store.pactLinkSeats.getByToken(seat.token);
        expect(spent?.claimedByUserId).to.equal(null);
        expect(spent?.claimedAt).to.not.equal(null);

        await getTestConnection().write.query('DELETE FROM habits.pacts WHERE id = $1', [pactId]);
        expect(await Store.pactLinkSeats.getByToken(seat.token)).to.equal(undefined);
    });
});
