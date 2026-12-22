import { expect } from 'chai';
import sinon from 'sinon';
import { AccessLevels } from 'therr-js-utilities/constants';
import { isTestAccount } from 'therr-js-utilities/http';
import * as internalRestRequestModule from 'therr-js-utilities/internal-rest-request';
import restRequest from '../../../src/utilities/restRequest';

/**
 * users-service drops a notification from a store-review / QA account to a real user by reading
 * `x-user-access-levels`. Without it on the socket path, a test account's like, DM or accepted
 * connection still reached real users (#3073).
 */
describe('restRequest', () => {
    const socket: any = { handshake: { query: { token: 'jwt' } } };
    let internalRestRequest: sinon.SinonStub;

    const sentHeaders = (decodedToken: any, headers: any = {}) => {
        restRequest({ headers }, { url: '/users/notifications' }, socket, decodedToken);
        return internalRestRequest.firstCall.args[0].headers;
    };

    beforeEach(() => {
        internalRestRequest = sinon.stub(internalRestRequestModule, 'internalRestRequest').resolves({ data: {} } as any);
    });

    afterEach(() => {
        sinon.restore();
    });

    it('marks a test account from its token', () => {
        expect(isTestAccount(sentHeaders({ id: 'user-1', accessLevels: [AccessLevels.TEST_ACCOUNT] }))).to.equal(true);
    });

    it('takes the levels from the token only, and copes with a token that has none', () => {
        const headers = sentHeaders({ id: 'user-1' }, { 'x-user-access-levels': JSON.stringify([AccessLevels.SUPER_ADMIN]) });
        expect(headers['x-user-access-levels']).to.equal('[]');
    });
});
