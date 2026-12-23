import { expect } from 'chai';
import sinon from 'sinon';
import Store from '../../src/store';
import deleteUserData from '../../src/handlers/deleteUserData';
import getReferencedMediaPaths, { MAX_PATHS_PER_REQUEST } from '../../src/handlers/getReferencedMediaPaths';
import { SUPER_ADMIN_ID } from '../../src/constants';

const buildMockRes = () => {
    const res: any = {};
    res.status = sinon.stub().returns(res);
    res.send = sinon.stub().returns(res);
    return res;
};

describe('Maps Delete User Data', () => {
    afterEach(() => {
        sinon.restore();
    });

    it('deletes moments, then events, and hands spaces to the super admin', async () => {
        const momentsStub = sinon.stub(Store.moments, 'delete').resolves([]);
        const eventsStub = sinon.stub(Store.events, 'delete').resolves([]);
        const spacesStub = sinon.stub(Store.spaces, 'reassign').resolves([]);
        const res = buildMockRes();

        await deleteUserData({ headers: { 'x-userid': 'user-1' } }, res);

        expect(momentsStub.calledOnceWith('user-1')).to.equal(true);
        expect(eventsStub.calledOnceWith('user-1')).to.equal(true);
        expect(spacesStub.calledOnceWith('user-1', SUPER_ADMIN_ID)).to.equal(true);
        sinon.assert.callOrder(momentsStub, eventsStub, spacesStub);
        expect(res.status.args[0][0]).to.equal(202);
    });

    it('rejects a request with no user id', async () => {
        const momentsStub = sinon.stub(Store.moments, 'delete').resolves([]);
        const res = buildMockRes();

        await deleteUserData({ headers: {} }, res);

        expect(res.status.args[0][0]).to.equal(401);
        expect(momentsStub.called).to.equal(false);
    });
});

describe('getReferencedMediaPaths handler', () => {
    afterEach(() => {
        sinon.restore();
    });

    it('returns the paths still in use', async () => {
        const stub = sinon.stub(Store.contentMedia, 'getReferencedPathsForDeletion').resolves(['a/b.jpg']);
        const res = buildMockRes();

        await getReferencedMediaPaths({ body: { paths: ['a/b.jpg', 'a/c.jpg'] } }, res);

        expect(stub.calledOnceWith(['a/b.jpg', 'a/c.jpg'])).to.equal(true);
        expect(res.status.args[0][0]).to.equal(200);
        expect(res.send.args[0][0]).to.deep.equal({ paths: ['a/b.jpg'] });
    });

    // The caller deletes whatever is missing from the answer, so a partial answer is worse than none.
    [
        ['no body', undefined],
        ['paths that are not an array', { paths: 'a/b.jpg' }],
        ['an empty path', { paths: ['a/b.jpg', ''] }],
        ['a path that is not a string', { paths: [1] }],
        ['too many paths', { paths: Array.from({ length: MAX_PATHS_PER_REQUEST + 1 }, (_, i) => `a/${i}.jpg`) }],
    ].forEach(([label, body]) => {
        it(`refuses ${label}`, async () => {
            const stub = sinon.stub(Store.contentMedia, 'getReferencedPathsForDeletion').resolves([]);
            const res = buildMockRes();

            await getReferencedMediaPaths({ body }, res);

            expect(res.status.args[0][0]).to.equal(400);
            expect(stub.called).to.equal(false);
        });
    });
});
