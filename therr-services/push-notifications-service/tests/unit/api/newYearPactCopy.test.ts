import { expect } from 'chai';
import { BrandVariations, PushNotifications } from 'therr-js-utilities/constants';
import { createMessage, isTypeAllowedForBrand } from '../../../src/api/firebaseAdmin';

/**
 * The Dec 31 "new year, new pact" push (#3296). The year is interpolated from the digest's payload,
 * so a dropped field would render "Pick your  habit" with no error anywhere. No outcome claims.
 */
const build = (userLocale: string, extras: Record<string, any> = { year: 2027 }): any => createMessage(
    PushNotifications.Types.habitsNewYearPact,
    {},
    {
        deviceToken: 'test-device-token',
        userId: 'a2b1c0d9-0000-4000-8000-000000000001',
        userLocale,
        ...extras,
    } as any,
    BrandVariations.HABITS,
);

describe('new year pact push copy', () => {
    ['en-us', 'es', 'fr-ca'].forEach((locale) => {
        it(`names the year and leaves no placeholder (${locale})`, () => {
            const { title, body } = build(locale).notification;
            expect(title).to.be.a('string').and.not.equal('');
            expect(body).to.contain('2027');
            expect(`${title} ${body}`).to.not.match(/\{\w+\}|notifications\./);
        });
    });

    it('makes no outcome claim', () => {
        const { title, body } = build('en-us').notification;
        expect(`${title} ${body}`).to.not.match(/last|stick|guarantee|proven|succeed/i);
    });

    it('is Habits-only', () => {
        expect(isTypeAllowedForBrand(PushNotifications.Types.habitsNewYearPact, BrandVariations.HABITS)).to.equal(true);
        expect(isTypeAllowedForBrand(PushNotifications.Types.habitsNewYearPact, BrandVariations.THERR)).to.equal(false);
    });
});
