import { expect } from 'chai';
import { BrandVariations, PushNotifications } from 'therr-js-utilities/constants';
import { createMessage } from '../../../src/api/firebaseAdmin';

/** The group chat push, for every member and for one the message tags (#3761). */
describe('group message push', () => {
    const build = (userLocale: string, isMention?: boolean, fromUserName: string | undefined = 'sam'): any => createMessage(
        PushNotifications.Types.newGroupMessage,
        { groupId: 'group-1' },
        {
            deviceToken: 'test-device-token', userId: 'user-1', userLocale, fromUserName, groupName: 'Runners', isMention,
        } as any,
        BrandVariations.THERR,
    );

    [['en-us', 'sam mentioned you in Runners'], ['es', 'sam te mencionó en Runners'], ['fr-ca', "sam t'a mentionné dans Runners"]]
        .forEach(([locale, body]) => {
            it(`names the sender and the group when it tags the recipient, in ${locale}`, () => {
                expect(build(locale, true).data.notificationBody).to.equal(body);
            });

            it(`keeps the usual text for everyone else, in ${locale}`, () => {
                expect(build(locale).data.notificationBody).to.contain('Runners').and.not.contain('sam');
                expect(build(locale).data.notificationTitle).to.not.equal(build(locale, true).data.notificationTitle);
            });
        });

    it('says "someone" in the reader\'s language when the sender has no name', () => {
        expect(build('fr-ca', true, '').data.notificationBody).to.equal("Quelqu'un t'a mentionné dans Runners");
    });

    it('opens the group either way, so installed builds need no update', () => {
        const [usual, mention] = [build('en-us'), build('en-us', true)];

        ['type', 'groupId', 'clickActionId', 'notificationPressActionId', 'notificationLinkPressActions'].forEach((key) => {
            expect(mention.data[key], key).to.equal(usual.data[key]);
        });
        expect(mention.data.groupId).to.equal('group-1');
    });
});
