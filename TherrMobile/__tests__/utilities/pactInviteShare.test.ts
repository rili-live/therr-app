import { buildPactInviteShareMessage, buildPactInviteShareUrl } from '../../main/utilities/pactInviteShare';

const translate = (key: string, params: Record<string, any> = {}) => `${key}|${JSON.stringify(params)}`;

describe('pactInviteShare (#3268)', () => {
    it('puts the habit and the sharer\'s language on the invite link', () => {
        expect(buildPactInviteShareUrl('es', 'maya', 'Correr 5 km')).toMatch(/\/invite\/maya\?habit=Correr%205%20km&lang=es$/);
        expect(buildPactInviteShareUrl('fr-ca', 'maya', '')).toMatch(/\/invite\/maya\?lang=fr$/);
    });

    it('leaves the link alone when there is no habit', () => {
        expect(buildPactInviteShareUrl('en-us', 'maya', '  ')).toMatch(/\/invite\/maya$/);
        expect(buildPactInviteShareUrl('en-us', 'maya', null)).toMatch(/\/invite\/maya$/);
    });

    it('caps a long habit name', () => {
        const url = buildPactInviteShareUrl('en-us', 'maya', 'x'.repeat(200));
        expect(decodeURIComponent(url.split('habit=')[1])).toHaveLength(60);
    });

    it('names the habit in the message, and falls back without one', () => {
        expect(buildPactInviteShareMessage(translate, { habitName: 'Read', shareUrl: 'u' }))
            .toBe('pages.pacts.inviteShare.message|{"habitName":"Read","shareUrl":"u"}');
        expect(buildPactInviteShareMessage(translate, { habitName: '', shareUrl: 'u' }))
            .toBe('pages.pacts.inviteShare.messageNoHabit|{"shareUrl":"u"}');
    });
});
