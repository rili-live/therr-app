import { expect } from 'chai';
import sinon from 'sinon';
import Store from '../../src/store';
import ForumsStore, { FORUMS_TABLE_NAME } from '../../src/store/ForumsStore';
import getReferencedMediaPaths, { MAX_PATHS_PER_REQUEST } from '../../src/handlers/getReferencedMediaPaths';

const buildMockRes = () => {
    const res: any = {};
    res.status = sinon.stub().returns(res);
    res.send = sinon.stub().returns(res);
    return res;
};

describe('getReferencedMediaPaths handler', () => {
    afterEach(() => {
        sinon.restore();
    });

    it('returns the paths still in use', async () => {
        const stub = sinon.stub(Store.forums, 'getReferencedMediaPaths').resolves(['a/b.jpg']);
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
            const stub = sinon.stub(Store.forums, 'getReferencedMediaPaths').resolves([]);
            const res = buildMockRes();

            await getReferencedMediaPaths({ body }, res);

            expect(res.status.args[0][0]).to.equal(400);
            expect(stub.called).to.equal(false);
        });
    });
});

describe('ForumsStore.getReferencedMediaPaths', () => {
    // Groups outlive their creator under every brand, so a brand filter here would delete a
    // picture another brand's group still shows.
    it('looks at every brand, on the write pool', async () => {
        const db = {
            read: { query: sinon.stub().rejects(new Error('must not read from the replica')) },
            write: { query: sinon.stub().resolves({ rows: [{ path: 'a/b.jpg' }] }) },
        };

        const result = await new ForumsStore(db as any).getReferencedMediaPaths(['a/b.jpg', 'a/c.jpg']);

        expect(result).to.deep.equal(['a/b.jpg']);
        expect(db.write.query.args[0][0]).to.contain(FORUMS_TABLE_NAME);
        expect(db.write.query.args[0][0]).to.not.contain('brandVariation');
        expect(db.write.query.args[0][1]).to.deep.equal([['a/b.jpg', 'a/c.jpg']]);
    });

    it('does not query for an empty list', async () => {
        const db = { read: { query: sinon.stub() }, write: { query: sinon.stub() } };

        expect(await new ForumsStore(db as any).getReferencedMediaPaths([])).to.deep.equal([]);
        expect(db.write.query.called).to.equal(false);
    });
});
