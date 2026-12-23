/**
 * Integration Tests — account deletion erases the person's thoughts (#3625)
 *
 * What survives is decided by a recursive query and an ON DELETE CASCADE, neither of which a
 * stubbed store can show.
 *
 * Prerequisites:
 * - Start infrastructure: docker compose -f docker-compose.infra.yml up -d
 * - Run migrations: npm run migrations:run
 * - Run tests: npm run test:integration
 */
import { expect } from 'chai';
import { randomUUID } from 'crypto';
import { BrandVariations } from 'therr-js-utilities/constants';
import Store from '../../src/store';
import { getTestConnection, closeTestConnection, checkConnection } from './testDbConnection';

describe('Integration Tests - erasing a deleted account\'s thoughts (#3625)', () => {
    let skipTests = false;
    // Neither has a main.users row, which is the state deleteUser leaves the author in.
    let deletedId: string;
    let friendId: string;

    const post = async (fromUserId: string, message: string, parentId?: string): Promise<string> => {
        const { rows: [row] } = await getTestConnection().write.query(
            `INSERT INTO main.thoughts
                ("fromUserId", "parentId", message, "hashTags", "mentionsIds", "mediaIds", medias, "isPublic",
                 "interestsKeys", category, locale, latitude, longitude, locality)
             VALUES ($1, $2, $3, 'tag', 'someone', 'media-id', $4, true, '["a"]', 'art', 'en-us', 1, 2, 'Chicago, IL')
             RETURNING id`,
            [fromUserId, parentId || null, message, JSON.stringify([{ path: `${fromUserId}/a.jpg`, type: 'user-image-public' }])],
        );
        return row.id;
    };
    const read = async (id: string) => (await getTestConnection().write.query('SELECT * FROM main.thoughts WHERE id = $1', [id])).rows[0];

    before(async () => {
        skipTests = !(await checkConnection());
        if (skipTests) {
            console.log('\n⚠️  Database not available. Skipping integration tests.\n');
        }
    });

    beforeEach(() => {
        deletedId = randomUUID();
        friendId = randomUUID();
    });

    afterEach(async () => {
        if (skipTests) return;
        await getTestConnection().write.query('DELETE FROM main.thoughts WHERE "fromUserId" = ANY($1::uuid[])', [[deletedId, friendId]]);
    });

    after(async () => {
        await closeTestConnection();
    });

    it('deletes thoughts nobody else replied to, with the person\'s own replies under them', async function run() {
        if (skipTests) this.skip();
        const alone = await post(deletedId, 'alone');
        const ownReply = await post(deletedId, 'own reply', alone);
        const friendsPost = await post(friendId, 'friend');
        const replyToFriend = await post(deletedId, 'reply to friend', friendsPost);

        expect(await Store.thoughts.eraseByUserId(deletedId)).to.deep.equal({ blanked: 0, deleted: 3 });

        expect(await read(alone)).to.equal(undefined);
        expect(await read(ownReply)).to.equal(undefined);
        expect(await read(replyToFriend)).to.equal(undefined);
        expect((await read(friendsPost)).message).to.equal('friend');
    });

    it('empties a thought somebody else replied to and leaves the reply alone', async function run() {
        if (skipTests) this.skip();
        const root = await post(deletedId, 'secret');
        const reply = await post(friendId, 'friend reply', root);

        expect(await Store.thoughts.eraseByUserId(deletedId)).to.deep.equal({ blanked: 1, deleted: 0 });

        const kept = await read(root);
        expect(kept).to.include({
            message: '',
            medias: null,
            mediaIds: '',
            mentionsIds: '',
            hashTags: '',
            category: 'uncategorized',
            locale: null,
            latitude: null,
            longitude: null,
            locality: null,
            isPublic: false,
            isRepost: false,
            repostThoughtId: null,
        });
        expect(kept.interestsKeys).to.deep.equal([]);
        const survivingReply = await read(reply);
        expect(survivingReply).to.include({ message: 'friend reply', parentId: root, isPublic: true });
        expect(survivingReply.medias).to.have.length(1);
    });

    // The cascade runs from the top, so the whole path down to the friend's reply has to stay.
    it('keeps every ancestor of a nested reply by somebody else', async function run() {
        if (skipTests) this.skip();
        const root = await post(deletedId, 'root');
        const middle = await post(deletedId, 'middle', root);
        const deep = await post(friendId, 'deep', middle);
        const sibling = await post(deletedId, 'sibling', root);

        expect(await Store.thoughts.eraseByUserId(deletedId)).to.deep.equal({ blanked: 2, deleted: 1 });

        expect((await read(root)).message).to.equal('');
        expect((await read(middle)).message).to.equal('');
        expect((await read(deep)).message).to.equal('deep');
        expect(await read(sibling)).to.equal(undefined);
    });

    it('never empties somebody else\'s thought above the kept ones', async function run() {
        if (skipTests) this.skip();
        const friendsRoot = await post(friendId, 'friend root');
        const middle = await post(deletedId, 'middle', friendsRoot);
        const deep = await post(friendId, 'deep', middle);

        expect(await Store.thoughts.eraseByUserId(deletedId)).to.deep.equal({ blanked: 1, deleted: 0 });

        expect(await read(friendsRoot)).to.include({ message: 'friend root', isPublic: true });
        expect((await read(deep)).message).to.equal('deep');
    });

    it('reads back as a thread by "Deleted account", in the reader\'s language', async function run() {
        if (skipTests) this.skip();
        const root = await post(deletedId, 'secret');
        await post(friendId, 'friend reply', root);
        await Store.thoughts.eraseByUserId(deletedId);

        const { thoughts: [thought] } = await Store.thoughts.getById(BrandVariations.THERR, root, {}, {
            withUser: true, withReplies: true, locale: 'es',
        });

        expect(thought).to.include({ message: '', fromUserName: 'Cuenta eliminada', fromUserIsDeleted: true });
        expect(thought.replies.map((reply) => reply.message)).to.deep.equal(['friend reply']);
    });
});
