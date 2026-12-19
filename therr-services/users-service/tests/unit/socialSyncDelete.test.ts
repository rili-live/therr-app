/**
 * A platform whose profile lookup returns no username has its row deleted. That delete used to be neither
 * awaited nor caught: the response could still list the removed account, and a failed delete was an unhandled
 * rejection, which the uncaughtException handler in index.ts turns into a process exit (#3541).
 */
import { expect } from 'chai';
import sinon from 'sinon';
// Stubbed at the source: api/facebook/index.ts re-exports it through a getter that sinon cannot replace
import * as facebookUser from '../../src/api/facebook/user';
import Store from '../../src/store';
import { createUpdateSocialSyncs } from '../../src/handlers/socialSync';

const USER_ID = 'user-1';

const buildRes = () => {
    const res: any = {};
    res.status = sinon.stub().returns(res);
    res.send = sinon.stub().returns(res);
    return res;
};

// `instagram` without a username takes the delete path; `facebook-instagram` is saved.
const buildReq = () => ({
    headers: { 'x-userid': USER_ID },
    body: { syncs: { instagram: {}, 'facebook-instagram': { accessToken: 'token' } } },
});

describe('createUpdateSocialSyncs: removing a social account', () => {
    const originalFeedbackEmail = process.env.AWS_FEEDBACK_EMAIL_ADDRESS;
    let upsertStub: sinon.SinonStub;
    let getSyncsStub: sinon.SinonStub;

    beforeEach(() => {
        // No recipients, so the admin notification never reaches SES
        delete process.env.AWS_FEEDBACK_EMAIL_ADDRESS;
        sinon.stub(facebookUser, 'getMyInstagramBusinessAccounts').resolves({
            data: { data: [{ id: 'fb-1', instagram_business_account: { id: 'ig-1', username: 'jane' } }] },
        } as any);
        upsertStub = sinon.stub(Store.socialSyncs, 'createOrUpdateSyncs').resolves({ rows: [], failures: [] });
        getSyncsStub = sinon.stub(Store.socialSyncs, 'getSyncs').resolves([{ platform: 'facebook-instagram', followerCount: '1' }]);
    });

    afterEach(() => {
        sinon.restore();
        if (originalFeedbackEmail !== undefined) {
            process.env.AWS_FEEDBACK_EMAIL_ADDRESS = originalFeedbackEmail;
        }
    });

    it('answers 200 with the platform in errors when the delete fails, and still saves the others', async () => {
        sinon.stub(Store.socialSyncs, 'deleteSync').rejects(new Error('statement timeout'));
        const res = buildRes();

        await createUpdateSocialSyncs(buildReq() as any, res, sinon.stub() as any);

        expect(res.status.calledOnceWithExactly(200)).to.equal(true);
        const body = res.send.firstCall.args[0];
        expect(body.errors).to.deep.equal({ instagram: { message: 'Failed to remove this social account' } });
        expect(body.syncs).to.have.property('facebook-instagram');
        expect(upsertStub.firstCall.args[0].map((record) => record.platform)).to.deep.equal(['facebook-instagram']);
    });

    it('waits for the delete to finish before reading the accounts back', async () => {
        let isDeleted = false;
        sinon.stub(Store.socialSyncs, 'deleteSync').callsFake(() => new Promise((resolve) => {
            setTimeout(() => {
                isDeleted = true;
                resolve([]);
            }, 10);
        }));
        let wasDeletedBeforeRead = false;
        getSyncsStub.callsFake(() => {
            wasDeletedBeforeRead = isDeleted;
            return Promise.resolve([]);
        });
        const res = buildRes();

        await createUpdateSocialSyncs(buildReq() as any, res, sinon.stub() as any);

        expect(wasDeletedBeforeRead).to.equal(true);
        expect(res.send.firstCall.args[0].errors).to.deep.equal({});
    });
});
