/**
 * Integration Tests — who a post tags, and the thread a tag opens (#3760)
 *
 * Both answers are worked out in SQL, so they are checked against real rows.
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
import {
    getTestConnection,
    closeTestConnection,
    checkConnection,
    cleanupTestData,
} from './testDbConnection';

describe('Integration Tests - tagged users (#3760)', () => {
    let skipTests = false;
    let userIds: string[] = [];
    let tag: string;
    let authorId: string;

    const setColumn = (userId: string, name: string, value: any) => getTestConnection().write.query(
        `UPDATE main.users SET "${name}" = $1 WHERE id = $2`,
        [value, userId],
    );

    const createUser = async (name: string, brand = BrandVariations.HABITS) => {
        const [user] = await Store.users.createUser({
            email: `${tag}${name}@example-test.com`,
            password: 'not-a-hash',
            userName: `${tag}${name}`,
            hasAgreedToTerms: true,
            accessLevels: JSON.stringify([AccessLevels.DEFAULT, AccessLevels.EMAIL_VERIFIED]),
            brandVariations: JSON.stringify([{ brand }]),
            verificationCodes: JSON.stringify({ email: {} }),
        });
        userIds.push(user.id);
        return user.id as string;
    };

    const createThought = async (params: any, brand = BrandVariations.HABITS) => {
        const [thought] = await Store.thoughts.create(brand, {
            fromUserId: authorId, locale: 'en-us', message: `${tag}post`, ...params,
        });
        return thought.id as string;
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
        tag = `t${randomUUID().slice(0, 8)}_`;
        authorId = await createUser('author');
    });

    afterEach(async () => {
        if (skipTests) return;
        await getTestConnection().write.query('DELETE FROM main.thoughts WHERE "fromUserId" = ANY($1)', [userIds]);
        await Promise.all(userIds.map((id) => cleanupTestData('users', { id })));
    });

    after(async () => {
        await closeTestConnection();
    });

    it('finds live accounts on this brand, and never the author', async () => {
        const samId = await createUser('sam');
        await createUser('elsewhere', BrandVariations.THERR);
        await setColumn(await createUser('gone'), 'settingsIsAccountSoftDeleted', true);

        const names = ['sam', 'elsewhere', 'gone', 'nobody', 'author'].map((name) => `${tag}${name}`);
        const users = await Store.users.getTaggedUsers(authorId, names, BrandVariations.HABITS);

        expect(users.map(({ id }) => id)).to.deep.equal([samId]);
        expect(users[0]).to.include({ isBlocked: false, settingsPushMentions: true });
    });

    it('marks a block in either direction', async () => {
        const samId = await createUser('sam');
        const kimId = await createUser('kim');
        await createUser('lee');
        await Store.users.addBlockedUser(samId, authorId);
        await Store.users.addBlockedUser(authorId, kimId);

        const users = await Store.users.getTaggedUsers(authorId, ['sam', 'kim', 'lee'].map((name) => `${tag}${name}`), BrandVariations.HABITS);
        const blocked = users.filter(({ isBlocked }) => isBlocked).map(({ id }) => id);

        expect(users).to.have.lengthOf(3);
        expect(blocked).to.have.members([samId, kimId]);
    });

    it('returns a thread from the answered post up to the first one', async () => {
        const rootId = await createThought({ isPublic: true });
        const replyId = await createThought({ parentId: rootId, message: `${tag}reply` });
        const nestedId = await createThought({ parentId: replyId, message: `${tag}nested` });

        const thread = await Store.thoughts.getThread(BrandVariations.HABITS, nestedId);

        expect(thread).to.deep.equal([
            {
                id: nestedId, fromUserId: authorId, isPublic: false, isMatureContent: false,
            },
            {
                id: replyId, fromUserId: authorId, isPublic: false, isMatureContent: false,
            },
            {
                id: rootId, fromUserId: authorId, isPublic: true, isMatureContent: false,
            },
        ]);
    });

    it('returns no posts of a brand the reader cannot see', async () => {
        const rootId = await createThought({ isPublic: true }, BrandVariations.THERR);

        expect(await Store.thoughts.getThread(BrandVariations.HABITS, rootId)).to.deep.equal([]);
    });
});
