/**
 * Integration Tests — a journal entry saved again after its answer got lost (#3818)
 *
 * The unique index decides what counts as the same entry, so this runs against a real one.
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
import {
    closeTestConnection,
    checkConnection,
    cleanupTestData,
} from './testDbConnection';

describe('Integration Tests - a journal entry saved twice (#3818)', () => {
    const FIRST_ID = '3f1c9a52-7b0e-4d7c-9a41-0c8f5f0e2b11';
    const SECOND_ID = '3f1c9a52-7b0e-4d7c-9a41-0c8f5f0e2b12';
    let skipTests = false;
    let userId: string;
    let otherUserId: string;

    const createUser = async (suffix: string) => {
        const [user] = await Store.users.createUser({
            email: `journal-retry-${suffix}@example-test.com`,
            password: await bcrypt.hash('TestPassword123!', 4),
            firstName: 'Journal',
            lastName: 'Retry',
            userName: `journalretry${suffix}`,
            hasAgreedToTerms: true,
            accessLevels: JSON.stringify([AccessLevels.DEFAULT, AccessLevels.EMAIL_VERIFIED]),
            verificationCodes: JSON.stringify({ email: {} }),
        });
        return user.id;
    };

    const save = (body: string, clientEntryId?: string, forUserId = userId, entryDate = '2026-12-26') => Store.journalEntries
        .create({
            userId: forUserId, body, entryDate, clientEntryId,
        });
    const listNotes = async () => (await Store.journalEntries.getFeed(userId, null, 50))
        .filter((item) => item.type === 'note')
        .map((item) => item.body);

    before(async () => {
        skipTests = !(await checkConnection());
        if (skipTests) {
            console.log('\n⚠️  Database not available. Skipping integration tests.\n');
        }
    });

    beforeEach(async () => {
        if (skipTests) return;
        const stamp = Date.now() % 1000000;
        userId = await createUser(`a${stamp}`);
        otherUserId = await createUser(`b${stamp}`);
    });

    afterEach(async () => {
        if (skipTests) return;
        await cleanupTestData('users', { id: userId });
        await cleanupTestData('users', { id: otherUserId });
    });

    after(async () => {
        await closeTestConnection();
    });

    it('keeps one entry when the same save arrives twice', async function () {
        if (skipTests) { this.skip(); }

        const first = await save('Woke up before the alarm', FIRST_ID);
        const second = await save('Woke up before the alarm', FIRST_ID);

        expect(second.id).to.equal(first.id);
        expect(await listNotes()).to.deep.equal(['Woke up before the alarm']);
    });

    it('keeps the text changed before the second try, on the day and time of the first', async function () {
        if (skipTests) { this.skip(); }

        const first = await save('Woke up early', FIRST_ID);
        const second = await save('Woke up early, and it felt good', FIRST_ID, userId, '2026-12-27');

        expect(second.id).to.equal(first.id);
        expect(new Date(second.entryDate).getTime()).to.equal(new Date(first.entryDate).getTime());
        expect(second.occurredAt.getTime()).to.equal(first.occurredAt.getTime());
        expect(await listNotes()).to.deep.equal(['Woke up early, and it felt good']);
    });

    it('keeps both entries when the same text is written twice on purpose', async function () {
        if (skipTests) { this.skip(); }

        await save('Good day', FIRST_ID);
        await save('Good day', SECOND_ID);

        expect(await listNotes()).to.deep.equal(['Good day', 'Good day']);
    });

    it('keeps every entry of an app that sends no id', async function () {
        if (skipTests) { this.skip(); }

        await save('Good day');
        await save('Good day');

        expect(await listNotes()).to.deep.equal(['Good day', 'Good day']);
    });

    it("never touches another person's entry with the same id", async function () {
        if (skipTests) { this.skip(); }

        await save('Mine', FIRST_ID);
        const theirs = await save('Theirs', FIRST_ID, otherUserId);

        expect(theirs.userId).to.equal(otherUserId);
        expect(await listNotes()).to.deep.equal(['Mine']);
    });
});
