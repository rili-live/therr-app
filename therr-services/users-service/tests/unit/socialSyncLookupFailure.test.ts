/**
 * One failed profile lookup must cost only its own platform (#3628).
 *
 * Twitter answered 403 on every production call, which rejected the whole request with a 500 and dropped the
 * other platforms. Separately, a lookup that caught its own network error reported no details, which was read as
 * "no such profile" and deleted the account the user had already linked.
 */
import { expect } from 'chai';
import sinon from 'sinon';
import axios from 'axios';
import * as facebookUser from '../../src/api/facebook/user';
import Store from '../../src/store';
import { createUpdateSocialSyncs } from '../../src/handlers/socialSync';

const USER_ID = 'user-1';

describe('createUpdateSocialSyncs: a failed lookup', () => {
    const originalFeedbackEmail = process.env.AWS_FEEDBACK_EMAIL_ADDRESS;
    const originalAdapter = axios.defaults.adapter;
    let upsertStub: sinon.SinonStub;
    let deleteStub: sinon.SinonStub;

    beforeEach(() => {
        // No recipients, so the admin notification never reaches SES
        delete process.env.AWS_FEEDBACK_EMAIL_ADDRESS;
        upsertStub = sinon.stub(Store.socialSyncs, 'createOrUpdateSyncs').resolves({ rows: [], failures: [] });
        deleteStub = sinon.stub(Store.socialSyncs, 'deleteSync').resolves([] as any);
        sinon.stub(Store.socialSyncs, 'getSyncs').resolves([]);
    });

    afterEach(() => {
        axios.defaults.adapter = originalAdapter;
        sinon.restore();
        if (originalFeedbackEmail !== undefined) {
            process.env.AWS_FEEDBACK_EMAIL_ADDRESS = originalFeedbackEmail;
        }
    });

    const sync = async (syncs: Record<string, any>) => {
        const res: any = {};
        res.status = sinon.stub().returns(res);
        res.send = sinon.stub().returns(res);
        await (createUpdateSocialSyncs as any)({ headers: { 'x-userid': USER_ID }, body: { syncs } }, res);
        return { status: res.status.firstCall.args[0], body: res.send.firstCall.args[0] };
    };

    const rejectLookupsWith = (response?: any) => {
        axios.defaults.adapter = () => Promise.reject(Object.assign(new Error('lookup failed'), { response }));
    };

    const expectOnlyInstagramSaved = (platform: string, { status, body }: any) => {
        expect(status).to.equal(200);
        expect(body.errors).to.have.all.keys(platform);
        expect(body.errors[platform].message).to.be.a('string');
        expect(upsertStub.firstCall.args[0].map((record) => record.platform)).to.deep.equal(['instagram']);
        expect(deleteStub.called).to.equal(false);
    };

    [
        ['twitter', { username: 'jane' }],
        ['tiktok', { accessToken: 'token' }],
        ['youtube', { username: 'channel' }],
    ].forEach(([platform, params]: any) => {
        it(`${platform}: a 403 is reported under its platform and the others are saved`, async () => {
            rejectLookupsWith({ status: 403, data: { title: 'Client Forbidden' } });

            expectOnlyInstagramSaved(platform, await sync({ [platform]: params, instagram: { username: 'jane' } }));
        });

        it(`${platform}: no response at all is reported, and never deletes the linked account`, async () => {
            rejectLookupsWith();

            expectOnlyInstagramSaved(platform, await sync({ [platform]: params, instagram: { username: 'jane' } }));
        });
    });

    it('facebook-instagram: a lookup that failed without details never deletes the linked account', async () => {
        sinon.stub(facebookUser, 'getMyInstagramBusinessAccounts').resolves({ data: { errors: undefined } } as any);

        expectOnlyInstagramSaved('facebook-instagram', await sync({
            'facebook-instagram': { accessToken: 'token' },
            instagram: { username: 'jane' },
        }));
    });

    it('keeps the platform\'s own error details, which the app reads', async () => {
        const errors = [{ title: 'Not Found Error' }];
        axios.defaults.adapter = (config) => Promise.resolve({
            data: { errors }, status: 200, statusText: 'OK', headers: {}, config,
        } as any);

        const { status, body } = await sync({ twitter: { username: 'nobody' } });

        expect(status).to.equal(200);
        expect(body.errors.twitter).to.deep.equal(errors);
        expect(deleteStub.called).to.equal(false);
    });
});
