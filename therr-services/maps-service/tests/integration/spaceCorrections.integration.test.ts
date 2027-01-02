/**
 * Integration Tests — crowdsourced space corrections, applied in one transaction
 *
 * Prerequisites: see spacePairings.test.ts
 */
import { expect } from 'chai';
import { randomUUID } from 'crypto';
import SpaceCorrectionsStore from '../../src/store/SpaceCorrectionsStore';
import { getTestConnection, checkConnection, checkPostGIS } from './testDbConnection';

const ADMIN_ID = randomUUID();
const PHONE = '+13125550100';

describe('Space corrections - Integration Tests', () => {
    let skipTests = false;
    let store: SpaceCorrectionsStore;
    let spaceId: string;

    const submit = (id = spaceId) => store.submitAndMaybeApply({
        spaceId: id, userId: randomUUID(), fieldName: 'phoneNumber', submittedValue: PHONE, normalizedValue: PHONE,
    }, { threshold: 2, superAdminId: ADMIN_ID });
    const readPhone = async () => (await getTestConnection().write.query(
        'SELECT "phoneNumber" FROM main.spaces WHERE id = $1',
        [spaceId],
    )).rows[0].phoneNumber;

    before(async () => {
        skipTests = !(await checkConnection()) || !(await checkPostGIS());
        if (skipTests) {
            console.log('\n⚠️  Database not available. Skipping integration tests.'); // eslint-disable-line no-console
            return;
        }
        store = new SpaceCorrectionsStore(getTestConnection());
    });

    beforeEach(async () => {
        if (skipTests) return;
        const { rows } = await getTestConnection().write.query(`
            INSERT INTO main.spaces ("fromUserId", "notificationMsg", "latitude", "longitude", "region")
            VALUES ($1, 'Corrections test', 62.5, 27.5, 'us') RETURNING id
        `, [ADMIN_ID]);
        spaceId = rows[0].id;
    });

    afterEach(async () => {
        if (skipTests) return;
        await getTestConnection().write.query('DELETE FROM main.spaces WHERE id = $1', [spaceId]);
    });

    it('applies a value once enough people agree on it', async function run() {
        if (skipTests) this.skip();
        expect(await submit()).to.include({ didApply: false, agreementCount: 1, spaceExists: true });
        expect(await readPhone()).to.equal(null);
        expect(await submit()).to.include({ didApply: true, agreementCount: 2 });
        expect(await readPhone()).to.equal(PHONE);
    });

    it('answers that a space does not exist, and stores nothing', async function run() {
        if (skipTests) this.skip();
        const missing = randomUUID();
        expect(await submit(missing)).to.include({ didApply: false, spaceExists: false });
        // The connection went back to the pool outside any transaction.
        expect(await submit()).to.include({ agreementCount: 1, spaceExists: true });
    });
});
