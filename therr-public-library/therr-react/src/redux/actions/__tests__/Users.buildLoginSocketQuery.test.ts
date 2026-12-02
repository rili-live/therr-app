import { buildLoginSocketQuery } from '../Users';

describe('buildLoginSocketQuery', () => {
    it('keeps the brand and platform the app set on the socket before login', () => {
        expect(buildLoginSocketQuery({ brandVariation: 'habits', platform: 'mobile' }, 'new-token')).toEqual({
            token: 'new-token',
            brandVariation: 'habits',
            platform: 'mobile',
        });
    });

    it('drops the previous user identity and token', () => {
        const query = buildLoginSocketQuery({
            brandVariation: 'habits',
            platform: 'mobile',
            token: 'old-token',
            userId: 'previous-user',
            userName: 'previous',
        }, 'new-token');

        expect(query).toEqual({ token: 'new-token', brandVariation: 'habits', platform: 'mobile' });
    });

    it('is just the token when nothing was set before login (web)', () => {
        expect(buildLoginSocketQuery(undefined, 'new-token')).toEqual({ token: 'new-token' });
        expect(buildLoginSocketQuery({}, 'new-token')).toEqual({ token: 'new-token' });
    });
});
