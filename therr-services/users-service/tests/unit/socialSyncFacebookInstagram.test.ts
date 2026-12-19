/**
 * Linking Instagram through Facebook asked Graph for the user's own profile (getMe, a single object) and then
 * read it as a list of pages (`data[0]`), so every successful Facebook answer threw and the request 500'd (#3544).
 * The lookup must ask for /me/accounts with the Instagram business account fields, and a response without a
 * `data` array must not throw.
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

const buildReq = (syncs: Record<string, any>) => ({
    headers: { 'x-userid': USER_ID },
    body: { syncs },
});

describe('createUpdateSocialSyncs: facebook-instagram', () => {
    const originalFeedbackEmail = process.env.AWS_FEEDBACK_EMAIL_ADDRESS;
    let upsertStub: sinon.SinonStub;
    let getMeStub: sinon.SinonStub;
    let accountsStub: sinon.SinonStub;

    beforeEach(() => {
        // No recipients, so the admin notification never reaches SES
        delete process.env.AWS_FEEDBACK_EMAIL_ADDRESS;
        getMeStub = sinon.stub(facebookUser, 'getMe');
        accountsStub = sinon.stub(facebookUser, 'getMyInstagramBusinessAccounts');
        upsertStub = sinon.stub(Store.socialSyncs, 'createOrUpdateSyncs').resolves({ rows: [], failures: [] });
        sinon.stub(Store.socialSyncs, 'getSyncs').resolves([]);
        sinon.stub(Store.socialSyncs, 'deleteSync').resolves([] as any);
    });

    afterEach(() => {
        sinon.restore();
        if (originalFeedbackEmail !== undefined) {
            process.env.AWS_FEEDBACK_EMAIL_ADDRESS = originalFeedbackEmail;
        }
    });

    it('saves the Instagram business account from the /me/accounts response shape', async () => {
        const media = { data: [{ id: 'm-1' }] };
        accountsStub.resolves({
            data: {
                data: [
                    { id: 'page-1', name: 'No IG here' },
                    {
                        id: 'page-2',
                        name: 'Cafe',
                        instagram_business_account: {
                            id: 'ig-1', username: 'cafe', followers_count: 420, media_count: 12, media,
                        },
                    },
                ],
            },
        });
        const res = buildRes();

        await createUpdateSocialSyncs(buildReq({ 'facebook-instagram': { accessToken: 'token' } }) as any, res, sinon.stub() as any);

        expect(accountsStub.calledOnceWithExactly('token')).to.equal(true);
        expect(getMeStub.called).to.equal(false);
        expect(res.status.calledOnceWithExactly(200)).to.equal(true);
        expect(upsertStub.firstCall.args[0]).to.deep.equal([{
            userId: USER_ID,
            platform: 'facebook-instagram',
            platformUsername: 'cafe',
            platformUserId: 'ig-1',
            link: 'https://instagram.com/cafe',
            displayName: 'Instagram',
            followerCount: 420,
        }]);
        expect(res.send.firstCall.args[0].instagramMedia).to.deep.equal(media);
    });

    it('does not throw on a response without a data array, and still saves the other platforms', async () => {
        // The shape getMe returns: a single profile object, no `data` list
        accountsStub.resolves({ data: { id: 'fb-1', first_name: 'Jane' } });
        const res = buildRes();

        await createUpdateSocialSyncs(buildReq({
            'facebook-instagram': { accessToken: 'token' },
            instagram: { username: 'jane' },
        }) as any, res, sinon.stub() as any);

        expect(res.status.calledOnceWithExactly(200)).to.equal(true);
        expect(upsertStub.firstCall.args[0].map((record) => record.platform)).to.deep.equal(['instagram']);
    });
});
