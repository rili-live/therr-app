/**
 * Runs the photo-in-use check that account deletion relies on against a real database.
 * Prerequisites are the same as the other integration tests (see testDbConnection.ts).
 */
import { expect } from 'chai';
import { randomUUID } from 'crypto';
import ContentMediaStore from '../../src/store/ContentMediaStore';
import MediaStore from '../../src/store/MediaStore';
import { checkConnection, closeTestConnection, getTestConnection } from './testDbConnection';

describe('ContentMediaStore - Integration Tests', () => {
    const userId = randomUUID();
    const legacyPath = `${userId}/content/legacy.jpeg`;
    const currentPath = `${userId}/content/current.jpeg`;
    const orphanPath = `${userId}/content/orphan.jpeg`;
    let skipTests = false;

    const removeTestRows = async () => {
        const { write } = getTestConnection();
        await write.query('DELETE FROM main.moments WHERE "fromUserId" = $1', [userId]);
        await write.query('DELETE FROM main.media WHERE "fromUserId" = $1', [userId]);
    };

    const createMoment = (mediaIds: string, medias: { path: string }[] | null) => getTestConnection().write.query(
        `INSERT INTO main.moments ("fromUserId", locale, message, "notificationMsg", "mediaIds", medias, latitude, longitude, radius, region)
         VALUES ($1, 'en-us', 'content media test', '', $2, $3::jsonb, 61.5, 25.5, 10, 'fi')`,
        [userId, mediaIds, medias && JSON.stringify(medias)],
    );

    before(async () => {
        if (!await checkConnection()) {
            console.log('\n⚠️  Database not available. Skipping integration tests.'); // eslint-disable-line no-console
            skipTests = true;
        }
    });

    after(async () => {
        if (!skipTests) {
            await removeTestRows();
        }
        await closeTestConnection();
    });

    it('counts photos linked through medias or mediaIds, and no others', async function run() {
        if (skipTests) {
            this.skip();
        }
        const connection = getTestConnection();
        const mediaStore = new MediaStore(connection);
        const media = { fromUserId: userId, altText: '', type: 'user-image-public' };
        const [legacyId] = await mediaStore.create({ ...media, path: legacyPath });
        await mediaStore.create({ ...media, path: orphanPath });
        await createMoment(`${randomUUID()},${legacyId}`, null);
        await createMoment('[]', [{ path: currentPath }]);

        const result = await new ContentMediaStore(connection)
            .getReferencedPathsForDeletion([legacyPath, currentPath, orphanPath]);

        expect(result).to.have.members([legacyPath, currentPath]);
    });
});
