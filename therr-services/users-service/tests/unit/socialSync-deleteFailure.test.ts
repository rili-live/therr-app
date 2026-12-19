/**
 * A social sync whose profile lookup returns no username deletes that platform's row (#3541).
 *
 * The delete used to be fired and forgotten: a failure became an unhandled rejection, which reaches the
 * `uncaughtException` handler and exits the process, and getSyncs could run before the row was gone.
 */
import { expect } from 'chai';
import sinon from 'sinon';
import Store from '../../src/store';
import { createUpdateSocialSyncs } from '../../src/handlers/socialSync';

const USER_ID = '5d1c2b3a-4e5f-4a6b-8c7d-9e0f1a2b3c4d';

const makeRes = () => {
    const res: any = {};
    res.status = sinon.stub().returns(res);
    res.send = sinon.stub().returns(res);
    return res;
};

const makeReq = () => ({
    headers: {
        'x-userid': USER_ID,
        'x-brand-variation': 'therr',
    },
    body: {
        syncs: {
            // An empty username makes the profile lookup return no platformUsername, which takes the delete path
            instagram: { username: '' },
        },
    },
});

describe('createUpdateSocialSyncs: deleting a sync (#3541)', () => {
    let unhandled: any[];
    const onUnhandled = (reason: any) => { unhandled.push(reason); };

    beforeEach(() => {
        unhandled = [];
        process.on('unhandledRejection', onUnhandled);
    });

    afterEach(() => {
        process.removeListener('unhandledRejection', onUnhandled);
        sinon.restore();
    });

    it('reports a failed delete under its platform, still runs the save, and leaves nothing unhandled', async () => {
        const deleteSync = sinon.stub(Store.socialSyncs, 'deleteSync').rejects(new Error('statement timeout'));
        const createOrUpdateSyncs = sinon.stub(Store.socialSyncs, 'createOrUpdateSyncs').resolves({ rows: [], failures: [] } as any);
        sinon.stub(Store.socialSyncs, 'getSyncs').resolves([]);
        const res = makeRes();

        await (createUpdateSocialSyncs as any)(makeReq(), res);
        await new Promise((resolve) => { setImmediate(resolve); });

        expect(deleteSync.calledOnceWith(USER_ID, 'instagram')).to.equal(true);
        expect(createOrUpdateSyncs.calledOnce).to.equal(true);
        expect(res.status.calledWith(200)).to.equal(true);
        const body = res.send.firstCall.args[0];
        expect(Object.keys(body.errors)).to.deep.equal(['instagram']);
        expect(unhandled).to.deep.equal([]);
    });

    it('waits for the delete before reading the syncs it returns', async () => {
        const order: string[] = [];
        sinon.stub(Store.socialSyncs, 'deleteSync').callsFake(() => new Promise((resolve) => {
            setTimeout(() => { order.push('delete'); resolve([]); }, 10);
        }) as any);
        sinon.stub(Store.socialSyncs, 'createOrUpdateSyncs').resolves({ rows: [], failures: [] } as any);
        sinon.stub(Store.socialSyncs, 'getSyncs').callsFake(() => {
            order.push('getSyncs');
            return Promise.resolve([]);
        });
        const res = makeRes();

        await (createUpdateSocialSyncs as any)(makeReq(), res);

        expect(order).to.deep.equal(['delete', 'getSyncs']);
        expect(res.status.calledWith(200)).to.equal(true);
        expect(res.send.firstCall.args[0].errors).to.deep.equal({});
    });
});
