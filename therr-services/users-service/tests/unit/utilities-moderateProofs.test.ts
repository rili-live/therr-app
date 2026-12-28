import axios from 'axios';
import { expect } from 'chai';
import sinon from 'sinon';
import { storage } from '../../src/api/aws';
import { checkIsMediaSafeForWork, checkMediaSafety } from '../../src/handlers/helpers';
import Store from '../../src/store';
import { PROOF_MEDIA_TYPE } from '../../src/utilities/checkinProofs';
import moderateProofs from '../../src/utilities/moderateProofs';

const proof = { id: 'proof-1', mediaPath: 'user-1/content/habits_proof_c1.jpg' };

/**
 * A pact partner sees a proof only once it is `auto_verified`, and `flagged` says the owner posted
 * something unsafe. An outage at Sightengine or in URL signing must record neither.
 */
describe('moderateProofs', () => {
    const privateBucket = process.env.BUCKET_PRIVATE_USER_DATA;
    let getSignedUrl: sinon.SinonStub;
    let axiosGet: sinon.SinonStub;
    let setModerationResult: sinon.SinonStub;

    beforeEach(() => {
        process.env.BUCKET_PRIVATE_USER_DATA = 'private-bucket';
        getSignedUrl = sinon.stub().resolves(['https://signed.example/photo.jpg']);
        sinon.stub(storage, 'bucket').returns({ file: () => ({ getSignedUrl }) } as any);
        axiosGet = sinon.stub(axios, 'get').resolves({ data: { summary: { action: 'accept' } } });
        setModerationResult = sinon.stub(Store.proofs, 'setModerationResult').resolves({});
    });

    afterEach(() => {
        sinon.restore();
        if (privateBucket === undefined) {
            delete process.env.BUCKET_PRIVATE_USER_DATA;
        } else {
            process.env.BUCKET_PRIVATE_USER_DATA = privateBucket;
        }
    });

    it('verifies a proof the check accepts', async () => {
        await moderateProofs([proof]);

        expect(setModerationResult.calledOnce).to.equal(true);
        expect(setModerationResult.firstCall.args[0]).to.equal(proof.id);
        expect(setModerationResult.firstCall.args[1]).to.include({ isSafeForWork: true, verificationStatus: 'auto_verified' });
    });

    it('flags a proof the check rejects', async () => {
        axiosGet.resolves({ data: { summary: { action: 'reject' } } });

        await moderateProofs([proof]);

        expect(setModerationResult.firstCall.args[1]).to.include({ isSafeForWork: false, verificationStatus: 'flagged' });
    });

    const outages: [string, () => void][] = [
        ['Sightengine is down', () => { axiosGet.rejects(new Error('Request failed with status code 503')); }],
        ['Sightengine answers without a verdict', () => { axiosGet.resolves({ data: { status: 'failure' } }); }],
        ['the photo URL cannot be signed', () => { getSignedUrl.rejects(new Error('could not sign')); }],
        ['no bucket is configured', () => { delete process.env.BUCKET_PRIVATE_USER_DATA; }],
    ];

    outages.forEach(([name, breakIt]) => {
        it(`leaves the proof pending when ${name}, and still refuses to publish it`, async () => {
            breakIt();

            await moderateProofs([proof]);

            expect(setModerationResult.called).to.equal(false);
            expect(await checkIsMediaSafeForWork([{ type: PROOF_MEDIA_TYPE, path: proof.mediaPath }])).to.equal(false);
        });
    });

    it('calls a set of photos unsafe when one is, even if another could not be checked', async () => {
        axiosGet.onFirstCall().resolves({ data: {} });
        axiosGet.onSecondCall().resolves({ data: { summary: { action: 'reject' } } });

        expect(await checkMediaSafety([
            { type: PROOF_MEDIA_TYPE, path: 'user-1/a.jpg' },
            { type: PROOF_MEDIA_TYPE, path: 'user-1/b.jpg' },
        ])).to.equal('unsafe');
    });
});
