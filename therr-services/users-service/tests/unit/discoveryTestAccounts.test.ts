import { expect } from 'chai';
import sinon from 'sinon';
import { AccessLevels } from 'therr-js-utilities/constants';
import Store from '../../src/store';
import { searchUsers, searchUserPairings } from '../../src/handlers/users';
import { findPeopleYouMayKnow } from '../../src/handlers/userConnections';

/** Which viewers have test accounts hidden from their search and suggestions (#3073). */
describe('discovery and test accounts', () => {
    const run = async (handler: any, accessLevels: string[]) => {
        const res: any = {};
        const sent = new Promise((resolve) => {
            res.status = () => res;
            res.send = resolve;
        });
        handler({
            headers: { 'x-userid': 'viewer-1', 'x-user-access-levels': JSON.stringify(accessLevels) },
            body: { contacts: [] },
        }, res);
        await sent;
    };

    beforeEach(() => {
        sinon.stub(Store.userConnections, 'getMightKnowUserConnections').resolves([]);
        sinon.stub(Store.userConnections, 'createIfNotExist').resolves([]);
        sinon.stub(Store.users, 'findUsers').resolves([]);
        sinon.stub(Store.users, 'searchUsers').resolves([]);
        sinon.stub(Store.users, 'searchUserSocials').resolves([]);
        sinon.stub(Store.users, 'findUsersByContactInfo').resolves([]);
    });

    afterEach(() => {
        sinon.restore();
    });

    ([
        ['a real user', [AccessLevels.EMAIL_VERIFIED], true],
        ['a test account', [AccessLevels.TEST_ACCOUNT], false],
    ] as [string, string[], boolean][]).forEach(([viewer, accessLevels, isHidden]) => {
        it(`${isHidden ? 'hides' : 'shows'} test accounts for ${viewer}`, async () => {
            await run(searchUsers, accessLevels);
            await run(searchUserPairings, accessLevels);
            await run(findPeopleYouMayKnow, accessLevels);

            expect((Store.users.searchUsers as sinon.SinonStub).firstCall.args[1].hideTestAccounts).to.equal(isHidden);
            expect((Store.users.findUsers as sinon.SinonStub).firstCall.args[0].hideTestAccounts).to.equal(isHidden);
            expect((Store.users.searchUserSocials as sinon.SinonStub).firstCall.args[1].hideTestAccounts).to.equal(isHidden);
            expect((Store.users.findUsersByContactInfo as sinon.SinonStub).firstCall.args[3]).to.equal(isHidden);
        });
    });
});
