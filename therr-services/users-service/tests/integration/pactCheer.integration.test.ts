/**
 * Integration Tests — one cheer per sender, member, pact and day (#3862)
 *
 * The limit is a primary key derived in SQL, which a stubbed store cannot show.
 *
 * Prerequisites: see pactHost.integration.test.ts
 */
import { expect } from 'chai';
import { randomUUID } from 'crypto';
import { AccessLevels } from 'therr-js-utilities/constants';
import Store from '../../src/store';
import { getTestConnection, closeTestConnection, checkConnection } from './testDbConnection';

describe('Integration Tests - pact cheers (#3862)', () => {
    let skipTests = false;
    let userIds: string[] = [];
    let pactId: string;

    const createUser = async (): Promise<string> => {
        const suffix = randomUUID().slice(0, 12);
        const [user] = await Store.users.createUser({
            email: `pact-cheer-${suffix}@example-test.com`,
            password: randomUUID(), // nobody signs in as them
            firstName: 'First',
            lastName: 'Last',
            userName: `pactcheer${suffix}`,
            hasAgreedToTerms: true,
            accessLevels: JSON.stringify([AccessLevels.DEFAULT, AccessLevels.EMAIL_VERIFIED]),
            verificationCodes: JSON.stringify({ email: {} }),
        } as any);
        userIds.push(user.id);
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
        await createUser();
        await createUser();
        await createUser();
        const goal = await Store.habitGoals.create({ name: 'Read', createdByUserId: userIds[0] } as any);
        const pact = await Store.pacts.create({ creatorUserId: userIds[0], habitGoalId: goal.id, durationDays: 30 } as any);
        pactId = pact.id;
    });

    afterEach(async () => {
        if (skipTests) return;
        await getTestConnection().write.query('DELETE FROM main.users WHERE id = ANY($1::uuid[])', [userIds]);
        userIds = [];
    });

    after(async () => {
        await closeTestConnection();
    });

    it('records one of several simultaneous taps, and allows another member, day or direction', async function run() {
        if (skipTests) this.skip();
        const [sender, member, third] = userIds;
        const cheer = (userId: string, targetUserId: string, localDate = '2026-12-28') => Store.pactActivities.createCheer({
            pactId, userId, targetUserId, localDate,
        });

        const taps = await Promise.all([1, 2, 3, 4, 5].map(() => cheer(sender, member)));
        expect(taps.filter(Boolean)).to.have.length(1);
        expect(await cheer(sender, member)).to.equal(undefined);

        expect(await cheer(sender, third)).to.be.an('object');
        expect(await cheer(member, sender)).to.be.an('object');
        expect(await cheer(sender, member, '2026-12-29')).to.be.an('object');

        expect(await Store.pactActivities.getCheeredUserIds(pactId, sender, '2026-12-28')).to.have.members([member, third]);
        expect(await Store.pactActivities.getCheeredUserIds(pactId, sender, '2026-12-29')).to.deep.equal([member]);
        expect(await Store.pactActivities.getCheeredUserIds(pactId, third, '2026-12-28')).to.deep.equal([]);
    });

    it('can be sent again once it was taken back', async function run() {
        if (skipTests) this.skip();
        const params = {
            pactId, userId: userIds[0], targetUserId: userIds[1], localDate: '2026-12-28',
        };
        const first = await Store.pactActivities.createCheer(params);
        await Store.pactActivities.deleteById(first.id);
        expect(await Store.pactActivities.createCheer(params)).to.be.an('object');
    });
});
