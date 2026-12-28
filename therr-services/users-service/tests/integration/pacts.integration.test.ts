/**
 * Integration Tests for Users Service - Pact resolution from a habit goal
 *
 * `PactsStore.getActiveByUserAndHabitGoal` is how a check-in finds the pacts it counts
 * toward — clients log a check-in against a habit goal, never a pact. Getting its
 * predicate wrong silently mis-attributes check-ins and mis-fires partner notifications,
 * and the predicate mixes a LEFT JOIN with an OR fallback, which is exactly the shape a
 * query-string assertion cannot verify. So it runs against a real database here.
 *
 * Prerequisites:
 * - Start infrastructure: docker compose -f docker-compose.infra.yml up -d
 * - Run migrations: npm run migrations:run
 * - Run tests: npm run test:integration
 */
import { expect } from 'chai';
import bcrypt from 'bcrypt';
import { AccessLevels } from 'therr-js-utilities/constants';
import UsersStore, { ICreateUserParams } from '../../src/store/UsersStore';
import PactsStore from '../../src/store/PactsStore';
import PactMembersStore from '../../src/store/PactMembersStore';
import HabitPausesStore from '../../src/store/HabitPausesStore';
import HabitGoalsStore from '../../src/store/HabitGoalsStore';
import UserHabitsStore from '../../src/store/UserHabitsStore';
import {
    getTestConnection,
    closeTestConnection,
    checkConnection,
    cleanupTestData,
} from './testDbConnection';

describe('Integration Tests - Pact resolution from a habit goal', () => {
    const TEST_EMAIL_PREFIX = 'pact-res-';
    const TEST_EMAIL_DOMAIN = '@example-test.com';

    let usersStore: UsersStore;
    let pactsStore: PactsStore;
    let pactMembersStore: PactMembersStore;
    let habitGoalsStore: HabitGoalsStore;
    let userHabitsStore: UserHabitsStore;
    let skipTests = false;

    let createdUserIds: string[] = [];
    let createdGoalIds: string[] = [];
    let createdPactIds: string[] = [];

    before(async () => {
        const isConnected = await checkConnection();
        if (!isConnected) {
            console.log('\n⚠️  Database not available. Skipping integration tests.\n');
            skipTests = true;
            return;
        }

        const connection = getTestConnection();
        usersStore = new UsersStore(connection);
        pactsStore = new PactsStore(connection);
        pactMembersStore = new PactMembersStore(connection);
        habitGoalsStore = new HabitGoalsStore(connection);
        userHabitsStore = new UserHabitsStore(connection);
    });

    afterEach(async () => {
        if (skipTests) return;

        const connection = getTestConnection();

        // user_habits, pact_members -> pacts -> habit_goals -> users (FK order)
        await Promise.all(createdUserIds.map((userId) => connection.write
            .query('DELETE FROM "habits"."user_habits" WHERE "userId" = $1', [userId])
            .catch(() => null)));
        await Promise.all(createdPactIds.map((pactId) => connection.write
            .query('DELETE FROM "habits"."pact_members" WHERE "pactId" = $1', [pactId])
            .catch(() => null)));
        await Promise.all(createdPactIds.map((pactId) => connection.write
            .query('DELETE FROM "habits"."pacts" WHERE "id" = $1', [pactId])
            .catch(() => null)));
        await Promise.all(createdGoalIds.map((goalId) => connection.write
            .query('DELETE FROM "habits"."habit_goals" WHERE "id" = $1', [goalId])
            .catch(() => null)));
        await Promise.all(createdUserIds.map(async (userId) => {
            try {
                await cleanupTestData('users', { id: userId });
            } catch {
                // Ignore cleanup errors
            }
        }));

        createdPactIds = [];
        createdGoalIds = [];
        createdUserIds = [];
    });

    after(async () => {
        await closeTestConnection();
    });

    const createTestUser = async (suffix: string): Promise<any> => {
        const hashedPassword = await bcrypt.hash('TestPassword123!', 10);
        const testUser: ICreateUserParams = {
            email: `${TEST_EMAIL_PREFIX}${suffix}${TEST_EMAIL_DOMAIN}`,
            password: hashedPassword,
            firstName: `First${suffix}`,
            lastName: `Last${suffix}`,
            userName: `pactres${suffix}`,
            hasAgreedToTerms: true,
            accessLevels: JSON.stringify([AccessLevels.DEFAULT, AccessLevels.EMAIL_VERIFIED]),
            verificationCodes: JSON.stringify({ email: {} }),
        };

        const createdUsers = await usersStore.createUser(testUser);
        createdUserIds.push(createdUsers[0].id);
        return createdUsers[0];
    };

    const createGoal = async (creatorUserId: string, name = 'Pact resolution test goal') => {
        const goal = await habitGoalsStore.create({
            name,
            frequencyType: 'daily',
            createdByUserId: creatorUserId,
        });
        createdGoalIds.push(goal.id);
        return goal;
    };

    const createActivePact = async (creatorUserId: string, partnerUserId: string, habitGoalId: string) => {
        const pact = await pactsStore.create({
            creatorUserId,
            partnerUserId,
            habitGoalId,
            startDate: new Date(),
            durationDays: 30,
        });
        createdPactIds.push(pact.id);
        await pactsStore.update(pact.id, { status: 'active' });
        return pact;
    };

    // The digest's expiry sweep runs nightly, so a pact that reached its endDate keeps
    // status='active' until the next run. Both callers of this store method read that
    // window wrong: renewal refused the finished pact as a still-live cycle, and a
    // check-in logged the next morning was attributed to a pact that had already ended.
    // The predicate mixes with the LEFT JOIN and OR fallback above, which is exactly the
    // shape the query-string unit tests cannot verify — so it is pinned here.
    it('does not resolve a pact whose endDate has passed, even while status is still active', async () => {
        if (skipTests) return;

        const creator = await createTestUser('h1');
        const partner = await createTestUser('h2');
        const goal = await createGoal(creator.id);
        const pact = await createActivePact(creator.id, partner.id, goal.id);

        await pactMembersStore.create({
            pactId: pact.id, userId: creator.id, role: 'creator', status: 'active',
        });
        await pactMembersStore.create({
            pactId: pact.id, userId: partner.id, role: 'partner', status: 'active',
        });

        // Still 'active' — this is the un-swept state, not an expired one.
        await pactsStore.update(pact.id, { endDate: new Date(Date.now() - 24 * 60 * 60 * 1000) });

        expect(await pactsStore.getActiveByUserAndHabitGoal(creator.id, goal.id)).to.deep.equal([]);
        expect(await pactsStore.getActiveByUserAndHabitGoal(partner.id, goal.id)).to.deep.equal([]);
    });

    describe('the pacts that cover a person\'s own streak (#3832)', () => {
        const coveringIds = async (userId: string, goalId: string) => (await pactsStore.getCoveringByUserAndHabitGoal(userId, goalId))
            .map(({ id }) => id).sort();

        it('include running and ended ones, not pending ones or one they left', async () => {
            if (skipTests) return;

            const creator = await createTestUser('cov1');
            const partner = await createTestUser('cov2');
            const goal = await createGoal(creator.id);
            const otherGoal = await createGoal(creator.id, 'Another goal');
            const makePact = async (status: string, goalId = goal.id) => {
                const pact = await createActivePact(creator.id, partner.id, goalId);
                await pactMembersStore.create({
                    pactId: pact.id, userId: creator.id, role: 'creator', status: 'active',
                });
                await pactMembersStore.create({
                    pactId: pact.id, userId: partner.id, role: 'partner', status: 'active',
                });
                await pactsStore.update(pact.id, { status });
                return pact.id;
            };
            const running = await makePact('active');
            const completed = await makePact('completed');
            const expired = await makePact('expired');
            await makePact('pending');
            await makePact('completed', otherGoal.id);
            await pactMembersStore.leave(expired, partner.id);

            expect(await coveringIds(creator.id, goal.id)).to.deep.equal([running, completed, expired].sort());
            // `create` leaves it empty and `activate` sets it, also for someone who comes back.
            const joined = async () => (await pactsStore.getCoveringByUserAndHabitGoal(creator.id, goal.id)).find(({ id }) => id === running)?.joinedAt;
            expect(await joined()).to.equal(null);
            await pactMembersStore.activate(running, creator.id);
            const joinedAt = await joined();
            expect(joinedAt).to.be.an.instanceOf(Date);

            // Again while active: the day stays. After they left and came back: a new one.
            await pactMembersStore.activate(running, creator.id);
            expect(await joined()).to.deep.equal(joinedAt);
            await pactMembersStore.leave(running, creator.id);
            await pactMembersStore.activate(running, creator.id);
            expect((await joined())?.getTime()).to.be.above((joinedAt as Date).getTime());
            // `pacts.partnerUserId` still names them on the one they left.
            expect(await coveringIds(partner.id, goal.id)).to.deep.equal([running, completed].sort());
        });

        it('fall back to the creator and partner columns for a pact without member rows', async () => {
            if (skipTests) return;

            const creator = await createTestUser('cov3');
            const partner = await createTestUser('cov4');
            const stranger = await createTestUser('cov5');
            const goal = await createGoal(creator.id);
            const pact = await createActivePact(creator.id, partner.id, goal.id);
            await pactsStore.update(pact.id, { status: 'completed' });

            expect(await coveringIds(partner.id, goal.id)).to.deep.equal([pact.id]);
            expect(await coveringIds(stranger.id, goal.id)).to.deep.equal([]);
        });
    });

    it('records and reads back a pause that is already over (#3736, #3830)', async () => {
        if (skipTests) return;

        const user = await createTestUser('pau1');
        const goal = await createGoal(user.id);
        const pauses = new HabitPausesStore(getTestConnection());
        await pauses.createClosed({
            userId: user.id, habitGoalId: goal.id, pausedOn: '2026-12-28', resumedOn: '2027-01-01', streakAtPause: 6,
        });

        expect(await pauses.getLastClosed(user.id, goal.id)).to.include({ pausedOn: '2026-12-28', resumedOn: '2027-01-01', streakAtPause: 6 });
        const pairs = [{ userId: user.id, habitGoalId: goal.id }];
        const overlapping = async (from: string, upTo: string) => (await pauses.getOverlappingForPairs(pairs, from, upTo)).length;
        expect(await overlapping('2026-12-31', '2027-01-05')).to.equal(1);
        expect(await overlapping('2027-01-01', '2027-01-05')).to.equal(0);
        expect(await overlapping('2026-12-01', '2026-12-27')).to.equal(0);
    });

    // A pact with no endDate has no cycle to have finished, so the date predicate must
    // not swallow it — `shouldExpirePact` treats a null endDate the same way.
    it('still resolves an open-ended pact that has no endDate', async () => {
        if (skipTests) return;

        const creator = await createTestUser('i1');
        const partner = await createTestUser('i2');
        const goal = await createGoal(creator.id);

        // `create` derives endDate from startDate, so omitting startDate is how a row
        // legitimately ends up with a null endDate — no need to force one in.
        const pact = await pactsStore.create({
            creatorUserId: creator.id,
            partnerUserId: partner.id,
            habitGoalId: goal.id,
            durationDays: 30,
        });
        createdPactIds.push(pact.id);
        await pactsStore.update(pact.id, { status: 'active' });
        expect(pact.endDate).to.equal(null);

        await pactMembersStore.create({
            pactId: pact.id, userId: creator.id, role: 'creator', status: 'active',
        });

        const forCreator = await pactsStore.getActiveByUserAndHabitGoal(creator.id, goal.id);
        expect(forCreator.map((p: any) => p.id)).to.deep.equal([pact.id]);
    });

    it('resolves an active pact for a member whose membership is active', async () => {
        if (skipTests) return;

        const creator = await createTestUser('a1');
        const partner = await createTestUser('a2');
        const goal = await createGoal(creator.id);
        const pact = await createActivePact(creator.id, partner.id, goal.id);

        await pactMembersStore.create({
            pactId: pact.id, userId: creator.id, role: 'creator', status: 'active',
        });
        await pactMembersStore.create({
            pactId: pact.id, userId: partner.id, role: 'partner', status: 'active',
        });

        const forPartner = await pactsStore.getActiveByUserAndHabitGoal(partner.id, goal.id);

        expect(forPartner.map((p: any) => p.id)).to.deep.equal([pact.id]);
    });

    // The regression: declining an already-active 1:1 pact marks the member `left` but
    // leaves `pacts.partnerUserId` pointing at them. Treating that column as an
    // alternative to membership went on crediting their check-ins to the pact they left,
    // and pushing "your accountability partner checked in" to the creator.
    it('does not resolve a pact for a member who left it, even though partnerUserId still names them', async () => {
        if (skipTests) return;

        const creator = await createTestUser('b1');
        const partner = await createTestUser('b2');
        const goal = await createGoal(creator.id);
        const pact = await createActivePact(creator.id, partner.id, goal.id);

        await pactMembersStore.create({
            pactId: pact.id, userId: creator.id, role: 'creator', status: 'active',
        });
        await pactMembersStore.create({
            pactId: pact.id, userId: partner.id, role: 'partner', status: 'left',
        });

        const forPartner = await pactsStore.getActiveByUserAndHabitGoal(partner.id, goal.id);
        expect(forPartner).to.deep.equal([]);

        // The creator is unaffected — the pact keeps running for everyone else.
        const forCreator = await pactsStore.getActiveByUserAndHabitGoal(creator.id, goal.id);
        expect(forCreator.map((p: any) => p.id)).to.deep.equal([pact.id]);
    });

    // `getByUserId` is the user's pact list. A member who left a pact that carries on without
    // them got it back with the pact's own status — still `active` — so the app showed them a
    // running pact they had walked out of.
    it('does not list a still-running pact the user left', async () => {
        if (skipTests) return;

        const creator = await createTestUser('l1');
        const leaver = await createTestUser('l2');
        const goal = await createGoal(creator.id);
        const pact = await createActivePact(creator.id, leaver.id, goal.id);

        await pactMembersStore.create({
            pactId: pact.id, userId: creator.id, role: 'creator', status: 'active',
        });
        await pactMembersStore.create({
            pactId: pact.id, userId: leaver.id, role: 'partner', status: 'left',
        });

        expect(await pactsStore.getByUserId(leaver.id)).to.deep.equal([]);
        const forCreator = await pactsStore.getByUserId(creator.id);
        expect(forCreator.map((p: any) => p.id)).to.deep.equal([pact.id]);
    });

    // The 1:1 abandoner's own member row is `left` as well. Once the pact has ended it is
    // history, and must stay in their list.
    it('still lists an ended pact to the member who left it', async () => {
        if (skipTests) return;

        const creator = await createTestUser('m1');
        const partner = await createTestUser('m2');
        const goal = await createGoal(creator.id);
        const pact = await createActivePact(creator.id, partner.id, goal.id);

        await pactMembersStore.create({
            pactId: pact.id, userId: creator.id, role: 'creator', status: 'left',
        });
        await pactMembersStore.create({
            pactId: pact.id, userId: partner.id, role: 'partner', status: 'active',
        });
        await pactsStore.update(pact.id, { status: 'abandoned' });

        const forCreator = await pactsStore.getByUserId(creator.id);
        expect(forCreator.map((p: any) => p.id)).to.deep.equal([pact.id]);
    });

    // A legacy 1:1 pact with no pact_members rows has a NULL member status after the LEFT
    // JOIN, which a negated predicate would turn into NULL and silently drop.
    it('still lists a pact with no member rows to its creator and partner', async () => {
        if (skipTests) return;

        const creator = await createTestUser('n1');
        const partner = await createTestUser('n2');
        const goal = await createGoal(creator.id);
        const pact = await createActivePact(creator.id, partner.id, goal.id);

        expect((await pactsStore.getByUserId(creator.id)).map((p: any) => p.id)).to.deep.equal([pact.id]);
        expect((await pactsStore.getByUserId(partner.id)).map((p: any) => p.id)).to.deep.equal([pact.id]);
    });

    it('does not resolve a pact for an invitee who has not accepted yet', async () => {
        if (skipTests) return;

        const creator = await createTestUser('c1');
        const partner = await createTestUser('c2');
        const goal = await createGoal(creator.id);
        const pact = await createActivePact(creator.id, partner.id, goal.id);

        await pactMembersStore.create({
            pactId: pact.id, userId: creator.id, role: 'creator', status: 'active',
        });
        await pactMembersStore.create({
            pactId: pact.id, userId: partner.id, role: 'partner', status: 'pending',
        });

        const forPartner = await pactsStore.getActiveByUserAndHabitGoal(partner.id, goal.id);

        expect(forPartner).to.deep.equal([]);
    });

    // Pacts created before habits.pact_members existed have no member rows at all, so the
    // creator/partner columns are the only record of who is in them.
    it('falls back to the creator/partner columns when the pact has no member rows', async () => {
        if (skipTests) return;

        const creator = await createTestUser('d1');
        const partner = await createTestUser('d2');
        const goal = await createGoal(creator.id);
        const pact = await createActivePact(creator.id, partner.id, goal.id);

        const forCreator = await pactsStore.getActiveByUserAndHabitGoal(creator.id, goal.id);
        const forPartner = await pactsStore.getActiveByUserAndHabitGoal(partner.id, goal.id);

        expect(forCreator.map((p: any) => p.id)).to.deep.equal([pact.id]);
        expect(forPartner.map((p: any) => p.id)).to.deep.equal([pact.id]);
    });

    it('does not resolve a pact for someone who is neither a member nor named on it', async () => {
        if (skipTests) return;

        const creator = await createTestUser('e1');
        const partner = await createTestUser('e2');
        const stranger = await createTestUser('e3');
        const goal = await createGoal(creator.id);
        const pact = await createActivePact(creator.id, partner.id, goal.id);

        await pactMembersStore.create({
            pactId: pact.id, userId: creator.id, role: 'creator', status: 'active',
        });

        const forStranger = await pactsStore.getActiveByUserAndHabitGoal(stranger.id, goal.id);

        expect(forStranger).to.deep.equal([]);
    });

    it('returns every active pact a goal backs, earliest start first', async () => {
        if (skipTests) return;

        const creator = await createTestUser('f1');
        const partner = await createTestUser('f2');
        const goal = await createGoal(creator.id);

        const older = await createActivePact(creator.id, partner.id, goal.id);
        const newer = await createActivePact(creator.id, partner.id, goal.id);
        await pactsStore.update(older.id, { startDate: new Date('2026-01-01T00:00:00Z') });
        await pactsStore.update(newer.id, { startDate: new Date('2026-06-01T00:00:00Z') });

        await Promise.all([older, newer].map((p) => pactMembersStore.create({
            pactId: p.id, userId: creator.id, role: 'creator', status: 'active',
        })));

        const resolved = await pactsStore.getActiveByUserAndHabitGoal(creator.id, goal.id);

        expect(resolved.map((p: any) => p.id)).to.deep.equal([older.id, newer.id]);
    });
    // The open-pact announcement goes to people on the same habit who have no pact on it. That
    // check used to look only at pacts on the exact goal row the habit matched through, so someone
    // tracking their own "Morning run" while already partnered on another "Morning run" goal was
    // still pushed a stranger's pact.
    it('does not announce an open pact to someone already partnered on the same habit through another goal', async () => {
        if (skipTests) return;

        // Unique per run so rows left in a shared dev database cannot match.
        const habitName = `Open pact announce ${Date.now()}`;
        const creator = await createTestUser('o1');
        const looking = await createTestUser('o2');
        const partnered = await createTestUser('o3');
        const partner = await createTestUser('o4');

        const openGoal = await createGoal(creator.id, habitName);
        const openPact = await pactsStore.create({ creatorUserId: creator.id, habitGoalId: openGoal.id, durationDays: 30 });
        createdPactIds.push(openPact.id);
        await pactMembersStore.create({
            pactId: openPact.id, userId: creator.id, role: 'creator', status: 'active',
        });

        // Both track the habit through their own goal, named the same up to case and spacing.
        const lookingGoal = await createGoal(looking.id, `  ${habitName.toUpperCase()} `);
        await userHabitsStore.getOrCreate(looking.id, lookingGoal.id);
        const partneredGoal = await createGoal(partnered.id, habitName.toLowerCase());
        await userHabitsStore.getOrCreate(partnered.id, partneredGoal.id);

        // ...but one of them is already in a running pact on a third goal for the same habit.
        const otherGoal = await createGoal(partner.id, habitName);
        const otherPact = await createActivePact(partner.id, partnered.id, otherGoal.id);
        await pactMembersStore.create({
            pactId: otherPact.id, userId: partner.id, role: 'creator', status: 'active',
        });
        await pactMembersStore.create({
            pactId: otherPact.id, userId: partnered.id, role: 'partner', status: 'active',
        });

        const prospects = await pactsStore.getInterestedUsersForOpenPact(
            openPact.id,
            { templateKey: null, normalizedName: habitName.toLowerCase() },
            false,
            50,
        );
        const ids = prospects.map((row) => row.userId);

        expect(ids).to.include(looking.id);
        expect(ids).to.not.include(partnered.id);
        expect(ids).to.not.include(creator.id);
    });

    // #3562: addPactMembers lets a past member be invited again, but their old row is still there
    // and UNIQUE (pactId, userId) rejected a second insert, which failed the whole batch. A stubbed
    // store cannot see that index, so the re-invite is pinned here against the real table.
    describe('invitePartnersBulk', () => {
        it('re-invites a member who left as one fresh pending row, alongside a new invitee', async () => {
            if (skipTests) return;

            const creator = await createTestUser('r1');
            const pastMember = await createTestUser('r2');
            const newcomer = await createTestUser('r3');
            const goal = await createGoal(creator.id);
            const pact = await createActivePact(creator.id, pastMember.id, goal.id);

            await pactMembersStore.create({
                pactId: pact.id, userId: creator.id, role: 'creator', status: 'active',
            });
            await pactMembersStore.create({
                pactId: pact.id, userId: pastMember.id, role: 'partner', status: 'active', joinedAt: new Date(),
            });
            await pactMembersStore.update(
                (await pactMembersStore.getByPactAndUser(pact.id, pastMember.id)).id,
                { claimToken: 'old-token-3562', claimCode: 'OLD3562', claimTokenExpiresAt: new Date() },
            );
            await pactMembersStore.leave(pact.id, pastMember.id);

            const invited = await pactMembersStore.invitePartnersBulk(pact.id, [pastMember.id, newcomer.id]);

            expect(invited.map((m: any) => m.userId).sort()).to.deep.equal([pastMember.id, newcomer.id].sort());
            const rows = (await pactMembersStore.getByPactId(pact.id)).filter((m: any) => m.userId === pastMember.id);
            expect(rows).to.have.length(1);
            expect(rows[0].status).to.equal('pending');
            expect(rows[0].role).to.equal('partner');
            expect(rows[0].leftAt).to.equal(null);
            expect(rows[0].joinedAt).to.equal(null);
            expect(rows[0].claimToken).to.equal(null);
            expect(rows[0].claimCode).to.equal(null);
            expect(rows[0].claimTokenExpiresAt).to.equal(null);
            const newRow = await pactMembersStore.getByPactAndUser(pact.id, newcomer.id);
            expect(newRow.status).to.equal('pending');
        });

        it('does not bring back the charity pledge a past member made before leaving', async () => {
            if (skipTests) return;

            const creator = await createTestUser('p1');
            const pastMember = await createTestUser('p2');
            const goal = await createGoal(creator.id);
            const pact = await createActivePact(creator.id, pastMember.id, goal.id);

            await pactMembersStore.create({
                pactId: pact.id, userId: pastMember.id, role: 'partner', status: 'active', joinedAt: new Date(),
            });
            await pactMembersStore.setPledge(pact.id, pastMember.id, { pledgedAt: '2026-01-01T00:00:00.000Z' } as any);
            expect((await pactMembersStore.getByPactAndUser(pact.id, pastMember.id)).pledge).to.not.equal(null);
            await pactMembersStore.leave(pact.id, pastMember.id);

            await pactMembersStore.invitePartnersBulk(pact.id, [pastMember.id]);

            expect((await pactMembersStore.getByPactAndUser(pact.id, pastMember.id)).pledge).to.equal(null);
        });

        it('re-invites a removed member', async () => {
            if (skipTests) return;

            const creator = await createTestUser('s1');
            const removed = await createTestUser('s2');
            const goal = await createGoal(creator.id);
            const pact = await createActivePact(creator.id, removed.id, goal.id);

            await pactMembersStore.create({
                pactId: pact.id, userId: removed.id, role: 'partner', status: 'active',
            });
            await pactMembersStore.remove(pact.id, removed.id);

            const invited = await pactMembersStore.invitePartnersBulk(pact.id, [removed.id]);

            expect(invited).to.have.length(1);
            expect(invited[0].status).to.equal('pending');
        });

        it('leaves an active or pending member untouched and does not return them', async () => {
            if (skipTests) return;

            const creator = await createTestUser('t1');
            const active = await createTestUser('t2');
            const pending = await createTestUser('t3');
            const goal = await createGoal(creator.id);
            const pact = await createActivePact(creator.id, active.id, goal.id);

            const activeRow = await pactMembersStore.create({
                pactId: pact.id, userId: active.id, role: 'partner', status: 'active', joinedAt: new Date(),
            });
            const pendingRow = await pactMembersStore.create({
                pactId: pact.id, userId: pending.id, role: 'partner', status: 'pending',
            });

            const invited = await pactMembersStore.invitePartnersBulk(pact.id, [active.id, pending.id]);

            expect(invited).to.deep.equal([]);
            const activeAfter = await pactMembersStore.getById(activeRow.id);
            expect(activeAfter.status).to.equal('active');
            expect(activeAfter.joinedAt).to.not.equal(null);
            const pendingAfter = await pactMembersStore.getById(pendingRow.id);
            expect(new Date(pendingAfter.invitedAt).getTime()).to.equal(new Date(pendingRow.invitedAt).getTime());
        });
    });
});
