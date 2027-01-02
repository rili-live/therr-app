import { expect } from 'chai';
import * as sinon from 'sinon';
import Store from '../../src/store';
import { validateApiKey } from '../../src/handlers/apiKeys';
import { generateApiKey } from '../../src/utilities/apiKeyHelpers';

describe('validateApiKey and a deactivated account (#3901)', () => {
    const { rawKey, hashedKey, keyPrefix } = generateApiKey();

    afterEach(() => sinon.restore());

    const validateFor = async (settingsIsAccountSoftDeleted?: boolean | null) => {
        sinon.stub(Store.apiKeys, 'getByKeyPrefix').resolves([{
            id: 'key-1', userId: 'user-1', hashedKey, keyPrefix, accessLevels: [],
        }] as any);
        // Like the database: only the columns asked for come back
        sinon.stub(Store.users, 'getUserById').callsFake((id, columns) => {
            const row = {
                id, userName: 'sam', accessLevels: [], isBlocked: false, settingsIsAccountSoftDeleted,
            };
            return Promise.resolve([Object.fromEntries(Object.entries(row).filter(([key]) => columns.includes(key)))]);
        });
        sinon.stub(Store.userOrganizations, 'get').resolves([]);
        sinon.stub(Store.apiKeys, 'updateLastAccessed').resolves([] as any);
        const res: any = {};
        res.status = sinon.stub().returns(res);
        res.send = sinon.stub().returns(res);
        await validateApiKey({ body: { apiKey: rawKey }, headers: {} }, res);
        return res.status.args[0][0];
    };

    it('refuses the key while the account is deactivated', async () => {
        expect(await validateFor(true)).to.equal(403);
    });

    it('accepts it again once the owner has signed back in, and where the column is null', async () => {
        expect(await validateFor(false)).to.equal(200);
        sinon.restore();
        expect(await validateFor(null)).to.equal(200);
    });
});
