/**
 * Integration Tests — handing a pact to another member (#3871), and which quiet hosts are warned
 * before one passes on (#3872)
 *
 * And who keeps the credit for inviting its members, however it passes on (#3906), and who the
 * reminders about an unanswered invite go to and name (#3918).
 *
 * One host per pact, and one warning per quiet spell, are decided by single SQL statements, which a
 * stubbed store cannot show.
 *
 * Prerequisites:
 * - Start infrastructure: docker compose -f docker-compose.infra.yml up -d
 * - Run migrations: npm run migrations:run
 * - Run tests: npm run test:integration
 */
import { expect } from 'chai';
import { randomUUID } from 'crypto';
import { AccessLevels, BrandVariations } from 'therr-js-utilities/constants';
import Store from '../../src/store';
import { JOINABLE_PACT_STATUSES } from '../../src/utilities/openPacts';
import { autoContinuePact } from '../../src/handlers/helpers/pactAutoContinue';
import { claimLinkSeat } from '../../src/handlers/helpers/pactLinkSeats';
import { getTestConnection, closeTestConnection, checkConnection } from './testDbConnection';

const DAY_MS = 24 * 60 * 60 * 1000;
const daysAgo = (days: number) => new Date(Date.now() - days * DAY_MS);

describe('Integration Tests - who hosts a pact (#3871, #3872)', () => {
    let skipTests = false;
    let userIds: string[] = [];
    let hostId: string;
    let memberId: string;
    let thirdId: string;
    let pactId: string;

    const query = (sql: string, bindings: any[] = []) => getTestConnection().write.query(sql, bindings).then((response) => response.rows);

    const createUser = async (): Promise<string> => {
        const suffix = randomUUID().slice(0, 12);
        const [user] = await Store.users.createUser({
            email: `pact-host-${suffix}@example-test.com`,
            password: randomUUID(), // nobody signs in as them
            firstName: 'First',
            lastName: 'Last',
            userName: `pacthost${suffix}`,
            hasAgreedToTerms: true,
            accessLevels: JSON.stringify([AccessLevels.DEFAULT, AccessLevels.EMAIL_VERIFIED]),
            verificationCodes: JSON.stringify({ email: {} }),
        } as any);
        userIds.push(user.id);
        return user.id;
    };

    const addMember = (userId: string, role: string, status = 'active') => Store.pactMembers.create({
        pactId, userId, role, status, joinedAt: daysAgo(20),
    } as any);

    const findPact = () => query('SELECT * FROM habits.pacts WHERE id = $1', [pactId]).then((rows) => rows[0]);
    const findRoles = () => query('SELECT "userId", role, status FROM habits.pact_members WHERE "pactId" = $1', [pactId])
        .then((rows) => Object.fromEntries(rows.map((row) => [row.userId, `${row.role}:${row.status}`])));

    before(async () => {
        skipTests = !(await checkConnection());
        if (skipTests) {
            console.log('\n⚠️  Database not available. Skipping integration tests.\n');
        }
    });

    beforeEach(async () => {
        if (skipTests) return;
        hostId = await createUser();
        memberId = await createUser();
        thirdId = await createUser();
        const goal = await Store.habitGoals.create({ name: 'Read', createdByUserId: hostId } as any);
        const pact = await Store.pacts.create({ creatorUserId: hostId, habitGoalId: goal.id, durationDays: 30 } as any);
        pactId = pact.id;
        await Store.pacts.update(pactId, { status: 'active', partnerUserId: memberId } as any);
        await addMember(hostId, 'creator');
        await addMember(memberId, 'partner');
    });

    afterEach(async () => {
        if (skipTests) return;
        await query('DELETE FROM main.users WHERE id = ANY($1::uuid[])', [userIds]);
        userIds = [];
    });

    after(async () => {
        await closeTestConnection();
    });

    describe('handToMember', () => {
        it('swaps the two roles, and names the former host as the partner of a pact between two', async function run() {
            if (skipTests) this.skip();

            const handedOver = await Store.pacts.handToMember(pactId, hostId, memberId);

            expect(handedOver).to.include({ creatorUserId: memberId, partnerUserId: hostId, status: 'active' });
            expect(handedOver.handedOverAt).to.not.equal(null);
            expect(await findRoles()).to.deep.equal({ [hostId]: 'partner:active', [memberId]: 'creator:active' });
        });

        it('leaves the named partner alone when a third member takes it', async function run() {
            if (skipTests) this.skip();
            await addMember(thirdId, 'partner');

            expect(await Store.pacts.handToMember(pactId, hostId, thirdId)).to.include({ creatorUserId: thirdId, partnerUserId: memberId });
        });

        it('lets the new host leave without ending it, and it goes back to who is still there', async function run() {
            if (skipTests) this.skip();
            await Store.pacts.handToMember(pactId, hostId, memberId);

            expect(await Store.pacts.passToNextMember(pactId, memberId)).to.include({ creatorUserId: hostId, status: 'active' });
            expect(await findRoles()).to.deep.equal({ [hostId]: 'creator:active', [memberId]: 'partner:left' });
        });

        it('leaves exactly one host when two handovers happen at once', async function run() {
            if (skipTests) this.skip();
            await addMember(thirdId, 'partner');

            const results = await Promise.all([
                Store.pacts.handToMember(pactId, hostId, memberId),
                Store.pacts.handToMember(pactId, hostId, thirdId),
            ]);

            const written = results.filter(Boolean);
            expect(written).to.have.length(1);
            expect((await findPact()).creatorUserId).to.equal(written[0].creatorUserId);
            const hosts = Object.entries(await findRoles()).filter(([, role]) => role === 'creator:active');
            expect(hosts.map(([userId]) => userId)).to.deep.equal([written[0].creatorUserId]);
        });

        it('writes nothing for someone who left, was only invited, or deactivated their account', async function run() {
            if (skipTests) this.skip();
            await addMember(thirdId, 'partner', 'pending');
            expect(await Store.pacts.handToMember(pactId, hostId, thirdId)).to.equal(undefined);

            await query('UPDATE habits.pact_members SET status = \'left\' WHERE "pactId" = $1 AND "userId" = $2', [pactId, thirdId]);
            expect(await Store.pacts.handToMember(pactId, hostId, thirdId)).to.equal(undefined);

            await query('UPDATE main.users SET "settingsIsAccountSoftDeleted" = true WHERE id = $1', [memberId]);
            expect(await Store.pacts.handToMember(pactId, hostId, memberId)).to.equal(undefined);

            expect((await findPact()).creatorUserId).to.equal(hostId);
            expect((await findRoles())[hostId]).to.equal('creator:active');
        });
    });

    describe('what a handover leaves with the former host', () => {
        const countInvited = (userId: string) => Store.pactMembers.countDistinctInvitedByCreator(userId);

        it('is the credit for everyone they invited, while the new host earns their own (the solo unlock)', async function run() {
            if (skipTests) this.skip();
            await addMember(thirdId, 'partner', 'pending');
            const seat = await Store.pactLinkSeats.reserve(pactId, randomUUID(), new Date(Date.now() + DAY_MS), hostId);
            expect(await countInvited(hostId)).to.equal(3);

            await Store.pacts.handToMember(pactId, hostId, memberId);
            expect(await countInvited(hostId)).to.equal(3);
            expect(await countInvited(memberId)).to.equal(0);

            const linkFriendId = await createUser();
            expect(await claimLinkSeat(seat.token, linkFriendId)).to.include({ outcome: 'invited' });
            expect(await countInvited(hostId), 'the link was theirs').to.equal(3);

            await Store.pactMembers.invitePartnersBulk(pactId, [await createUser()]);
            expect(await countInvited(memberId)).to.equal(1);

            await Store.pacts.update(pactId, { endDate: daysAgo(0.1) } as any);
            const members = await Store.pactMembers.getByPactId(pactId);
            const next = await autoContinuePact(await Store.pacts.getById(pactId), members.filter((member: any) => member.status === 'active'));
            expect(next?.creatorUserId, 'a next cycle').to.equal(memberId);
            expect(await countInvited(memberId), 'a next cycle invites nobody').to.equal(1);

            await Store.pacts.handToMember(pactId, memberId, hostId);
            expect(await countInvited(hostId), 'after it comes back').to.equal(3);
            expect(await countInvited(memberId), 'after it comes back').to.equal(1);
        });

        // Without the former host choosing who gets it: the digest, a host leaving, a deleted account.
        [
            { name: 'the digest passes it on', passOn: () => Store.pacts.transferCreator(pactId, hostId, memberId) },
            {
                name: 'a host leaves one that had passed to them',
                passOn: async () => {
                    await Store.pacts.update(pactId, { handedOverAt: daysAgo(3) } as any);
                    return Store.pacts.passToNextMember(pactId, hostId);
                },
            },
        ].forEach(({ name, passOn }) => {
            it(`stays theirs when ${name} (#3906)`, async function run() {
                if (skipTests) this.skip();
                await addMember(thirdId, 'partner', 'pending');
                const seat = await Store.pactLinkSeats.reserve(pactId, randomUUID(), new Date(Date.now() + DAY_MS), hostId);
                expect(await countInvited(hostId)).to.equal(3);

                expect((await passOn())?.creatorUserId).to.equal(memberId);
                // As the digest does for the host it replaced; leaving does it by itself.
                await Store.pactMembers.updateByPactAndUser(pactId, hostId, { role: 'partner', status: 'left' });
                await Store.pactMembers.updateByPactAndUser(pactId, memberId, { role: 'creator' });
                expect(await countInvited(hostId)).to.equal(3);
                expect(await countInvited(memberId)).to.equal(0);

                const linkFriendId = await createUser();
                expect(await claimLinkSeat(seat.token, linkFriendId)).to.include({ outcome: 'invited' });
                expect(await countInvited(hostId), 'the link was theirs').to.equal(3);
                expect(await countInvited(memberId), 'the link was not theirs').to.equal(0);

                const requesterId = await createUser();
                await addMember(requesterId, 'partner', 'pending');
                await Store.pactMembers.markUninvited(pactId, requesterId);
                expect(await countInvited(memberId), 'nobody invited a requester the digest let in').to.equal(0);
                expect(await countInvited(requesterId)).to.equal(0);

                await Store.pactMembers.invitePartnersBulk(pactId, [await createUser()]);
                expect(await countInvited(memberId), 'their own invite').to.equal(1);
                expect(await countInvited(hostId)).to.equal(3);
            });

            it(`still lets it pass while the column does not exist: ${name}`, async function run() {
                if (skipTests) this.skip();
                await query('ALTER TABLE habits.pact_members RENAME COLUMN "invitedByUserId" TO "invitedByHidden"');
                try {
                    expect((await passOn())?.creatorUserId).to.equal(memberId);
                    await Store.pactMembers.markUninvited(pactId, memberId);
                } finally {
                    await query('ALTER TABLE habits.pact_members RENAME COLUMN "invitedByHidden" TO "invitedByUserId"');
                }
            });
        });

        [
            { name: 'leaves', passOn: () => Store.pacts.passToNextMember(pactId, memberId) },
            { name: 'hands it over', passOn: () => Store.pacts.handToMember(pactId, memberId, hostId) },
        ].forEach(({ name, passOn }) => it(`goes to nobody for people from before a handover without notes, when the host ${name}`, async function run() {
            if (skipTests) this.skip();
            await addMember(thirdId, 'partner');
            // As handovers before the migration left it: hosted by the member, with no note on who invited whom.
            await query('UPDATE habits.pacts SET "creatorUserId" = $2, "handedOverAt" = NOW() WHERE id = $1', [pactId, memberId]);
            await Store.pactMembers.invitePartnersBulk(pactId, [await createUser()]);

            await passOn();

            expect(await countInvited(memberId), 'only their own invite').to.equal(1);
            expect(await countInvited((await findPact()).creatorUserId)).to.equal(0);
        }));

        it('goes to whoever shared the link for somebody nobody had invited before', async function run() {
            if (skipTests) this.skip();
            await addMember(thirdId, 'partner', 'left');
            await Store.pactMembers.markUninvited(pactId, thirdId);
            const seat = await Store.pactLinkSeats.reserve(pactId, randomUUID(), new Date(Date.now() + DAY_MS), hostId);
            await Store.pacts.handToMember(pactId, hostId, memberId);

            expect(await claimLinkSeat(seat.token, thirdId)).to.include({ outcome: 'invited' });

            expect(await countInvited(hostId)).to.equal(2);
        });

        it('stays with whoever invited someone first when they come back through a later link', async function run() {
            if (skipTests) this.skip();
            await addMember(thirdId, 'partner', 'left');
            await Store.pacts.handToMember(pactId, hostId, memberId);
            const seat = await Store.pactLinkSeats.reserve(pactId, randomUUID(), new Date(Date.now() + DAY_MS), hostId);
            await Store.pacts.handToMember(pactId, memberId, hostId);

            expect(await claimLinkSeat(seat.token, thirdId)).to.include({ outcome: 'invited' });

            expect(await countInvited(hostId)).to.equal(2);
            expect(await countInvited(memberId)).to.equal(0);
        });

        it('does not move to the next host when an account is deleted (#3906)', async function run() {
            if (skipTests) this.skip();
            await addMember(thirdId, 'partner');
            await Store.pactLinkSeats.reserve(pactId, randomUUID(), new Date(Date.now() + DAY_MS), hostId);
            await Store.pacts.handToMember(pactId, hostId, memberId);
            await Store.pactMembers.invitePartnersBulk(pactId, [await createUser()]);

            await Store.users.deleteAccount(memberId);

            // Both joined on the same day, so either may be next. The first host keeps the third
            // member and the link; whoever hosts now gets nothing for the person the deleted one invited.
            const nextHostId = (await findPact()).creatorUserId;
            expect([hostId, thirdId]).to.include(nextHostId);
            expect(await countInvited(hostId)).to.equal(2);
            expect(await countInvited(thirdId)).to.equal(0);
        });

        it('does not stop an account from being deleted while the column does not exist', async function run() {
            if (skipTests) this.skip();
            await query('ALTER TABLE habits.pact_link_seats RENAME COLUMN "invitedByUserId" TO "invitedByHidden"');
            try {
                await Store.users.deleteAccount(hostId);
            } finally {
                await query('ALTER TABLE habits.pact_link_seats RENAME COLUMN "invitedByHidden" TO "invitedByUserId"');
            }
            const pact = await findPact();
            expect(pact.creatorUserId).to.equal(memberId);
            expect(pact.handedOverAt).to.not.equal(null);
        });

        it('lets links be shared and claimed, and people invited back, while the sender columns do not exist (#3928)', async function run() {
            if (skipTests) this.skip();
            await query('ALTER TABLE habits.pact_members RENAME COLUMN "inviteSentByUserId" TO "sentByHidden"');
            await query('ALTER TABLE habits.pact_link_seats RENAME COLUMN "sentByUserId" TO "sentByHidden"');
            try {
                const seat = await Store.pactLinkSeats.reserve(pactId, randomUUID(), new Date(Date.now() + DAY_MS), hostId);
                expect(await claimLinkSeat(seat.token, thirdId)).to.include({ outcome: 'invited' });
                await Store.pactMembers.leave(pactId, thirdId, {});
                expect(await Store.pactMembers.invitePartnersBulk(pactId, [thirdId])).to.have.length(1);
                await Store.pactMembers.setInviteSentBy(pactId, [thirdId], hostId);
            } finally {
                await query('ALTER TABLE habits.pact_members RENAME COLUMN "sentByHidden" TO "inviteSentByUserId"');
                await query('ALTER TABLE habits.pact_link_seats RENAME COLUMN "sentByHidden" TO "sentByUserId"');
            }
        });

        it('is counted from the current host while the column does not exist', async function run() {
            if (skipTests) this.skip();
            await query('ALTER TABLE habits.pact_members RENAME COLUMN "invitedByUserId" TO "invitedByHidden"');
            await query('ALTER TABLE habits.pact_link_seats RENAME COLUMN "invitedByUserId" TO "invitedByHidden"');
            try {
                await Store.pactLinkSeats.reserve(pactId, randomUUID(), new Date(Date.now() + DAY_MS), hostId);
                expect(await countInvited(hostId)).to.equal(2);
            } finally {
                await query('ALTER TABLE habits.pact_members RENAME COLUMN "invitedByHidden" TO "invitedByUserId"');
                await query('ALTER TABLE habits.pact_link_seats RENAME COLUMN "invitedByHidden" TO "invitedByUserId"');
            }
        });
    });

    describe('who sent an invite nobody has answered (#3918)', () => {
        const now = () => new Date(Date.now() + 1000);
        const from = () => daysAgo(30);
        const mine = (rows: any[]) => rows.filter((row) => row.pactId === pactId && row.inviteeUserId === thirdId);

        /** Whom the digests prompt about the third person's invite, and whom its two reminders name. */
        const findSenders = async () => {
            const [prompted, pushed, emailed] = await Promise.all([
                Store.onboardingMessages.getUnclaimedSeatsForInviter(now(), from(), 'inviter-d1', 1000),
                Store.pactMembers.getUnansweredInvitesForReminder(BrandVariations.HABITS, now(), from(), 1000),
                Store.onboardingMessages.getExpiringEmailSeats(new Date(), now(), from(), 'd3', 1000),
            ]);
            expect(mine(pushed), 'the push reminder still goes out').to.have.length(1);
            expect(mine(emailed), 'the e-mail reminder still goes out').to.have.length(1);
            return {
                prompted: mine(prompted).map((row) => row.creatorUserId),
                pushNames: mine(pushed)[0].inviterUserId,
                emailNames: mine(emailed)[0].inviterUserId,
            };
        };
        const sentByHost = (userId: string) => ({ prompted: [userId], pushNames: userId, emailNames: userId });
        const sentByOther = (userId: string | null) => ({ prompted: [], pushNames: userId, emailNames: userId });

        /** The same for an invite that came through a link, which no e-mail reminds them of. */
        const findLinkSenders = async () => {
            const [prompted, pushed] = await Promise.all([
                Store.onboardingMessages.getUnclaimedSeatsForInviter(now(), from(), 'inviter-d1', 1000),
                Store.pactMembers.getUnansweredInvitesForReminder(BrandVariations.HABITS, now(), from(), 1000),
            ]);
            return { prompted: mine(prompted).map((row) => row.creatorUserId), pushNames: mine(pushed).map((row) => row.inviterUserId) };
        };

        /** An invite the e-mail reminder reads too: that one is only for claim links. */
        const addClaimLink = () => query(
            `UPDATE habits.pact_members SET "invitedVia" = COALESCE("invitedVia", 'email'), "claimToken" = $3, "claimTokenExpiresAt" = $4
             WHERE "pactId" = $1 AND "userId" = $2`,
            [pactId, thirdId, randomUUID(), new Date(Date.now() + 5 * DAY_MS)],
        );
        const invite = async () => {
            expect(await Store.pactMembers.invitePartnersBulk(pactId, [thirdId])).to.have.length(1);
            await addClaimLink();
        };

        beforeEach(async () => {
            if (skipTests) return;
            await query('UPDATE main.users SET "brandVariations" = $2::jsonb WHERE id = $1', [thirdId, JSON.stringify([{ brand: BrandVariations.HABITS }])]);
        });

        it('is the host of a pact that never changed hands', async function run() {
            if (skipTests) this.skip();
            await invite();
            expect(await findSenders()).to.deep.equal(sentByHost(hostId));
        });

        [
            { name: 'hands it over', passOn: () => Store.pacts.handToMember(pactId, hostId, memberId) },
            { name: 'loses it to the digest', passOn: () => Store.pacts.transferCreator(pactId, hostId, memberId) },
        ].forEach(({ name, passOn }) => it(`stays the former host when that host ${name}`, async function run() {
            if (skipTests) this.skip();
            await invite();
            await passOn();
            expect(await findSenders()).to.deep.equal(sentByOther(hostId));
        }));

        it('is the host again when the pact comes back to them', async function run() {
            if (skipTests) this.skip();
            await invite();
            await Store.pacts.handToMember(pactId, hostId, memberId);
            await Store.pacts.handToMember(pactId, memberId, hostId);
            expect(await findSenders()).to.deep.equal(sentByHost(hostId));
        });

        it('is nobody when the former host deleted their account', async function run() {
            if (skipTests) this.skip();
            await invite();
            await Store.users.deleteAccount(hostId);
            expect((await findPact()).creatorUserId).to.equal(memberId);
            expect(await findSenders()).to.deep.equal(sentByOther(null));
        });

        it('is nobody when their own id is on the invite, or a handover left no note', async function run() {
            if (skipTests) this.skip();
            await invite();
            await query('UPDATE habits.pacts SET "creatorUserId" = $2, "handedOverAt" = NOW() WHERE id = $1', [pactId, memberId]);
            expect(await findSenders()).to.deep.equal(sentByOther(null));

            await Store.pactMembers.markUninvited(pactId, thirdId);
            expect(await findSenders()).to.deep.equal(sentByOther(null));
        });

        it('is the new host for someone they invite, also when the former host had invited them before', async function run() {
            if (skipTests) this.skip();
            await addMember(thirdId, 'partner', 'left');
            await Store.pacts.handToMember(pactId, hostId, memberId);
            await invite();
            expect(await findSenders()).to.deep.equal(sentByHost(memberId));
        });

        it('is nobody, not whoever invited them first, once a pact passes on after they were invited back', async function run() {
            if (skipTests) this.skip();
            await addMember(thirdId, 'partner', 'left');
            await Store.pacts.handToMember(pactId, hostId, memberId);
            await invite();
            await Store.pacts.handToMember(pactId, memberId, hostId);
            expect(await findSenders()).to.deep.equal(sentByOther(null));
        });

        it('is not the former host for a link the new host shared with someone who was invited before', async function run() {
            if (skipTests) this.skip();
            await addMember(thirdId, 'partner', 'left');
            await Store.pacts.handToMember(pactId, hostId, memberId);
            const seat = await Store.pactLinkSeats.reserve(pactId, randomUUID(), new Date(Date.now() + DAY_MS), memberId);
            expect(await claimLinkSeat(seat.token, thirdId)).to.include({ outcome: 'invited' });

            expect(await findLinkSenders()).to.deep.equal({ prompted: [memberId], pushNames: [memberId] });
        });

        it('is the new host for the former host\'s link they share again, who keeps the credit (#3928)', async function run() {
            if (skipTests) this.skip();
            const first = await Store.pactLinkSeats.reserve(pactId, randomUUID(), new Date(Date.now() + DAY_MS), hostId);
            const countForHosts = () => Promise.all([hostId, memberId].map((id) => Store.pactMembers.countDistinctInvitedByCreator(id)));
            await Store.pacts.handToMember(pactId, hostId, memberId);
            const before = await countForHosts();
            const again = await Store.pactLinkSeats.reserve(pactId, randomUUID(), new Date(Date.now() + DAY_MS), memberId);
            expect(again.token).to.equal(first.token);
            expect(await countForHosts()).to.deep.equal(before);

            expect(await claimLinkSeat(again.token, thirdId)).to.include({ outcome: 'invited' });
            expect(await findLinkSenders()).to.deep.equal({ prompted: [memberId], pushNames: [memberId] });
            expect(await countForHosts()).to.deep.equal(before);
        });

        it('is the host who let a past member back in, until somebody invites them again (#3928)', async function run() {
            if (skipTests) this.skip();
            await invite();
            await Store.pactMembers.leave(pactId, thirdId, {});
            await Store.pacts.handToMember(pactId, hostId, memberId);
            // What holding an approval for a free slot does (pactJoinRequests.ts)
            await Store.pactMembers.updateByPactAndUser(pactId, thirdId, { status: 'pending' });
            await Store.pactMembers.setInviteSentBy(pactId, [thirdId], memberId);
            await addClaimLink();
            expect(await findSenders()).to.deep.equal(sentByHost(memberId));

            await Store.pactMembers.leave(pactId, thirdId, {});
            await Store.pacts.handToMember(pactId, memberId, hostId);
            await invite();
            expect(await findSenders()).to.deep.equal(sentByHost(hostId));
        });

        it('is the former host for a link they shared that is opened after the handover', async function run() {
            if (skipTests) this.skip();
            const seat = await Store.pactLinkSeats.reserve(pactId, randomUUID(), new Date(Date.now() + DAY_MS), hostId);
            await Store.pacts.handToMember(pactId, hostId, memberId);
            expect(await claimLinkSeat(seat.token, thirdId)).to.include({ outcome: 'invited' });

            const [pushed] = mine(await Store.pactMembers.getUnansweredInvitesForReminder(BrandVariations.HABITS, now(), from(), 1000));
            expect(pushed.inviterUserId).to.equal(hostId);
            expect(mine(await Store.onboardingMessages.getUnclaimedSeatsForInviter(now(), from(), 'inviter-d1', 1000))).to.deep.equal([]);
        });

        it('is nobody when a former host who left opens the link they shared themselves', async function run() {
            if (skipTests) this.skip();
            await query('UPDATE main.users SET "brandVariations" = $2::jsonb WHERE id = $1', [hostId, JSON.stringify([{ brand: BrandVariations.HABITS }])]);
            const seat = await Store.pactLinkSeats.reserve(pactId, randomUUID(), new Date(Date.now() + DAY_MS), hostId);
            await Store.pacts.handToMember(pactId, hostId, memberId);
            await Store.pactMembers.leave(pactId, hostId, {});
            expect(await claimLinkSeat(seat.token, hostId)).to.include({ outcome: 'invited' });

            const pushed = (await Store.pactMembers.getUnansweredInvitesForReminder(BrandVariations.HABITS, now(), from(), 1000))
                .filter((row) => row.pactId === pactId && row.inviteeUserId === hostId);
            expect(pushed.map((row) => row.inviterUserId)).to.deep.equal([null]);
        });
    });

    it('does not let someone just made host leave or be removed as a partner', async function run() {
        if (skipTests) this.skip();
        await Store.pacts.handToMember(pactId, hostId, memberId);

        expect(await Store.pactMembers.leave(pactId, memberId, { role: 'partner' })).to.equal(undefined);
        expect(await Store.pactMembers.remove(pactId, memberId, { role: 'partner' })).to.equal(undefined);
        expect((await findRoles())[memberId]).to.equal('creator:active');
        expect((await Store.pactMembers.leave(pactId, hostId, { role: 'partner' })).status).to.equal('left');
    });

    describe('warning a quiet host', () => {
        const setLastActive = (userId: string, days: number) => query(
            'UPDATE main.users SET "createdAt" = $2, "lastLoginAt" = $2, "brandVariations" = \'[]\'::jsonb WHERE id = $1',
            [userId, daysAgo(days)],
        );
        const ask = (days: number) => query(
            'INSERT INTO habits.pact_join_requests ("pactId", "requesterUserId", status, "createdAt") VALUES ($1, $2, \'pending\', $3)',
            [pactId, thirdId, daysAgo(days)],
        );
        const findToWarn = async () => (await Store.pactJoinRequests.getPactsNearingHandoff(daysAgo(1), daysAgo(5), JOINABLE_PACT_STATUSES, 200))
            .find((row) => row.pactId === pactId);
        const claim = () => Store.pactJoinRequests.claimHostWarnings([pactId], hostId, daysAgo(5));

        beforeEach(async () => {
            if (skipTests) return;
            await Store.pacts.update(pactId, { isOpen: true } as any);
            await setLastActive(hostId, 6);
        });

        it('finds an open pact with someone waiting on a quiet host', async function run() {
            if (skipTests) this.skip();
            await ask(2);

            const row = await findToWarn();

            expect(row).to.include({ creatorUserId: hostId, habitGoalName: 'Read' });
            expect(Math.round((Date.now() - new Date(row!.oldestRequestAt).getTime()) / DAY_MS)).to.equal(2);
            expect(Math.round((Date.now() - new Date(row!.creatorLastActiveAt).getTime()) / DAY_MS)).to.equal(6);
        });

        it('leaves out an active host, a closed pact, and one nobody is waiting on', async function run() {
            if (skipTests) this.skip();
            expect(await findToWarn(), 'nobody waiting').to.equal(undefined);
            expect(await claim(), 'nobody waiting').to.deep.equal([]);

            await ask(2);
            await setLastActive(hostId, 4);
            expect(await findToWarn(), 'active').to.equal(undefined);

            await setLastActive(hostId, 6);
            await Store.pacts.update(pactId, { isOpen: false } as any);
            expect(await findToWarn(), 'closed').to.equal(undefined);
            expect(await claim(), 'closed').to.deep.equal([]);
        });

        it('warns once in a quiet spell, and again in the next one', async function run() {
            if (skipTests) this.skip();
            await ask(2);

            expect((await Promise.all([claim(), claim()])).flat()).to.deep.equal([pactId]);
            expect(await findToWarn()).to.equal(undefined);

            // Warned 12 days ago, came back 6 days ago, and has been quiet since.
            await query('UPDATE habits.pacts SET "hostWarnedAt" = $2 WHERE id = $1', [pactId, daysAgo(12)]);
            expect((await findToWarn())?.pactId).to.equal(pactId);
            expect(await claim()).to.deep.equal([pactId]);
        });

        it('starts the clock again for a new host, who has not heard of the request (#3871)', async function run() {
            if (skipTests) this.skip();
            await ask(3);
            await query('UPDATE habits.pact_join_requests SET "emailReminderSentAt" = NOW() WHERE "pactId" = $1', [pactId]);
            await claim();
            await setLastActive(memberId, 30);
            await Store.pacts.handToMember(pactId, hostId, memberId);

            const findAwaiting = async () => (await Store.pactJoinRequests
                .getPactsAwaitingHandoff(daysAgo(2), daysAgo(7), JOINABLE_PACT_STATUSES, 200)).find((row) => row.pactId === pactId);
            expect(await findAwaiting(), 'handed to someone long quiet').to.equal(undefined);
            expect(await findToWarn()).to.equal(undefined);
            expect((await Store.pactJoinRequests.getUnansweredForEmailReminder(daysAgo(1), daysAgo(7), JOINABLE_PACT_STATUSES, 200))
                .find((row) => row.pactId === pactId)?.creatorUserId, 'emailed about the request').to.equal(memberId);

            // The former host was warned before the handover, which does not count for the new one.
            await query('UPDATE habits.pacts SET "handedOverAt" = $2, "hostWarnedAt" = $3 WHERE id = $1', [pactId, daysAgo(6), daysAgo(6.5)]);
            expect((await findToWarn())?.creatorUserId).to.equal(memberId);
            expect(await claim(), 'the former host').to.deep.equal([]);
            expect(await Store.pactJoinRequests.claimHostWarnings([pactId], memberId, daysAgo(5))).to.deep.equal([pactId]);

            await query('UPDATE habits.pacts SET "handedOverAt" = $2 WHERE id = $1', [pactId, daysAgo(8)]);
            expect((await findAwaiting())?.creatorUserId, 'a week later').to.equal(memberId);
        });

        it('keeps when the host was warned out of what members are sent', async function run() {
            if (skipTests) this.skip();
            await ask(2);
            await claim();

            expect((await findPact()).hostWarnedAt).to.not.equal(null);
            expect(await Store.pacts.getById(pactId)).to.not.have.property('hostWarnedAt');
            expect(await Store.pacts.getByIdWithDetails(pactId)).to.not.have.property('hostWarnedAt');
            expect((await Store.pacts.getByUserId(memberId))[0]).to.not.have.property('hostWarnedAt');
            expect(await Store.pacts.handToMember(pactId, hostId, memberId)).to.not.have.property('hostWarnedAt');
        });
    });
});
