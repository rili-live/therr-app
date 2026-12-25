/**
 * handleServiceRequest — malformed paths are refused, ordinary ones forwarded untouched.
 */
import { expect } from 'chai';
import * as sinon from 'sinon';
import handleServiceRequest from '../../../src/middleware/handleServiceRequest';
import * as restRequestModule from '../../../src/utilities/restRequest';

describe('handleServiceRequest path', () => {
    let restRequestStub: sinon.SinonStub;

    beforeEach(() => {
        restRequestStub = sinon.stub(restRequestModule, 'default').resolves({ data: {} } as any);
    });

    afterEach(() => {
        sinon.restore();
    });

    const call = async (url: string, overrideUrl?: string) => {
        const send = sinon.spy();
        const status = sinon.stub().returns({ send });
        await handleServiceRequest({ basePath: 'http://users-service:7771/v1', method: 'get', overrideUrl })({
            url, ip: '8.8.8.8', headers: {}, body: {},
        }, { status, send });

        return status.firstCall?.args[0];
    };

    [
        '/a/..\\b', '/a/%2e%2e\\b', '/a/../b', '/a/%2E%2e/b', '/a/.%2e', '/a/./b', '/a\\b', '/a#/b',
    ].forEach((url) => {
        it(`refuses ${url}`, async () => {
            expect(await call(url)).to.equal(400);
            expect(restRequestStub.callCount).to.equal(0);
        });
    });

    it('refuses such a path when a route builds its own', async () => {
        expect(await call('/a', '/a/../b')).to.equal(400);
    });

    [
        '/users/by-username/jane.doe', '/users/by-username/..jane', '/users/by-username/%C3%A9ric', '/a/b?query=..%5C..\\x&path=../y',
        '/user-files/abc/file.name.jpg', '/a/', '/',
    ].forEach((url) => {
        it(`forwards ${url} untouched`, async () => {
            await call(url);

            expect(restRequestStub.firstCall.args[0].url).to.equal(`http://users-service:7771/v1${url}`);
        });
    });
});
