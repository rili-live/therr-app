import { IPostType } from '../../types';

export enum Types {
    // Event Driven
    achievementCompleted = 'achievement-completed',
    connectionRequestAccepted = 'connection-request-accepted',
    newConnectionRequest = 'new-connection-request',
    newDirectMessage = 'new-direct-message',
    newGroupInvite = 'new-group-invite',
    newGroupMessage = 'new-group-message',
    newGroupMembers = 'new-group-members',
    newLikeReceived = 'new-like-received',
    newSuperLikeReceived = 'new-super-like-received',
    newAreasActivated = 'new-moments-activated',
    nudgeSpaceEngagement = 'nudge-space-engagement',
    postVisitReviewReminder = 'post-visit-review-reminder',
    proximityRequiredMoment = 'proximity-required-moment',
    proximityRequiredSpace = 'proximity-required-space',
    newThoughtReplyReceived = 'new-thought-reply-received',
    newThoughtRepostReceived = 'new-thought-repost-received',
    // Tagged with @username in a post, reply or repost. Reuses the NEW_THOUGHT_REPLY_RECEIVED intent action, so it
    // needs no native change.
    newThoughtMention = 'new-thought-mention',
    reportConfirmed = 'report-confirmed',

    // Drops (docs/DROPS.md): a note or photo a connection left at a place for one person, which
    // opens only once that person goes there. Therr only — excluded from HABITS in
    // push-notifications-service. Both are data-only with the `dropView` press action, and both
    // carry `drop` ({ id, placeName }) in the data map so the tap lands on the drop itself.
    //
    // To the recipient, when a connection leaves them a drop. Sent inline: it is the direct
    // consequence of the sender's tap, and the drop is useless to someone who never hears of it.
    dropReceived = 'drop-received',
    // To the sender, when the recipient opens it — unless the recipient chose not to tell them.
    dropOpened = 'drop-opened',

    // Leaderboards (all brands)
    leaderboardRankMilestone = 'leaderboard-rank-milestone',
    // Sent to a user bumped out of the weekly top 3 by someone climbing past them.
    // Reuses the LEADERBOARD_RANK_MILESTONE intent action, so it needs no native change.
    leaderboardRankLost = 'leaderboard-rank-lost',
    // Sunday's last digest before the Monday (UTC) reset, to users a short XP gap from #3.
    // Same intent-action reuse as leaderboardRankLost.
    leaderboardPodiumWithinReach = 'leaderboard-podium-within-reach',
    // Late-week digests, to a Habits user below their league's demotion line who has not checked
    // in yet that day. Same intent-action reuse as leaderboardRankLost.
    leaderboardDemotionRisk = 'leaderboard-demotion-risk',

    // Automation
    createYourProfileReminder = 'create-your-profile-reminder',
    createAMomentReminder = 'create-a-moment-reminder',
    completeDraftReminder = 'complete-draft-reminder',
    latestPostLikesStats = 'latest-post-likes-stats',
    latestPostViewcountStats = 'latest-post-viewcount-stats',
    unreadNotificationsReminder = 'unread-notifications-reminder',
    unclaimedAchievementsReminder = 'unclaimed-achievements-reminder',
    inviteFriendsReminder = 'invite-friends-reminder',

    // HABITS: Pact Lifecycle
    pactInvitation = 'pact-invitation',
    pactNudge = 'pact-nudge',
    pactAccepted = 'pact-accepted',
    pactDeclined = 'pact-declined',
    pactCompleted = 'pact-completed',
    pactExpiring = 'pact-expiring',
    // Fired by the digest's expiry sweep, for *every* pact whose window has
    // passed — not only the ones the member saw through. It is deliberately
    // separate from `pactCompleted`, whose copy congratulates both partners:
    // the sweep cannot tell a finisher from someone who dropped out in week
    // one, and telling the latter they "finished" is the failure mode the
    // streak-freeze work was careful to avoid.
    //
    // This is also the only moment renewal is legal — `isPactRenewable` is
    // false for a pact that has not yet passed its `endDate`, so the renew
    // CTA cannot ride `pactExpiring`.
    pactEnded = 'pact-ended',
    // Open pacts (habits.pacts.isOpen). All three are display notifications with no click
    // action, for the reason `pledgeMissed` is: they render on every installed build today, and
    // the tap opens the app rather than dead-ending on an intent action an older manifest lacks.
    //
    // To the creator of an open pact, when someone outside it asks to join. Sent inline — it
    // is the direct consequence of the requester's tap. The in-app PACT_JOIN_REQUEST
    // notification row is what routes to the pact.
    pactJoinRequested = 'pact-join-requested',
    // To the requester, when the creator approves them. A decline is deliberately silent.
    pactJoinApproved = 'pact-join-approved',
    // Queued by the daily habits digest, once per pact ever, to a creator whose invitees never
    // answered — when someone else's open pact on the same habit could take them instead.
    openPactSuggestion = 'open-pact-suggestion',
    // To people tracking the same habit with no pact on it, the first time a pact is opened.
    // Queued, once per pact and at most one per recipient per day (users-service
    // handlers/helpers/openPactAnnouncement.ts).
    openPactAvailable = 'open-pact-available',

    // HABITS: Onboarding nurture (#3011), queued by the daily habits digest, once per user (or per
    // invite) ever. Display pushes with no click action, like the open-pact set above, so they
    // render on every installed build and the tap opens the app.
    //
    // To an account a day or more old with no habit and no pact.
    habitsFirstHabitNudge = 'habits-first-habit-nudge',
    // To an inviter whose invite has gone unanswered for a day.
    pactInviteUnclaimed = 'pact-invite-unclaimed',
    // To a user who has checked in 3+ times over their first week and still has no partner.
    habitsFounderOffer = 'habits-founder-offer',
    // To a user whose first solo habit's grace week ends within a day, with no invite sent yet (#3267).
    habitsSoloGraceEnding = 'habits-solo-grace-ending',
    // To every member of a pact the digest carried into its next cycle, all members still active (#3271).
    pactAutoContinued = 'pact-auto-continued',

    // HABITS: Seasonal (#3296). To every Friends with Habits user with habit and marketing pushes on,
    // once per year: on Dec 31, at their local morning, "pick your <year> habit and invite one friend".
    // Display, no click action, so it renders on every installed build and the tap opens the app.
    habitsNewYearPact = 'habits-new-year-pact',

    // HABITS: Growth loops. Display pushes with no click action, like the onboarding set above.
    //
    // To a challenge's creator when someone joins it from the share link. Once per joiner.
    challengeJoined = 'challenge-joined',
    // To a user whose invited friends just became active enough to earn them the founder unlock.
    habitsReferralRewardEarned = 'habits-referral-reward-earned',

    // HABITS: Partner Activity
    partnerCheckedIn = 'partner-checked-in',
    partnerMissedDay = 'partner-missed-day',
    partnerCelebrated = 'partner-celebrated',
    // Pact chat (docs/niche-sub-apps/habits/HABITS_PACT_CHAT_DESIGN.md). Queued by users-service,
    // at most one per pact per recipient per hour (the dedupe key carries the message's UTC hour),
    // and skipped at send time when the recipient has already read the thread. Data-only, with
    // the `pactView` press action; the tap opens the pact's chat.
    pactMessage = 'pact-message',

    // HABITS: Streaks
    streakMilestone = 'streak-milestone',
    streakAtRisk = 'streak-at-risk',
    streakBroken = 'streak-broken',
    newPersonalRecord = 'new-personal-record',
    // Fired when a streak freeze is *spent*, not when one is earned. "Build in
    // the miss" is a rule agreed in advance: the safety net only changes
    // behaviour if the user knows it caught them, so this is the one moment the
    // mechanic must announce itself.
    streakFreezeUsed = 'streak-freeze-used',

    // HABITS: Weekly recap
    //
    // The one retrospective notification in the set. Everything else here is
    // about today — a nudge, a streak at risk, a milestone just crossed — and
    // fires on the day it is about. This one fires on the user's local Monday
    // and is about the week that just closed, which is why its dedupe key is
    // stamped with the *week start*, not the send date.
    //
    // It is only sent to someone who actually did something in that week (see
    // the digest's recap pass). A recap reading "0 check-ins" is a report card
    // nobody asked for; the comeback path (`habitComeback`) already owns the
    // lapsed user, and it says something more useful.
    weeklyRecap = 'weekly-recap',

    // HABITS: Charity pledges (WORK_IN_PROGRESS § 2.8, Phase A)
    //
    // Sent on the user's local Monday when the week that just closed missed a pact habit they
    // had pledged against. Like `weeklyRecap` it is about a closed week, so its dedupe key is
    // stamped with that week's start. No money moves: the copy reminds the member of their
    // own promise and the app links out to the charity. A week a streak freeze covered is
    // never a miss — the pledge must not contradict the streak rules.
    pledgeMissed = 'pledge-missed',

    // HABITS: Reminders
    dailyHabitReminder = 'daily-habit-reminder',
    morningMotivation = 'morning-motivation',
    eveningCheckIn = 'evening-check-in',

    // HABITS: Lifecycle (see docs/HABIT_LIFECYCLE_MESSAGING.md)
    //
    // These mark transitions in how hard the app is *allowed to push*, not just
    // things to celebrate. `habitEstablished` is the point daily nudging tapers
    // and `habitAutomaticity` is the point it stops, so adding a sender for one
    // of these without going through habitPhaseEngine will desynchronize the
    // celebration from the cadence change it is supposed to announce.
    habitEstablished = 'habit-established',
    habitAutomaticity = 'habit-automaticity',
    habitMaintenanceCheckIn = 'habit-maintenance-check-in',
    habitComeback = 'habit-comeback',

    // HABITS: Paused habits (see docs/FEATURES.md → Pausing a habit)
    //
    // Queued when a user pauses a habit, at 7, 14 and 30 days out, and dropped at send time
    // once the pause has ended (utilities/checkinNudgeFreshness.ts). The day it is sent for
    // rides in the payload as `dayCount` and picks the copy; the last one says it is the last.
    // Keyed on the pause, never on a date, so it is in the worker's UNCAPPABLE_TYPES.
    habitPauseReminder = 'habit-pause-reminder',
}

export enum PressActionIds {
    default = 'default',
    discovered = 'discovered',
    drafts = 'drafts',
    exchange = 'exchange-coins',
    markAsRead = 'mark-as-read',
    momentView = 'view-moment',
    nudge = 'nudge',
    dmView = 'view-dm',
    dmReplyToMsg = 'reply-to-dm-msg',
    groupView = 'view-group',
    groupReplyToMsg = 'reply-to-group-msg',
    reportView = 'view-report',
    thoughtView = 'view-thought',
    // Opens one drop (docs/DROPS.md). The payload must carry `drop` with its id.
    dropView = 'view-drop',
    spaceView = 'view-space',
    userView = 'view-user',
    userAcceptConnectionRequest = 'accept-user-connection-request',
    // HABITS
    pactView = 'view-pact',
    pactAccept = 'accept-pact',
    // Opens the renewal flow for a finished pact. Like `habitCheckin` this
    // names an action with a precondition rather than a plain destination, so
    // the payload carrying it must also carry an unambiguous `pactId` — and
    // the pact must actually be renewable (`isPactRenewable`), which only
    // holds once its window has passed.
    pactRenew = 'renew-pact',
    checkinView = 'view-checkin',
    streakView = 'view-streak',
    // Opens the weekly recap for one specific week. Like `pactRenew` this names
    // a destination that only makes sense with an argument: the payload that
    // carries it must also carry `weekStartDate` (the Monday of the week being
    // recapped), or the screen falls back to the most recently closed week —
    // which is the wrong week for anyone who taps the notification late.
    weeklyRecapView = 'view-weekly-recap',
    // Completes a check-in from the notification itself, without opening the
    // app. Unlike every other id here it names a *mutation*, so the payload
    // that carries it must also carry an unambiguous `habitGoalId` — a nudge
    // that rolls several habits together has nothing to check into and must
    // offer `checkinView` instead.
    habitCheckin = 'habit-checkin',
    // Opens one habit with its pause dialog up — the way out offered on a check-in nudge whose
    // streak ends tonight with no freezes left. Navigation, not a mutation: pausing changes what
    // the user's streaks promise, so it is confirmed in the app, never fired from the tray. The
    // payload must carry an unambiguous `habitGoalId`. An older build that does not know this id
    // falls through to the type route, which opens the same habit without the dialog.
    habitPause = 'habit-pause',
    // Completes a check-in on a *savings* habit and records an amount with it, from a
    // text field on the notification itself (Android RemoteInput / iOS
    // UNTextInputNotificationAction).
    //
    // Separate from `habitCheckin` rather than a flag on it because the two need
    // different notification actions built at render time — one is a button, the other
    // is a button that opens an input — and the decision has to be made from the data
    // map before the notification is displayed. Like `habitCheckin` it names a mutation,
    // so the payload carrying it must also carry an unambiguous `habitGoalId`; a
    // rolled-up nudge covering several habits has nothing to record an amount against.
    //
    // Whatever the user types arrives unsanitized — currency symbols, a comma decimal,
    // stray spaces — and must go through `parseSavingsAmount` rather than `Number()`.
    // The users-service check-in endpoint applies it server-side regardless.
    habitCheckinSavings = 'habit-checkin-savings',
    // Leaderboards
    leaderboardView = 'view-leaderboard',
}

export type IntentActionKey = 'ACHIEVEMENT_COMPLETED'
| 'CREATE_YOUR_PROFILE_REMINDER'
| 'CREATE_A_MOMENT_REMINDER'
| 'COMPLETE_DRAFT_REMINDER'
| 'LATEST_POST_LIKES_STATS'
| 'LATEST_POST_VIEWCOUNT_STATS'
| 'NEW_AREAS_ACTIVATED'
| 'NUDGE_SPACE_ENGAGEMENT'
| 'POST_VISIT_REVIEW_REMINDER'
| 'NEW_CONNECTION'
| 'NEW_CONNECTION_REQUEST'
| 'NEW_DIRECT_MESSAGE'
| 'NEW_GROUP_MESSAGE'
| 'NEW_GROUP_INVITE'
| 'NEW_GROUP_MEMBERS'
| 'NEW_LIKE_RECEIVED'
| 'NEW_THOUGHT_REPLY_RECEIVED'
| 'NEW_THOUGHT_REPOST_RECEIVED'
| 'DROP_RECEIVED'
| 'DROP_OPENED'
| 'NEW_SUPER_LIKE_RECEIVED'
| 'UNREAD_NOTIFICATIONS_REMINDER'
| 'UNCLAIMED_ACHIEVEMENTS_REMINDER'
| 'INVITE_FRIENDS_REMINDER'
| 'REPORT_CONFIRMED'
| 'LEADERBOARD_RANK_MILESTONE'
// HABITS
| 'PACT_INVITATION'
| 'PACT_NUDGE'
| 'PACT_ACCEPTED'
| 'PACT_DECLINED'
| 'PACT_COMPLETED'
| 'PACT_EXPIRING'
| 'PACT_ENDED'
| 'PARTNER_CHECKED_IN'
| 'PARTNER_MISSED_DAY'
| 'PARTNER_CELEBRATED'
| 'PACT_MESSAGE'
| 'STREAK_MILESTONE'
| 'STREAK_AT_RISK'
| 'STREAK_BROKEN'
| 'NEW_PERSONAL_RECORD'
| 'DAILY_HABIT_REMINDER'
| 'MORNING_MOTIVATION'
| 'EVENING_CHECK_IN'
| 'WEEKLY_RECAP';

enum TeemAndroidIntentActions {
    ACHIEVEMENT_COMPLETED = 'com.therr.mobile.ACHIEVEMENT_COMPLETED',
    CREATE_YOUR_PROFILE_REMINDER = 'com.therr.mobile.CREATE_YOUR_PROFILE_REMINDER',
    CREATE_A_MOMENT_REMINDER = 'com.therr.mobile.CREATE_A_MOMENT_REMINDER',
    COMPLETE_DRAFT_REMINDER = 'com.therr.mobile.COMPLETE_DRAFT_REMINDER',
    LATEST_POST_LIKES_STATS = 'com.therr.mobile.LATEST_POST_LIKES_STATS',
    LATEST_POST_VIEWCOUNT_STATS = 'com.therr.mobile.LATEST_POST_VIEWCOUNT_STATS',
    NEW_AREAS_ACTIVATED = 'com.therr.mobile.NEW_AREAS_ACTIVATED',
    NUDGE_SPACE_ENGAGEMENT = 'com.therr.mobile.NUDGE_SPACE_ENGAGEMENT',
    POST_VISIT_REVIEW_REMINDER = 'com.therr.mobile.POST_VISIT_REVIEW_REMINDER',
    NEW_CONNECTION = 'com.therr.mobile.NEW_CONNECTION',
    NEW_CONNECTION_REQUEST = 'com.therr.mobile.NEW_CONNECTION_REQUEST',
    NEW_DIRECT_MESSAGE = 'com.therr.mobile.NEW_DIRECT_MESSAGE',
    NEW_GROUP_MESSAGE = 'com.therr.mobile.NEW_GROUP_MESSAGE',
    NEW_GROUP_INVITE = 'com.therr.mobile.NEW_GROUP_INVITE',
    NEW_GROUP_MEMBERS = 'com.therr.mobile.NEW_GROUP_MEMBERS',
    NEW_LIKE_RECEIVED = 'com.therr.mobile.NEW_LIKE_RECEIVED',
    NEW_THOUGHT_REPLY_RECEIVED = 'com.therr.mobile.NEW_THOUGHT_REPLY_RECEIVED',
    NEW_THOUGHT_REPOST_RECEIVED = 'com.therr.mobile.NEW_THOUGHT_REPOST_RECEIVED',
    DROP_RECEIVED = 'com.therr.mobile.DROP_RECEIVED',
    DROP_OPENED = 'com.therr.mobile.DROP_OPENED',
    NEW_SUPER_LIKE_RECEIVED = 'com.therr.mobile.NEW_SUPER_LIKE_RECEIVED',
    UNREAD_NOTIFICATIONS_REMINDER = 'com.therr.mobile.UNREAD_NOTIFICATIONS_REMINDER',
    UNCLAIMED_ACHIEVEMENTS_REMINDER = 'com.therr.mobile.UNCLAIMED_ACHIEVEMENTS_REMINDER',
    INVITE_FRIENDS_REMINDER = 'com.therr.mobile.INVITE_FRIENDS_REMINDER',
    REPORT_CONFIRMED = 'com.therr.mobile.REPORT_CONFIRMED',
    LEADERBOARD_RANK_MILESTONE = 'com.therr.mobile.LEADERBOARD_RANK_MILESTONE',
}

enum TherrAndroidIntentActions {
    ACHIEVEMENT_COMPLETED = 'app.therrmobile.ACHIEVEMENT_COMPLETED',
    CREATE_YOUR_PROFILE_REMINDER = 'app.therrmobile.CREATE_YOUR_PROFILE_REMINDER',
    CREATE_A_MOMENT_REMINDER = 'app.therrmobile.CREATE_A_MOMENT_REMINDER',
    COMPLETE_DRAFT_REMINDER = 'app.therrmobile.COMPLETE_DRAFT_REMINDER',
    LATEST_POST_LIKES_STATS = 'app.therrmobile.LATEST_POST_LIKES_STATS',
    LATEST_POST_VIEWCOUNT_STATS = 'app.therrmobile.LATEST_POST_VIEWCOUNT_STATS',
    NEW_AREAS_ACTIVATED = 'app.therrmobile.NEW_AREAS_ACTIVATED',
    NUDGE_SPACE_ENGAGEMENT = 'app.therrmobile.NUDGE_SPACE_ENGAGEMENT',
    POST_VISIT_REVIEW_REMINDER = 'app.therrmobile.POST_VISIT_REVIEW_REMINDER',
    NEW_CONNECTION = 'app.therrmobile.NEW_CONNECTION',
    NEW_CONNECTION_REQUEST = 'app.therrmobile.NEW_CONNECTION_REQUEST',
    NEW_DIRECT_MESSAGE = 'app.therrmobile.NEW_DIRECT_MESSAGE',
    NEW_GROUP_MESSAGE = 'app.therrmobile.NEW_GROUP_MESSAGE',
    NEW_GROUP_INVITE = 'app.therrmobile.NEW_GROUP_INVITE',
    NEW_GROUP_MEMBERS = 'app.therrmobile.NEW_GROUP_MEMBERS',
    NEW_LIKE_RECEIVED = 'app.therrmobile.NEW_LIKE_RECEIVED',
    NEW_THOUGHT_REPLY_RECEIVED = 'app.therrmobile.NEW_THOUGHT_REPLY_RECEIVED',
    NEW_THOUGHT_REPOST_RECEIVED = 'app.therrmobile.NEW_THOUGHT_REPOST_RECEIVED',
    DROP_RECEIVED = 'app.therrmobile.DROP_RECEIVED',
    DROP_OPENED = 'app.therrmobile.DROP_OPENED',
    NEW_SUPER_LIKE_RECEIVED = 'app.therrmobile.NEW_SUPER_LIKE_RECEIVED',
    UNREAD_NOTIFICATIONS_REMINDER = 'app.therrmobile.UNREAD_NOTIFICATIONS_REMINDER',
    UNCLAIMED_ACHIEVEMENTS_REMINDER = 'app.therrmobile.UNCLAIMED_ACHIEVEMENTS_REMINDER',
    INVITE_FRIENDS_REMINDER = 'app.therrmobile.INVITE_FRIENDS_REMINDER',
    REPORT_CONFIRMED = 'app.therrmobile.REPORT_CONFIRMED',
    LEADERBOARD_RANK_MILESTONE = 'app.therrmobile.LEADERBOARD_RANK_MILESTONE',
}

enum HabitsAndroidIntentActions {
    ACHIEVEMENT_COMPLETED = 'com.therr.mobile.habits.ACHIEVEMENT_COMPLETED',
    CREATE_YOUR_PROFILE_REMINDER = 'com.therr.mobile.habits.CREATE_YOUR_PROFILE_REMINDER',
    CREATE_A_MOMENT_REMINDER = 'com.therr.mobile.habits.CREATE_A_MOMENT_REMINDER',
    COMPLETE_DRAFT_REMINDER = 'com.therr.mobile.habits.COMPLETE_DRAFT_REMINDER',
    LATEST_POST_LIKES_STATS = 'com.therr.mobile.habits.LATEST_POST_LIKES_STATS',
    LATEST_POST_VIEWCOUNT_STATS = 'com.therr.mobile.habits.LATEST_POST_VIEWCOUNT_STATS',
    NEW_AREAS_ACTIVATED = 'com.therr.mobile.habits.NEW_AREAS_ACTIVATED',
    NUDGE_SPACE_ENGAGEMENT = 'com.therr.mobile.habits.NUDGE_SPACE_ENGAGEMENT',
    POST_VISIT_REVIEW_REMINDER = 'com.therr.mobile.habits.POST_VISIT_REVIEW_REMINDER',
    NEW_CONNECTION = 'com.therr.mobile.habits.NEW_CONNECTION',
    NEW_CONNECTION_REQUEST = 'com.therr.mobile.habits.NEW_CONNECTION_REQUEST',
    NEW_DIRECT_MESSAGE = 'com.therr.mobile.habits.NEW_DIRECT_MESSAGE',
    NEW_GROUP_MESSAGE = 'com.therr.mobile.habits.NEW_GROUP_MESSAGE',
    NEW_GROUP_INVITE = 'com.therr.mobile.habits.NEW_GROUP_INVITE',
    NEW_GROUP_MEMBERS = 'com.therr.mobile.habits.NEW_GROUP_MEMBERS',
    NEW_LIKE_RECEIVED = 'com.therr.mobile.habits.NEW_LIKE_RECEIVED',
    NEW_THOUGHT_REPLY_RECEIVED = 'com.therr.mobile.habits.NEW_THOUGHT_REPLY_RECEIVED',
    NEW_THOUGHT_REPOST_RECEIVED = 'com.therr.mobile.habits.NEW_THOUGHT_REPOST_RECEIVED',
    DROP_RECEIVED = 'com.therr.mobile.habits.DROP_RECEIVED',
    DROP_OPENED = 'com.therr.mobile.habits.DROP_OPENED',
    NEW_SUPER_LIKE_RECEIVED = 'com.therr.mobile.habits.NEW_SUPER_LIKE_RECEIVED',
    UNREAD_NOTIFICATIONS_REMINDER = 'com.therr.mobile.habits.UNREAD_NOTIFICATIONS_REMINDER',
    UNCLAIMED_ACHIEVEMENTS_REMINDER = 'com.therr.mobile.habits.UNCLAIMED_ACHIEVEMENTS_REMINDER',
    INVITE_FRIENDS_REMINDER = 'com.therr.mobile.habits.INVITE_FRIENDS_REMINDER',
    REPORT_CONFIRMED = 'com.therr.mobile.habits.REPORT_CONFIRMED',
    LEADERBOARD_RANK_MILESTONE = 'com.therr.mobile.habits.LEADERBOARD_RANK_MILESTONE',
    // HABITS-specific
    PACT_INVITATION = 'com.therr.mobile.habits.PACT_INVITATION',
    PACT_NUDGE = 'com.therr.mobile.habits.PACT_NUDGE',
    PACT_ACCEPTED = 'com.therr.mobile.habits.PACT_ACCEPTED',
    PACT_DECLINED = 'com.therr.mobile.habits.PACT_DECLINED',
    PACT_COMPLETED = 'com.therr.mobile.habits.PACT_COMPLETED',
    PACT_EXPIRING = 'com.therr.mobile.habits.PACT_EXPIRING',
    PACT_ENDED = 'com.therr.mobile.habits.PACT_ENDED',
    PARTNER_CHECKED_IN = 'com.therr.mobile.habits.PARTNER_CHECKED_IN',
    PARTNER_MISSED_DAY = 'com.therr.mobile.habits.PARTNER_MISSED_DAY',
    PARTNER_CELEBRATED = 'com.therr.mobile.habits.PARTNER_CELEBRATED',
    // Declared in niche/HABITS-general's AndroidManifest.xml in the same change that adds the
    // PactChat screen. Data-only, so an older build still renders it (Notifee) and routes the
    // `pactView` press through its type fallback.
    PACT_MESSAGE = 'com.therr.mobile.habits.PACT_MESSAGE',
    STREAK_MILESTONE = 'com.therr.mobile.habits.STREAK_MILESTONE',
    STREAK_AT_RISK = 'com.therr.mobile.habits.STREAK_AT_RISK',
    STREAK_BROKEN = 'com.therr.mobile.habits.STREAK_BROKEN',
    NEW_PERSONAL_RECORD = 'com.therr.mobile.habits.NEW_PERSONAL_RECORD',
    DAILY_HABIT_REMINDER = 'com.therr.mobile.habits.DAILY_HABIT_REMINDER',
    MORNING_MOTIVATION = 'com.therr.mobile.habits.MORNING_MOTIVATION',
    EVENING_CHECK_IN = 'com.therr.mobile.habits.EVENING_CHECK_IN',
    // Declared in niche/HABITS-general's AndroidManifest.xml in the same change
    // that adds the WeeklyRecap screen. Until that build reaches Play, an
    // installed app receives the push (it is data-only, so Notifee renders it)
    // but cannot resolve this action string — the tap falls through to the
    // type-based route table in Layout.tsx, which also only exists in that
    // build. Ship the mobile half first; see docs/FEATURES.md.
    WEEKLY_RECAP = 'com.therr.mobile.habits.WEEKLY_RECAP',
}

export interface INotificationData {
    associationId?: string;
    areasActivated?: { spaceId?: string }[];
    area?: {
        id: string;
        fromUserId?: string;
    },
    fromUser?: {
        id: string;
        userName: string;
        name?: string;
    };
    fromUserDetails?: any;
    groupDetails?: any;
    groupId?: string;
    groupName?: string;
    notificationData?: { [key: string]: any }; // Data for the app notification / redux state
    postType?: IPostType,
    thought?: {
        id: string;
        fromUserId?: string;
    };
    // Drops (docs/DROPS.md). `placeName` is the sender's label for where it was left; it is
    // copy for the push body as well as routing, and may be absent.
    drop?: {
        id: string;
        fromUserId?: string;
        placeName?: string;
    };
}

export const AndroidIntentActions = {
    Teem: TeemAndroidIntentActions,
    Therr: TherrAndroidIntentActions,
    Habits: HabitsAndroidIntentActions,
};
