/**
 * Integration Tests — who is suggested after `@` (#3757)
 *
 * Who may appear and in what order is decided in SQL, so it is checked against real rows, through
 * the handler.
 *
 * Prerequisites:
 * - Start infrastructure: docker compose -f docker-compose.infra.yml up -d
 * - Run migrations: npm run migrations:run
 * - Run tests: npm run test:integration
 */
import { expect } from 'chai';
import { randomUUID } from 'crypto';
import { AccessLevels, BrandVariations } from 'therr-js-utilities/constants';
import getMentionSuggestions from '../../src/handlers/mentionSuggestions';
import Store from '../../src/store';
import { ICreateUserParams } from '../../src/store/UsersStore';
import {
    getTestConnection,
    closeTestConnection,
    checkConnection,
    cleanupTestData,
} from './testDbConnection';

describe('Integration Tests - mention suggestions (#3757)', () => {
    let skipTests = false;
    let userIds: string[] = [];
    let tag: string;
    let viewerId: string;

    const setColumns = (userId: string, columns: Record<string, any>) => Promise.all(Object.entries(columns)
        .map(([name, value]) => getTestConnection().write.query(
            `UPDATE main.users SET "${name}" = $1 WHERE id = $2`,
            [value !== null && typeof value === 'object' ? JSON.stringify(value) : value, userId],
        )));

    const createUser = async (name: string, columns: Record<string, any> = {}) => {
        const params: ICreateUserParams = {
            email: `${tag}${name}@example-test.com`,
            password: 'not-a-hash',
            firstName: 'Zoe',
            lastName: 'Quill',
            userName: `${tag}${name}`,
            hasAgreedToTerms: true,
            accessLevels: JSON.stringify([AccessLevels.DEFAULT, AccessLevels.EMAIL_VERIFIED]),
            brandVariations: JSON.stringify([{ brand: BrandVariations.HABITS }]),
            verificationCodes: JSON.stringify({ email: {} }),
        };
        const [user] = await Store.users.createUser(params);
        userIds.push(user.id);
        await setColumns(user.id, { settingsIsProfilePublic: true, ...columns });
        return user.id as string;
    };

    const connect = (a: string, b: string, isBroken = false, requestStatus = 'complete') => getTestConnection().write.query(
        `INSERT INTO main."userConnections" ("requestingUserId", "acceptingUserId", "requestStatus", "isConnectionBroken")
            VALUES ($1, $2, $3, $4)`,
        [a, b, requestStatus, isBroken],
    );

    const ask = async (query: Record<string, any>, brand = BrandVariations.HABITS, userId = viewerId) => {
        const res: any = { status(code: number) { this.statusCode = code; return this; } };
        const body: any = await new Promise((resolve) => {
            res.send = resolve;
            (getMentionSuggestions as any)({ headers: { 'x-userid': userId, 'x-brand-variation': brand }, query }, res);
        });
        return {
            status: res.statusCode,
            body,
            names: (body.suggestions || []).map((user: any) => user.userName.replace(tag, '')),
        };
    };

    before(async () => {
        skipTests = !(await checkConnection());
        if (skipTests) {
            console.log('\n⚠️  Database not available. Skipping integration tests.\n');
        }
    });

    beforeEach(async function beforeEachTest() {
        if (skipTests) {
            this.skip();
        }
        userIds = [];
        // The underscore matters: LIKE reads it as "any character" unless it is escaped
        tag = `m${randomUUID().slice(0, 8)}_`;
        viewerId = await createUser('viewer');
    });

    afterEach(async () => {
        if (skipTests) return;
        const { write } = getTestConnection();
        await write.query('DELETE FROM main."userGroups" WHERE "userId" = ANY($1)', [userIds]);
        await write.query('DELETE FROM habits.pacts WHERE "creatorUserId" = ANY($1)', [userIds]);
        await write.query('DELETE FROM habits.habit_goals WHERE "createdByUserId" = ANY($1)', [userIds]);
        await write.query('DELETE FROM main.thoughts WHERE "fromUserId" = ANY($1)', [userIds]);
        await write.query('DELETE FROM main."userConnections" WHERE "requestingUserId" = ANY($1)', [userIds]);
        await Promise.all(userIds.map((id) => cleanupTestData('users', { id })));
    });

    after(async () => {
        await closeTestConnection();
    });

    it('lists connections before strangers, whichever side sent the request', async () => {
        await createUser('a_stranger');
        await connect(viewerId, await createUser('y_friend'));
        await connect(await createUser('z_friend'), viewerId);

        const { status, names } = await ask({ context: 'post', query: tag });
        expect(status).to.equal(200);
        expect(names).to.deep.equal(['y_friend', 'z_friend', 'a_stranger']);
    });

    it('suggests a private profile to a connection only', async () => {
        const isPrivate = { settingsIsProfilePublic: false };
        await connect(viewerId, await createUser('friend', isPrivate));
        await connect(viewerId, await createUser('former', isPrivate), true);
        await connect(viewerId, await createUser('requested', isPrivate), false, 'pending');
        await createUser('stranger', isPrivate);

        expect((await ask({ context: 'post', query: tag })).names).to.deep.equal(['friend']);
    });

    it('matches the start of a name, the username first, and takes an underscore literally', async () => {
        await connect(viewerId, await createUser('a', { firstName: `${tag}first` }));
        await connect(viewerId, await createUser('b', { userName: `b.${tag}`, lastName: `${tag}last` }));
        await connect(viewerId, await createUser('c', { userName: `${tag.slice(0, -1)}xc` }));

        const { body } = await ask({ context: 'post', query: tag.toUpperCase() });
        expect(body.suggestions.map((user: any) => user.userName)).to.deep.equal([`${tag}a`, `b.${tag}`]);
        expect((await ask({ context: 'post', query: '%' })).names).to.deep.equal([]);
    });

    it('leaves out blocked people on either side, deleted accounts and usernames a tag cannot hold', async () => {
        const blocked = await createUser('blocked');
        const blocker = await createUser('blocker', { blockedUsers: [viewerId] });
        await setColumns(viewerId, { blockedUsers: [blocked] });
        const deleted = await createUser('deleted', { settingsIsAccountSoftDeleted: true });
        const unnamed = await createUser('unnamed', { userName: null });
        const dashed = await createUser('sam-smith');
        const dotted = await createUser('sam.');
        const nullLists = await createUser('nulllists', { blockedUsers: null });
        await Promise.all([blocked, blocker, deleted, unnamed, dashed, dotted, nullLists].map((id) => connect(viewerId, id)));

        // Nothing is typed yet, so strangers already in the database can fill up the list. Only ours count.
        const { body } = await ask({ context: 'post' });
        expect(body.suggestions.map(({ id }: any) => id).filter((id: string) => userIds.includes(id))).to.deep.equal([nullLists]);
    });

    it('stays inside the app, and hides test accounts and unverified strangers', async () => {
        await connect(viewerId, await createUser('therronly', { brandVariations: [{ brand: BrandVariations.THERR }] }));
        await connect(viewerId, await createUser('both', { brandVariations: [{ brand: BrandVariations.THERR }, { brand: BrandVariations.HABITS }] }));
        await createUser('tester', { accessLevels: [AccessLevels.EMAIL_VERIFIED, AccessLevels.TEST_ACCOUNT] });
        await createUser('unverified', { accessLevels: [AccessLevels.DEFAULT] });

        expect((await ask({ context: 'post', query: tag })).names).to.deep.equal(['both']);
        expect((await ask({ context: 'post', query: tag }, BrandVariations.THERR)).names).to.deep.equal(['both', 'therronly']);
    });

    it('returns at most 8 people, with no private fields', async () => {
        for (let i = 0; i < 10; i += 1) {
            // eslint-disable-next-line no-await-in-loop
            await createUser(`u${i}`);
        }

        const { body } = await ask({ context: 'post', query: tag });
        expect(body.suggestions).to.have.length(8);
        expect(body.suggestions[0]).to.have.all.keys('id', 'userName', 'firstName', 'lastName', 'media');
    });

    it('puts the author of a post first, also when a reply inside the thread is answered', async () => {
        const createThought = async (fromUserId: string, isPublic: boolean, parentId: string | null = null) => (await getTestConnection().write.query(
            `INSERT INTO main.thoughts ("fromUserId", "isPublic", "parentId", message, "brandVariation", locale)
                VALUES ($1, $2, $3, 'hello', 'habits', 'en-us') RETURNING id`,
            [fromUserId, isPublic, parentId],
        )).rows[0].id;
        await connect(viewerId, await createUser('a_friend'));
        const author = await createUser('z_author');
        const replier = await createUser('y_replier');
        const post = await createThought(author, true);
        const reply = await createThought(replier, false, post);
        const privatePost = await createThought(author, false);
        const askFor = async (contextId: string) => (await ask({ context: 'reply', contextId, query: tag })).names;

        expect(await askFor(post)).to.deep.equal(['z_author', 'a_friend', 'y_replier']);
        expect(await askFor(reply)).to.deep.equal(['y_replier', 'a_friend', 'z_author']);
        // The order must not tell someone who wrote a post they can't read
        expect(await askFor(privatePost)).to.deep.equal(['a_friend', 'y_replier', 'z_author']);
        expect(await askFor(randomUUID())).to.deep.equal(['a_friend', 'y_replier', 'z_author']);
    });

    it('offers the other person first in a direct message, then connections only', async () => {
        await connect(viewerId, await createUser('a_friend'));
        const other = await createUser('z_other');
        const hidden = await createUser('hidden', { settingsIsProfilePublic: false });

        expect((await ask({ context: 'direct-message', contextId: other })).names).to.deep.equal(['z_other', 'a_friend']);
        expect((await ask({ context: 'direct-message', contextId: hidden })).names).to.deep.equal(['a_friend']);
        // Once connected, a private profile no longer matters, and nobody is listed twice
        await connect(viewerId, hidden);
        expect((await ask({ context: 'direct-message', contextId: hidden })).names).to.deep.equal(['hidden', 'a_friend']);
    });

    it('lists approved members of a group, to a member only', async () => {
        const groupId = randomUUID();
        const outsider = await createUser('outsider');
        const waiting = await createUser('waiting');
        await connect(viewerId, outsider);
        await Store.userGroups.create([
            { userId: viewerId, groupId, status: 'approved' },
            { userId: await createUser('member', { settingsIsProfilePublic: false }), groupId, status: 'approved' },
            { userId: waiting, groupId, status: 'pending' },
            { userId: await createUser('blocker', { blockedUsers: [viewerId] }), groupId, status: 'approved' },
        ]);
        const query = { context: 'group', contextId: groupId };

        expect((await ask(query)).names).to.deep.equal(['member']);
        expect((await ask(query, BrandVariations.HABITS, outsider)).status).to.equal(403);
        expect((await ask(query, BrandVariations.HABITS, waiting)).status).to.equal(403);
    });

    it('lists active members of a pact, to an active member only', async () => {
        const partner = await createUser('partner', { settingsIsProfilePublic: false });
        const left = await createUser('left');
        const goal = await Store.habitGoals.create({ name: 'Read', frequencyType: 'daily', createdByUserId: viewerId } as any);
        const pact = await Store.pacts.create({ creatorUserId: viewerId, partnerUserId: left, habitGoalId: goal.id } as any);
        await Store.pactMembers.create({
            pactId: pact.id, userId: viewerId, role: 'creator', status: 'active',
        });
        await Store.pactMembers.create({
            pactId: pact.id, userId: partner, role: 'partner', status: 'active',
        });
        await Store.pactMembers.create({
            pactId: pact.id, userId: left, role: 'partner', status: 'left',
        });
        const query = { context: 'pact', contextId: pact.id };

        expect((await ask(query)).names).to.deep.equal(['partner']);
        expect((await ask(query, BrandVariations.HABITS, left)).status).to.equal(403);
        expect((await ask({ ...query, contextId: randomUUID() })).status).to.equal(403);
    });
});
