import { expect } from 'chai';
import sinon from 'sinon';
import { AccessLevels } from 'therr-js-utilities/constants';
import getMentionSuggestions from '../../src/handlers/mentionSuggestions';
import * as reactionsApi from '../../src/api/reactions';
import Store from '../../src/store';

/** Who may ask, and which people the query is allowed to pick from (#3757). */
describe('mention suggestions handler', () => {
    const ID = '6f1d1c1e-2b1a-4f5e-8c3d-000000000001';
    let suggest: sinon.SinonStub;

    const ask = async (query: any, accessLevels: string[] = []) => {
        const res: any = { status: sinon.stub().returnsThis() };
        await new Promise((resolve) => {
            res.send = resolve;
            (getMentionSuggestions as any)({
                headers: { 'x-userid': 'me', 'x-user-access-levels': JSON.stringify(accessLevels) },
                query,
            }, res);
        });
        return res.status.firstCall.args[0];
    };

    beforeEach(() => {
        suggest = sinon.stub(Store.users, 'getMentionSuggestions').resolves([]);
        sinon.stub(Store.userConnections, 'getLiveConnectionUserIds').resolves([]);
    });

    afterEach(() => {
        sinon.restore();
    });

    it('refuses an unknown context, and one that names nothing', async () => {
        expect(await ask({ context: 'everything', contextId: ID })).to.equal(400);
        expect(await ask({ context: 'group' })).to.equal(400);
        expect(await ask({ context: 'pact', contextId: 'not-an-id' })).to.equal(400);
        expect(await ask({ context: 'reply', contextId: [ID] })).to.equal(400);
        expect(suggest.called).to.equal(false);
    });

    it('offers the partner of a pact that has no member rows', async () => {
        sinon.stub(Store.pacts, 'getById').resolves({ id: ID, creatorUserId: 'me', partnerUserId: 'partner' } as any);
        sinon.stub(Store.pactMembers, 'getByPactId').resolves([]);

        expect(await ask({ context: 'pact', contextId: ID })).to.equal(200);
        expect(suggest.firstCall.args[1].knownIds).to.deep.equal(['me', 'partner']);
    });

    describe('answering a private post', () => {
        const PARENT_ID = '6f1d1c1e-2b1a-4f5e-8c3d-000000000002';
        const authorFirst = async () => {
            await ask({ context: 'reply', contextId: ID });
            return suggest.lastCall.args[1].firstUserId;
        };

        beforeEach(() => {
            sinon.stub(Store.thoughts, 'getAuthorAndVisibility').resolves({ fromUserId: 'author', parentId: PARENT_ID, isPublic: false });
        });

        it('lists the author first for someone who can open the post, or the one it answers', async () => {
            const hasReacted = sinon.stub(reactionsApi, 'hasUserReacted');
            hasReacted.callsFake(async (id) => id === ID);
            expect(await authorFirst()).to.equal('author');
            hasReacted.callsFake(async (id) => id === PARENT_ID);
            expect(await authorFirst()).to.equal('author');
        });

        it('does not tell anyone else who wrote it, also when that is unknown', async () => {
            const hasReacted = sinon.stub(reactionsApi, 'hasUserReacted').resolves(false);
            expect(await authorFirst()).to.equal(undefined);
            hasReacted.rejects(new Error('reactions-service is down'));
            expect(await authorFirst()).to.equal(undefined);
        });
    });

    it('hides test accounts, except from another test account', async () => {
        await ask({ context: 'post' });
        await ask({ context: 'post' }, [AccessLevels.TEST_ACCOUNT]);

        expect(suggest.firstCall.args[1].hideTestAccounts).to.equal(true);
        expect(suggest.secondCall.args[1].hideTestAccounts).to.equal(false);
    });
});
