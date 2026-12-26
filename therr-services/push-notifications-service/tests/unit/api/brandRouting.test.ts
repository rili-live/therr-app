import fs from 'fs';
import path from 'path';
import { expect } from 'chai';
import { BrandVariations, PushNotifications } from 'therr-js-utilities/constants';
import { createMessage } from '../../../src/api/firebaseAdmin';

/**
 * Per-brand routing of the FCM message envelope.
 *
 * `createDataOnlyMessage` sets `apns-topic` from the brand's bundle identifier. APNS
 * rejects a push whose topic is not the app's own bundle id, so a case that forgets to
 * forward `brandVariation` silently addresses every one of its iOS pushes to the Therr
 * app — the notification is accepted by FCM and then dropped, with no error visible to
 * the caller. `leaderboardRankMilestone` was doing exactly that.
 *
 * The equivalent slip on `createNotificationMessage` is the Android small-icon tint:
 * a HABITS notification rendered in Therr teal.
 *
 * These assertions walk every branded case rather than spot-checking, so a new
 * notification type that forgets the argument fails here instead of in the field.
 */

const config = {
    deviceToken: 'test-device-token',
    userId: 'a2b1c0d9-0000-4000-8000-000000000001',
    userLocale: 'en-us',
    fromUserName: 'partner',
    habitName: 'Morning run',
    partnerName: 'Sam',
    streakCount: 12,
    previousRecordDays: 9,
    daysRemaining: 3,
    rank: 4,
    pointsBehind: 30,
    hoursLeft: 9,
};

// The only iOS bundle id TherrMobile.xcodeproj builds. Niche branches change
// brandConfig.ts / app.json / build.gradle and leave PRODUCT_BUNDLE_IDENTIFIER
// alone, so an iOS build of any brand is this binary — and every brand's
// apns-topic must therefore be this value until a brand adds its own iOS target.
const THERR_BUNDLE_ID = 'com.therr.mobile.Therr';
const HABITS_ACCENT_COLOR = '#1C7F8A';

// Every type that createMessage renders through createDataOnlyMessage (apns alert).
const DATA_ONLY_TYPES = [
    PushNotifications.Types.latestPostViewcountStats,
    PushNotifications.Types.connectionRequestAccepted,
    PushNotifications.Types.newConnectionRequest,
    PushNotifications.Types.newDirectMessage,
    PushNotifications.Types.newGroupMessage,
    PushNotifications.Types.newLikeReceived,
    PushNotifications.Types.newSuperLikeReceived,
    PushNotifications.Types.nudgeSpaceEngagement,
    PushNotifications.Types.newThoughtReplyReceived,
    PushNotifications.Types.newThoughtRepostReceived,
    PushNotifications.Types.newThoughtMention,
    PushNotifications.Types.dropReceived,
    PushNotifications.Types.dropOpened,
    PushNotifications.Types.leaderboardRankMilestone,
    PushNotifications.Types.leaderboardRankLost,
    PushNotifications.Types.leaderboardPodiumWithinReach,
    PushNotifications.Types.leaderboardDemotionRisk,
    PushNotifications.Types.streakAtRisk,
    // Moved off the display path so Notifee can render its "Check In" action
    // button — the OS-rendered path cannot carry one. See the DEPLOY ORDER note
    // on this case in firebaseAdmin.ts: the client picks the channel from the
    // intent action now, so DAILY_HABIT_REMINDER must be in the mobile
    // REMINDER_ACTION_KEYS or an installed app posts it on the default channel.
    PushNotifications.Types.dailyHabitReminder,
    // The evening "last chance" nudge, and data-only for exactly the same
    // reason: it offers a one-press check-in, and Notifee — the only thing that
    // renders action buttons — never sees a display-path message. Its intent key
    // EVENING_CHECK_IN is already in the mobile REMINDER_ACTION_KEYS, in the
    // same unreleased build dailyHabitReminder is waiting on, so this move
    // inherits that deploy-ordering constraint rather than adding one.
    PushNotifications.Types.eveningCheckIn,
    PushNotifications.Types.streakMilestone,
    PushNotifications.Types.newPersonalRecord,
    PushNotifications.Types.partnerCheckedIn,
    PushNotifications.Types.partnerMissedDay,
    PushNotifications.Types.partnerCelebrated,
    // Pact chat: data-only like the partner family above; iOS gets an alert and the tap carries pactId.
    PushNotifications.Types.pactMessage,
    PushNotifications.Types.pactInvitation,
    PushNotifications.Types.pactNudge,
    PushNotifications.Types.pactAccepted,
    PushNotifications.Types.pactCompleted,
    PushNotifications.Types.pactExpiring,
    // Data-only for the same reason dailyHabitReminder is: it carries a "Start
    // New Cycle" action button, and Notifee only renders buttons on a message
    // that arrives as data. Same DEPLOY ORDER caveat — an installed app with no
    // PACT_ENDED intent filter ignores it entirely.
    PushNotifications.Types.pactEnded,
    // HABITS lifecycle celebrations (docs/HABIT_LIFECYCLE_MESSAGING.md). Data-only
    // like the rest of the streak family — the app is expected to be awake for a
    // milestone about a habit the user is actively keeping.
    PushNotifications.Types.habitEstablished,
    PushNotifications.Types.habitAutomaticity,
    PushNotifications.Types.habitMaintenanceCheckIn,
    // The weekly recap. Data-only for the destination rather than for buttons:
    // Notifee is what carries `weekStartDate` through to the tap, and a recap
    // that cannot name its week opens the wrong one for anyone who taps it a day
    // late. Same DEPLOY ORDER caveat as the rest — WEEKLY_RECAP has to be in the
    // Habits manifest on niche/HABITS-general before an installed build can
    // resolve the action.
    PushNotifications.Types.weeklyRecap,
];

// Every type that createMessage renders through createNotificationMessage (display).
const DISPLAY_TYPES = [
    PushNotifications.Types.createYourProfileReminder,
    PushNotifications.Types.createAMomentReminder,
    PushNotifications.Types.completeDraftReminder,
    PushNotifications.Types.latestPostLikesStats,
    PushNotifications.Types.unreadNotificationsReminder,
    PushNotifications.Types.unclaimedAchievementsReminder,
    PushNotifications.Types.inviteFriendsReminder,
    PushNotifications.Types.achievementCompleted,
    PushNotifications.Types.newGroupMembers,
    PushNotifications.Types.newGroupInvite,
    PushNotifications.Types.newAreasActivated,
    PushNotifications.Types.proximityRequiredMoment,
    PushNotifications.Types.proximityRequiredSpace,
    PushNotifications.Types.streakBroken,
    // Reassurance on a day the user did nothing wrong. It has to survive in the
    // tray whether or not the app is running, because the whole point is that
    // the user learns the net caught them rather than inferring it later.
    PushNotifications.Types.streakFreezeUsed,
    // A charity pledge reminder. Display for the same reason, and because it needs no
    // action button — so it renders on installed builds before the mobile half ships.
    PushNotifications.Types.pledgeMissed,
    // Open pacts. Display for the same reason as `pledgeMissed`: no action button, and they
    // render on installed builds before any manifest change ships.
    PushNotifications.Types.pactJoinRequested,
    PushNotifications.Types.pactJoinApproved,
    PushNotifications.Types.openPactSuggestion,
    PushNotifications.Types.openPactAvailable,
    // Onboarding nurture (#3011): display, no action button, renders on installed builds.
    PushNotifications.Types.habitsFirstHabitNudge,
    PushNotifications.Types.pactInviteUnclaimed,
    PushNotifications.Types.habitsFounderOffer,
    PushNotifications.Types.habitsNewYearPact,
    PushNotifications.Types.habitsSoloGraceEnding,
    PushNotifications.Types.pactAutoContinued,
    // Growth loops: display, no action button.
    PushNotifications.Types.challengeJoined,
    PushNotifications.Types.habitsReferralRewardEarned,
    PushNotifications.Types.pactDeclined,
    PushNotifications.Types.morningMotivation,
    // The one lifecycle message aimed at someone who has stopped opening the
    // app, so it has to render even when the app never wakes to handle it.
    PushNotifications.Types.habitComeback,
    // Same reasoning: aimed at someone who stepped away on purpose.
    PushNotifications.Types.habitPauseReminder,
];

describe('firebaseAdmin brand routing', () => {
    describe('createDataOnlyMessage — apns-topic', () => {
        DATA_ONLY_TYPES.forEach((type) => {
            // Regression: this used to assert 'com.therr.mobile.habits' — a bundle id
            // no target in TherrMobile.xcodeproj builds. APNS silently dropped every
            // data-only push to an iOS Habits install while FCM still returned a
            // message id, so the service logged "Push successfully sent" for
            // notifications no one ever received.
            it(`addresses "${type}" for HABITS to the bundle id that actually ships`, () => {
                const message: any = createMessage(type, {}, config, BrandVariations.HABITS);

                expect(message, `${type} produced no message`).to.not.equal(false);
                expect(message.apns.headers['apns-topic']).to.equal(THERR_BUNDLE_ID);
            });
        });

        it('still addresses THERR pushes to the Therr bundle id', () => {
            const message: any = createMessage(
                PushNotifications.Types.newDirectMessage,
                {},
                config,
                BrandVariations.THERR,
            );

            expect(message.apns.headers['apns-topic']).to.equal(THERR_BUNDLE_ID);
        });

        it('defaults to the Therr bundle id when no brand is supplied', () => {
            const message: any = createMessage(PushNotifications.Types.newDirectMessage, {}, config);

            expect(message.apns.headers['apns-topic']).to.equal(THERR_BUNDLE_ID);
        });

        it('sends the leaderboard milestone as a visible alert, not a silent push', () => {
            // Regression: this case omitted brandVariation, so the alert went out under
            // the Therr topic and APNS dropped it for every Habits install.
            const message: any = createMessage(
                PushNotifications.Types.leaderboardRankMilestone,
                {},
                config,
                BrandVariations.HABITS,
            );

            expect(message.apns.headers['apns-push-type']).to.equal('alert');
            expect(message.apns.payload.aps.alert.title).to.be.a('string').that.is.not.empty;
        });

        it('routes the rank-lost push through the milestone intent action so existing installs can open it', () => {
            // leaderboardRankLost has no intent action of its own on purpose: borrowing the
            // milestone's means no manifest change and no new build before it is tappable.
            const message: any = createMessage(
                PushNotifications.Types.leaderboardRankLost,
                {},
                config,
                BrandVariations.HABITS,
            );

            expect(message.data.clickActionId).to.equal('com.therr.mobile.habits.LEADERBOARD_RANK_MILESTONE');
            expect(message.data.notificationPressActionId).to.equal(PushNotifications.PressActionIds.leaderboardView);
            expect(message.data.notificationBody).to.contain('partner').and.to.contain('#4');
        });

        it('routes the mention push through the reply intent action so existing installs can open the post', () => {
            const message: any = createMessage(
                PushNotifications.Types.newThoughtMention,
                { thought: { id: 'thought-1' } } as any,
                config,
                BrandVariations.HABITS,
            );

            expect(message.data.clickActionId).to.equal('com.therr.mobile.habits.NEW_THOUGHT_REPLY_RECEIVED');
            expect(message.data.notificationPressActionId).to.equal(PushNotifications.PressActionIds.thoughtView);
            expect(JSON.parse(message.data.thought)).to.deep.equal({ id: 'thought-1' });
            expect(message.data.notificationBody).to.contain('mentioned you');
        });

        it('renders the podium-within-reach gap and countdown, opening the leaderboard', () => {
            const message: any = createMessage(
                PushNotifications.Types.leaderboardPodiumWithinReach,
                {},
                config,
                BrandVariations.HABITS,
            );

            expect(message.data.clickActionId).to.equal('com.therr.mobile.habits.LEADERBOARD_RANK_MILESTONE');
            expect(message.data.notificationPressActionId).to.equal(PushNotifications.PressActionIds.leaderboardView);
            expect(message.data.notificationBody).to.contain('#4').and.to.contain('30 XP').and.to.contain('9 hours');
        });

        it('renders the demotion-risk gap in hours on the last two days, opening the leaderboard', () => {
            const message: any = createMessage(
                PushNotifications.Types.leaderboardDemotionRisk,
                {},
                {
                    ...config, rank: 14, pointsBehind: 12, hoursLeft: 33,
                },
                BrandVariations.HABITS,
            );

            expect(message.data.clickActionId).to.equal('com.therr.mobile.habits.LEADERBOARD_RANK_MILESTONE');
            expect(message.data.notificationPressActionId).to.equal(PushNotifications.PressActionIds.leaderboardView);
            expect(message.data.notificationBody).to.contain('#14').and.to.contain('12 XP').and.to.contain('33 hours');
        });

        it('renders the demotion-risk countdown in whole days earlier in the week', () => {
            const message: any = createMessage(
                PushNotifications.Types.leaderboardDemotionRisk,
                {},
                {
                    ...config, rank: 14, pointsBehind: 12, hoursLeft: 58,
                },
                BrandVariations.HABITS,
            );

            expect(message.data.notificationBody).to.contain('3 days').and.not.to.contain('hours');
        });

        it('falls back to anonymous rank-lost copy when the overtaker has no name', () => {
            const message: any = createMessage(
                PushNotifications.Types.leaderboardRankLost,
                {},
                { ...config, fromUserName: '' },
                BrandVariations.HABITS,
            );

            expect(message.data.notificationBody).to.contain('Someone').and.to.contain('#4');
        });
    });

    describe('createNotificationMessage — Android accent color', () => {
        DISPLAY_TYPES.forEach((type) => {
            it(`tints "${type}" with the HABITS accent color`, () => {
                const message: any = createMessage(type, {}, config, BrandVariations.HABITS);

                expect(message, `${type} produced no message`).to.not.equal(false);
                expect(message.android.notification.color).to.equal(HABITS_ACCENT_COLOR);
            });
        });
    });

    describe('click actions', () => {
        it('stamps HABITS display notifications with the habits-prefixed intent action', () => {
            const message: any = createMessage(
                PushNotifications.Types.streakBroken,
                {},
                config,
                BrandVariations.HABITS,
            );

            expect(message.android.notification.clickAction)
                .to.equal(PushNotifications.AndroidIntentActions.Habits.STREAK_BROKEN);
            // The Android manifest must declare this exact action or the tap is a no-op;
            // TherrMobile/__tests__/androidNotificationIntentFilters.test.ts guards that end.
            expect(message.android.notification.clickAction).to.have.string('com.therr.mobile.habits.');
        });

        it('stamps the daily habit reminder with the habits-prefixed intent action', () => {
            // Data-only since the reminder gained action buttons, so the click
            // action moved from android.notification to the data map — which is
            // also what the client reads to pick the notification channel.
            const message: any = createMessage(
                PushNotifications.Types.dailyHabitReminder,
                {},
                config,
                BrandVariations.HABITS,
            );

            expect(message.data.clickActionId)
                .to.equal(PushNotifications.AndroidIntentActions.Habits.DAILY_HABIT_REMINDER);
            expect(message.data.clickActionId).to.have.string('com.therr.mobile.habits.');
        });

        it('stamps HABITS data-only notifications with the habits-prefixed intent action', () => {
            const message: any = createMessage(
                PushNotifications.Types.pactInvitation,
                {},
                config,
                BrandVariations.HABITS,
            );

            expect(message.data.clickActionId)
                .to.equal(PushNotifications.AndroidIntentActions.Habits.PACT_INVITATION);
        });
    });

    // The assertions above pin apns-topic to a constant. This one pins that constant
    // to reality: it reads the Xcode project and fails if the topic we address every
    // brand's iOS pushes to is not a bundle id the project actually builds.
    //
    // Without this, the previous bug is fully reproducible — someone adds a brand,
    // writes the "obvious" bundle id for it, every unit test agrees with them, and
    // APNS silently discards that brand's pushes in production.
    describe('apns-topic matches a shipped iOS target', () => {
        const pbxprojPath = path.resolve(
            __dirname,
            '../../../../../TherrMobile/ios/Therr.xcodeproj/project.pbxproj',
        );

        it('addresses every brand to a PRODUCT_BUNDLE_IDENTIFIER declared in Therr.xcodeproj', function test() {
            if (!fs.existsSync(pbxprojPath)) {
                // The service is also built and tested in a container that only
                // copies therr-services/ — skip rather than fail on a missing peer package.
                // `this.skip()` throws, so nothing below runs.
                this.skip();
            }

            const pbxproj = fs.readFileSync(pbxprojPath, 'utf8');
            const declaredBundleIds = new Set(
                Array.from(pbxproj.matchAll(/PRODUCT_BUNDLE_IDENTIFIER = "?([\w.$()<>:]+)"?;/g))
                    .map((match) => match[1])
                    // The RN template leaves a placeholder on the test target.
                    .filter((id) => !id.includes('org.reactjs.native.example')),
            );

            expect(declaredBundleIds.size, 'found no bundle ids — the pbxproj regex needs updating').to.be.greaterThan(0);

            (Object.values(BrandVariations) as BrandVariations[]).forEach((brand) => {
                const message: any = createMessage(
                    PushNotifications.Types.newDirectMessage,
                    {},
                    config,
                    brand,
                );
                const topic = message.apns.headers['apns-topic'];

                expect(
                    Array.from(declaredBundleIds),
                    `apns-topic "${topic}" for brand "${brand}" is not built by any iOS target. `
                    + 'APNS drops such pushes silently. Either point the brand at the bundle id its '
                    + 'iOS build actually uses, or add the iOS target in the same change.',
                ).to.include(topic);
            });
        });
    });

    it('returns false for an unknown type', () => {
        expect(createMessage('not-a-real-type' as any, {}, config, BrandVariations.HABITS)).to.equal(false);
    });

    // Keeps the two lists above honest. Without this, a notification type added to
    // createMessage is simply absent from both arrays and every assertion still
    // passes — the coverage silently stops being total, which is the one property
    // that makes these tests worth having.
    it('classifies every notification type that createMessage handles', () => {
        const classified = new Set<string>([...DATA_ONLY_TYPES, ...DISPLAY_TYPES]);
        const unclassified = Object.values(PushNotifications.Types)
            .filter((type) => !classified.has(type as string))
            // An unhandled type falls to the `default` branch and returns false.
            .filter((type) => createMessage(type as PushNotifications.Types, {}, config, BrandVariations.HABITS) !== false);

        expect(
            unclassified,
            'add these to DATA_ONLY_TYPES or DISPLAY_TYPES so their brand routing is covered',
        ).to.deep.equal([]);
    });
});
