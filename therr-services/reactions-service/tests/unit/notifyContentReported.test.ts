import { expect } from 'chai';
import sinon from 'sinon';
import * as internalRest from 'therr-js-utilities/internal-rest-request';
import * as logSpanModule from 'therr-js-utilities/log-or-update-span';
import notifyContentReported from '../../src/utilities/notifyContentReported';

const CONTENT_ID = '6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b';
const makeReq = (body: any) => ({ headers: { 'x-userid': 'me' }, body });

describe('notifyContentReported', () => {
    let request: sinon.SinonStub;

    beforeEach(() => {
        request = sinon.stub(internalRest, 'internalRestRequest').resolves({} as any);
    });

    afterEach(() => {
        sinon.restore();
    });

    it('tells users-service when a post is reported', async () => {
        await notifyContentReported(makeReq({ userHasReported: true }), 'moment', CONTENT_ID, { userHasReported: false });

        expect(request.args[0][1].url).to.contain('/users/internal/content-reported');
        expect(request.args[0][1].data).to.deep.equal({ contentType: 'moment', contentId: CONTENT_ID });
    });

    it('stays quiet for other reactions, and for a post already reported', async () => {
        await notifyContentReported(makeReq({ userHasLiked: true }), 'moment', CONTENT_ID);
        await notifyContentReported(makeReq({ userHasReported: false }), 'moment', CONTENT_ID);
        await notifyContentReported(makeReq({ userHasReported: true }), 'moment', CONTENT_ID, { userHasReported: true });

        expect(request.called).to.equal(false);
    });

    it('logs rather than rejects when users-service is down', async () => {
        request.rejects(new Error('down'));
        const log = sinon.stub(logSpanModule, 'default');
        await notifyContentReported(makeReq({ userHasReported: true }), 'event', CONTENT_ID);

        expect(log.calledOnce).to.equal(true);
    });
});
