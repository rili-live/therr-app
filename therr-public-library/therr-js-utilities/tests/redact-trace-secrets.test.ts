import { expect } from 'chai';
import {
    REDACTED, redactEventSecrets, redactQuerySecrets, redactSpanUrls, redactUrlSecrets,
} from '../src/redact-trace-secrets';

const JWT = 'eyJhbGciOiJIUzI1NiJ9.eyJpZCI6InVzZXItMSJ9.c2lnbmF0dXJl';
const UUID = '0d9e7c1c-3f0e-4b43-9d55-0a6b3f6f1a11';

describe('redactUrlSecrets', () => {
    it('redacts the login token in a socket handshake and keeps the rest', () => {
        expect(redactUrlSecrets(`/socketio/?userId=u1&token=${JWT}&brandVariation=habits&EIO=4&transport=websocket`))
            .to.equal(`/socketio/?userId=u1&token=${REDACTED}&brandVariation=habits&EIO=4&transport=websocket`);
    });

    it('redacts credentials sent to outside APIs', () => {
        expect(redactUrlSecrets('https://maps.googleapis.com/maps/api/place/details/json?place_id=p1&key=secret'))
            .to.equal(`https://maps.googleapis.com/maps/api/place/details/json?place_id=p1&key=${REDACTED}`);
        expect(redactUrlSecrets('https://graph.facebook.com/v18.0/me?fields=id,email&access_token=secret'))
            .to.equal(`https://graph.facebook.com/v18.0/me?fields=id,email&access_token=${REDACTED}`);
        expect(redactUrlSecrets('https://api.example.com/oauth/access_token/?client_secret=secret&code=secret'))
            .to.equal(`https://api.example.com/oauth/access_token/?client_secret=${REDACTED}&code=${REDACTED}`);
    });

    it('treats the spellings of one name alike', () => {
        ['idToken', 'id_token', 'invite-token', 'X-Goog-Signature'].forEach((name) => {
            expect(redactUrlSecrets(`/a?${name}=secret`)).to.equal(`/a?${name}=${REDACTED}`);
        });
    });

    it('redacts a token in the path', () => {
        expect(redactUrlSecrets(`/v1/users/verify/${UUID}`)).to.equal(`/v1/users/verify/${REDACTED}`);
        expect(redactUrlSecrets(`/es/invite/link/${UUID}?lang=es`)).to.equal(`/es/invite/link/${REDACTED}?lang=es`);
        expect(redactUrlSecrets('/purchases/subscriptions/p/tokens/abcdefgh.AO-J1Oabcdefgh:acknowledge'))
            .to.equal(`/purchases/subscriptions/p/tokens/${REDACTED}:acknowledge`);
    });

    it('redacts a JWT wherever it is', () => {
        expect(redactUrlSecrets(`/a?state=${JWT}`)).to.equal(`/a?state=${REDACTED}`);
    });

    it('redacts a bare query string', () => {
        expect(redactUrlSecrets('token=secret&page=2')).to.equal(`token=${REDACTED}&page=2`);
    });

    it('leaves ordinary URLs alone', () => {
        [
            '/v1/moments/eeed105f-2c79-4630-a4f7-051fd45d9267/details',
            '/v1/spaces/search?query=token&itemsPerPage=20&pageNumber=1&latitude=42.3',
            '/v1/users/verify/resend',
            '/',
        ].forEach((url) => expect(redactUrlSecrets(url)).to.equal(url));
    });
});

describe('redactSpanUrls', () => {
    it('rewrites only the URL attributes that hold a credential', () => {
        const written: string[] = [];
        const attributes: Record<string, any> = {
            'http.url': `https://websocket-service.therr.com/socketio/?token=${JWT}`,
            'http.target': `/socketio/?token=${JWT}`,
            'url.path': '/socketio/',
            'http.status_code': 400,
        };
        const span = {
            attributes,
            setAttribute: (name: string, value: string) => { attributes[name] = value; written.push(name); },
        };

        redactSpanUrls(span);

        expect(JSON.stringify(attributes)).to.not.contain('eyJ');
        expect(written).to.deep.equal(['http.url', 'http.target']);
    });

    it('accepts a span that is not recording', () => {
        expect(() => redactSpanUrls({ setAttribute: () => undefined })).to.not.throw();
    });
});

describe('redactQuerySecrets', () => {
    it('hides OAuth codes and tokens, and leaves the request\'s own query alone', () => {
        const query = { code: 'oauth-code', token: 'secret', lang: 'es' };

        expect(redactQuerySecrets(query)).to.deep.equal({ code: REDACTED, token: REDACTED, lang: 'es' });
        expect(query.code).to.equal('oauth-code');
        expect(redactQuerySecrets(undefined)).to.deep.equal({});
    });
});

describe('redactEventSecrets', () => {
    it('redacts URL, query and route params without changing the request', () => {
        const query = { token: 'secret', lang: 'es' };
        const event = {
            data: {
                'request.original_url': '/verify-account?token=secret&lang=es',
                'request.query': query,
                'request.param.token': UUID,
                'request.param.0': `/claim-pact/${UUID}`,
                'request.param.spaceId': UUID,
                'request.secure': true,
                url: `https://api.therr.com/v1/users-service/users/invites/${UUID}`,
                messages: 'Failed to prefetch data',
            } as Record<string, unknown>,
        };

        redactEventSecrets(event);

        expect(event.data).to.deep.equal({
            'request.original_url': `/verify-account?token=${REDACTED}&lang=es`,
            'request.query': { token: REDACTED, lang: 'es' },
            'request.param.token': REDACTED,
            'request.param.0': `/claim-pact/${REDACTED}`,
            'request.param.spaceId': UUID,
            'request.secure': true,
            url: `https://api.therr.com/v1/users-service/users/invites/${REDACTED}`,
            messages: 'Failed to prefetch data',
        });
        expect(query.token).to.equal('secret');
    });

    it('accepts an event with no data', () => {
        expect(() => redactEventSecrets({})).to.not.throw();
    });
});
