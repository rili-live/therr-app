import { expect } from 'chai';
import { BrandVariations, PushNotifications } from 'therr-js-utilities/constants';
import { createMessage, isTypeAllowedForBrand } from '../../../src/api/firebaseAdmin';

/**
 * Open pacts: the join request, its approval, and the digest's "your invite went unanswered"
 * suggestion. Each names a person and a habit, and a payload field dropped between the producer
 * and here renders an empty name with no error — which is what these pin.
 */

const baseConfig = {
    deviceToken: 'test-device-token',
    userId: 'a2b1c0d9-0000-4000-8000-000000000001',
    userLocale: 'en-us',
    fromUserName: 'sam_runs',
    habitName: 'Morning run',
    pactId: 'b7c2d1e0-0000-4000-8000-000000000002',
    habitGoalId: 'c8d3e2f1-0000-4000-8000-000000000003',
};

const build = (type: PushNotifications.Types, overrides: Record<string, any> = {}): any => createMessage(
    type,
    {},
    { ...baseConfig, ...overrides } as any,
    BrandVariations.HABITS,
);

const TYPES = [
    PushNotifications.Types.pactJoinRequested,
    PushNotifications.Types.pactJoinApproved,
    PushNotifications.Types.openPactSuggestion,
    PushNotifications.Types.openPactAvailable,
];

describe('open pact push copy', () => {
    it('names the requester and the habit on a join request', () => {
        const message = build(PushNotifications.Types.pactJoinRequested);

        expect(message.notification.body).to.contain('sam_runs');
        expect(message.notification.body).to.contain('Morning run');
    });

    [['en-us', 'Someone '], ['es', 'Alguien '], ['fr-ca', "Quelqu'un "]].forEach(([userLocale, opening]) => {
        it(`does not leave a hole where an unnamed requester goes (${userLocale})`, () => {
            const { body } = build(PushNotifications.Types.pactJoinRequested, { userLocale, fromUserName: undefined }).notification;

            expect(body.startsWith(opening)).to.equal(true);
        });
    });

    it('names the creator and the habit on an approval', () => {
        const message = build(PushNotifications.Types.pactJoinApproved);

        expect(message.notification.body).to.contain('sam_runs');
        expect(message.notification.body).to.contain('Morning run');
    });

    ['en-us', 'es', 'fr-ca'].forEach((userLocale) => {
        it(`tells whoever the host chose who chose them, and not that anyone left (#3871, ${userLocale})`, () => {
            const chosen = build(PushNotifications.Types.pactJoinApproved, { userLocale, pactJoinApprovedReason: 'hostPassed' }).notification;
            const hostLeft = build(PushNotifications.Types.pactJoinApproved, { userLocale, pactJoinApprovedReason: 'hostLeft' }).notification;

            expect(chosen.title).to.equal(hostLeft.title);
            expect(chosen.body).to.not.equal(hostLeft.body);
            expect(chosen.body).to.contain('sam_runs').and.to.contain('Morning run');
            expect(chosen.body).to.not.match(/[{}]|notifications\./);
        });
    });

    // #3730. An unknown reason falls back to "{userName} let you in", so each one is pinned per locale.
    ['en-us', 'es', 'fr-ca'].forEach((userLocale) => {
        it(`tells whoever a pact or challenge passed to that its host left (${userLocale})`, () => {
            const texts = [
                build(PushNotifications.Types.pactJoinApproved, { userLocale }),
                build(PushNotifications.Types.pactJoinApproved, { userLocale, pactJoinApprovedReason: 'hostLeft' }),
                build(PushNotifications.Types.pactJoinApproved, { userLocale, pactJoinApprovedReason: 'partnerLeft' }),
                build(PushNotifications.Types.challengeJoined, { userLocale }),
                build(PushNotifications.Types.challengeJoined, { userLocale, challengeJoinedReason: 'handoffHost' }),
            ].map(({ notification }) => notification);

            expect(new Set(texts.map(({ title }) => title)).size).to.equal(5);
            texts.forEach(({ title, body }) => {
                expect(body).to.contain('Morning run');
                expect(`${title}${body}`).to.not.match(/[{}]|notifications\./);
            });
        });
    });

    // The sender does not know the phone type, and nothing is for sale on iOS (#3223), so an
    // approval held at the free limit may not tell anyone to upgrade.
    describe('an approval held at the free limit', () => {
        ['awaitingCapacity', 'awaitingCapacityStartLimit'].forEach((pactJoinApprovedReason) => {
            ['en-us', 'es', 'fr-ca'].forEach((userLocale) => {
                it(`names who and what, and sells nothing (${pactJoinApprovedReason}, ${userLocale})`, () => {
                    const { body } = build(PushNotifications.Types.pactJoinApproved, { userLocale, pactJoinApprovedReason }).notification;

                    expect(body).to.contain('sam_runs').and.to.contain('Morning run');
                    expect(body).to.not.match(/\{\w+\}/);
                    expect(body).to.not.match(/upgrade|mejora tu plan|version supérieure|Plus/);
                });
            });
        });
    });

    // A handed-off pact (users-service helpers/openPactHandoff.ts) has nobody who said yes, so the
    // ordinary "{creator} let you into their pact" would credit the person who went quiet.
    describe('an open pact handed off by the digest', () => {
        const LOCALES = ['en-us', 'es', 'fr-ca'];

        LOCALES.forEach((userLocale) => {
            it(`names the new host and the habit to the others let in (${userLocale})`, () => {
                const ordinary = build(PushNotifications.Types.pactJoinApproved, { userLocale });
                const message = build(PushNotifications.Types.pactJoinApproved, { userLocale, pactJoinApprovedReason: 'handoff' });

                expect(message.notification.body).to.contain('sam_runs');
                expect(message.notification.body).to.contain('Morning run');
                expect(message.notification.body).to.not.match(/\{\w+\}/);
                expect(message.notification.body).to.not.equal(ordinary.notification.body);
                expect(message.data.pactId).to.equal(baseConfig.pactId);
            });

            it(`tells the new host the pact is theirs, without naming anyone (${userLocale})`, () => {
                const message = build(PushNotifications.Types.pactJoinApproved, { userLocale, pactJoinApprovedReason: 'handoffHost' });

                expect(message.notification.body).to.contain('Morning run');
                expect(message.notification.body).to.not.contain('sam_runs');
                expect(message.notification.body).to.not.match(/\{\w+\}/);
                expect(message.data.pactId).to.equal(baseConfig.pactId);
            });

            // Neither was let in anywhere, so "You're in!" would be wrong for both.
            ['handoffFormerCreator', 'handoffPartner'].forEach((pactJoinApprovedReason) => {
                it(`tells a ${pactJoinApprovedReason} who hosts the pact now, under its own title (${userLocale})`, () => {
                    const ordinary = build(PushNotifications.Types.pactJoinApproved, { userLocale });
                    const message = build(PushNotifications.Types.pactJoinApproved, { userLocale, pactJoinApprovedReason });

                    expect(message.notification.title).to.not.equal(ordinary.notification.title);
                    expect(message.notification.title).to.not.match(/^notifications\./);
                    expect(message.notification.body).to.contain('sam_runs');
                    expect(message.notification.body).to.contain('Morning run');
                    expect(message.notification.body).to.not.match(/\{\w+\}/);
                    expect(message.data.pactId).to.equal(baseConfig.pactId);
                });
            });
        });

        // A pact buddy pairing (users-service handlers/pactBuddies.ts) goes to the person who was
        // waiting. Nobody let anybody in, so "{creator} let you into their pact" would be wrong twice.
        ['en-us', 'es', 'fr-ca'].forEach((userLocale) => {
            it(`tells a waiting buddy who they were paired with, under its own title (${userLocale})`, () => {
                const ordinary = build(PushNotifications.Types.pactJoinApproved, { userLocale });
                const message = build(PushNotifications.Types.pactJoinApproved, { userLocale, pactJoinApprovedReason: 'buddyMatched' });

                expect(message.notification.body).to.contain('sam_runs');
                expect(message.notification.body).to.contain('Morning run');
                expect(message.notification.body).to.not.equal(ordinary.notification.body);
                expect(message.notification.title).to.not.equal(ordinary.notification.title);
            });
        });

        // An approval held because the recipient had no free habit slot (users-service
        // pactJoinRequests.ts § holdApprovalForCapacity). They are invited, not in, so "You're in!"
        // would be false, and what gets them in depends on which cap they hit.
        ['en-us', 'es', 'fr-ca'].forEach((userLocale) => {
            ['awaitingCapacity', 'awaitingCapacityStartLimit'].forEach((pactJoinApprovedReason) => {
                it(`tells a held requester who approved them and what is left to do (${pactJoinApprovedReason}, ${userLocale})`, () => {
                    const ordinary = build(PushNotifications.Types.pactJoinApproved, { userLocale });
                    const message = build(PushNotifications.Types.pactJoinApproved, { userLocale, pactJoinApprovedReason });

                    expect(message.notification.title).to.not.equal(ordinary.notification.title);
                    expect(message.notification.title).to.not.match(/^notifications\./);
                    expect(message.notification.body).to.contain('sam_runs');
                    expect(message.notification.body).to.contain('Morning run');
                    expect(message.notification.body).to.not.match(/\{\w+\}/);
                    expect(message.data.pactId).to.equal(baseConfig.pactId);
                });
            });

            // Archiving frees an active slot but does nothing for the starts-per-window cap.
            it(`suggests archiving only when archiving would help (${userLocale})`, () => {
                const atLimit = build(PushNotifications.Types.pactJoinApproved, { userLocale, pactJoinApprovedReason: 'awaitingCapacity' });
                const outOfStarts = build(PushNotifications.Types.pactJoinApproved, {
                    userLocale,
                    pactJoinApprovedReason: 'awaitingCapacityStartLimit',
                });
                const archive = { 'en-us': /archive/i, es: /archiva/i, 'fr-ca': /archive/i }[userLocale] as RegExp;

                expect(atLimit.notification.body).to.match(archive);
                expect(outOfStarts.notification.body).to.not.match(archive);
            });
        });

        it('falls back to the ordinary copy on an unknown reason', () => {
            const ordinary = build(PushNotifications.Types.pactJoinApproved);
            const message = build(PushNotifications.Types.pactJoinApproved, { pactJoinApprovedReason: 'somethingElse' });

            expect(message.notification.body).to.equal(ordinary.notification.body);
        });
    });

    it('names the habit on the suggestion', () => {
        const message = build(PushNotifications.Types.openPactSuggestion);

        expect(message.notification.body).to.contain('Morning run');
    });

    it('names the habit on the open-pact announcement', () => {
        const message = build(PushNotifications.Types.openPactAvailable);

        expect(message.notification.title).to.contain('Morning run');
        expect(message.notification.body).to.contain('Morning run');
    });

    TYPES.forEach((type) => {
        it(`${type} carries the pact id for routing`, () => {
            expect(build(type).data.pactId).to.equal(baseConfig.pactId);
        });

        it(`${type} is Habits-only`, () => {
            expect(isTypeAllowedForBrand(type, BrandVariations.HABITS)).to.equal(true);
            expect(isTypeAllowedForBrand(type, BrandVariations.THERR)).to.equal(false);
        });

        ['es', 'fr-ca'].forEach((userLocale) => {
            it(`${type} renders every placeholder in ${userLocale}`, () => {
                const message = build(type, { userLocale });

                expect(message.notification.title).to.be.a('string').and.not.match(/\{\w+\}/);
                expect(message.notification.body).to.contain('Morning run');
                expect(message.notification.body).to.not.match(/\{\w+\}/);
            });
        });
    });
});
