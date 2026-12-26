import { expect } from 'chai';
import sinon from 'sinon';
import Store from '../../src/store';
import * as usersService from '../../src/api/usersService';
import { updateForum } from '../../src/handlers/forums';

const FORUM_ID = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const headers = { 'x-userid': 'author', 'x-localecode': 'en-us', 'x-brand-variation': 'habits' };

describe('ending live chat access when a group is made private (#3684)', () => {
    let endAccess: sinon.SinonStub;

    beforeEach(() => {
        endAccess = sinon.stub(usersService, 'endNonMemberAccess').resolves({} as any);
    });

    afterEach(() => {
        sinon.restore();
    });

    const update = async (body: any, rows: any[] = [{ id: FORUM_ID }]) => {
        sinon.stub(Store.forums, 'updateForum').resolves(rows);
        const res: any = {};
        res.status = sinon.stub().returns(res);
        res.send = sinon.stub().returns(res);
        await updateForum({ headers, params: { forumId: FORUM_ID.toUpperCase() }, body }, res);
        return res.status.args[0][0];
    };

    it('asks users-service to end it, with the stored group id', async () => {
        expect(await update({ isPublic: false })).to.equal(202);
        expect(endAccess.args).to.deep.equal([[headers, FORUM_ID]]);
    });

    [
        { name: 'the group is public', body: { isPublic: true } },
        { name: 'the edit does not say', body: { title: 'Walkers' } },
        { name: 'the caller may not edit the group', body: { isPublic: false }, rows: [] },
    ].forEach(({ name, body, rows }) => {
        it(`does nothing when ${name}`, async () => {
            await update(body, rows);

            expect(endAccess.called).to.be.eq(false);
        });
    });

    it('still saves the edit when users-service fails', async () => {
        endAccess.rejects(new Error('users-service is down'));

        expect(await update({ isPublic: false })).to.equal(202);
    });
});
