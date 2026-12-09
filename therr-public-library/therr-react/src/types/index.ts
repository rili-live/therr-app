import {
    // Campaigns
    ICampaignsState,
    CampaignActionTypes,

    // Content
    IContentState,
    ContentActionTypes,

    // Maps
    IMapState,
    MapActionTypes,

    // Forums
    IForum,
    IForumsArray,
    IForumsState,
    ForumActionTypes,

    // Habits
    IHabitGoal,
    IPact,
    IOpenPact,
    IPactJoinRequest,
    IPactBuddyRequest,
    IPactChatItem,
    IPactChatUser,
    IPactChatPage,
    IPactMember,
    IPactNudgeResult,
    IAmountProgress,
    IAmountMemberProgress,
    ISavingsProgress,
    ISavingsMemberProgress,
    IHabitCheckin,
    IHabitCheckinProof,
    IStreak,
    IStreakHistory,
    IHabitsState,
    HabitsActionTypes,
    IUserHabit,
    IUserHabitPause,
    IPauseUserHabitResponse,
    IResumeUserHabitResponse,
    IUserHabitEligibility,
    IUserHabitSoloGrace,
    USER_HABIT_NOTIFICATION_CATEGORIES,
    UserHabitNotificationCategory,
    getUserHabitNotificationPreferences,
    IJournalEntry,
    IJournalFeedItem,
    IHabitsLifetimePurchase,
    IHabitsLifetimeOffer,
    IHabitsPremiumSubscription,
    IHabitsPremiumOffer,
    IDailyStreak,
    IDailyStreakWeekDay,
    IDailyStreakPendingCelebration,
    IDailyBonus,
    DailyBonusTier,
    DailyBonusRarity,
    IDailyStreakPendingPlacement,

    // Messages
    MessageActionTypes,
    IForumMsg,
    IForumMsgList,
    IForumMsgs,
    IDirectMsg,
    IDirectMsgReaction,
    IMessagesState,

    // Notifications
    INotification,
    INotificationsState,
    NotificationActionTypes,

    // Reactions
    IReactionsState,
    ReactionActionTypes,

    // Users
    IUser,
    ISocketDetails,
    IUserState,
    IMobileThemeName,
    IContentAlgorithmName,

    // User Connections
    IUserConnection,
    IUserConnectionsState,
    UserConnectionActionTypes,

    // Network
    INetworkState,
    NetworkActionTypes,

    // User Interface
    IUserInterfaceState,
    UserInterfaceActionTypes,
} from './redux';

enum AccessCheckType {
    ALL = 'all', // User has all of the access levels from the check
    ANY = 'any', // User has at least one of the access levels from the check
    NONE = 'none', // User does not have any of the access levels from the check
}

interface IAccess {
    type: AccessCheckType;
    levels: Array<string>;
    isPublic?: boolean;
}

interface ISearchQuery {
    filterBy?: string;
    filterOperator?: string;
    query?: string;
    itemsPerPage?: number;
    pageNumber?: number;
    returning?: string;
    shouldCheckReverse?: string;
    withMedia?: boolean;
    withUser?: boolean;
    longitude?: number;
    latitude?: number;
}

export {
    // Auth
    AccessCheckType,
    IAccess,
    ISearchQuery,

    // Campaigns
    ICampaignsState,
    CampaignActionTypes,

    // Content
    IContentState,
    ContentActionTypes,

    // Forums
    IForum,
    IForumsArray,
    IForumsState,
    ForumActionTypes,

    // Habits
    IHabitGoal,
    IPact,
    IOpenPact,
    IPactJoinRequest,
    IPactBuddyRequest,
    IPactChatItem,
    IPactChatUser,
    IPactChatPage,
    IPactMember,
    IPactNudgeResult,
    IAmountProgress,
    IAmountMemberProgress,
    ISavingsProgress,
    ISavingsMemberProgress,
    IHabitCheckin,
    IHabitCheckinProof,
    IStreak,
    IStreakHistory,
    IHabitsState,
    HabitsActionTypes,
    IUserHabit,
    IUserHabitPause,
    IPauseUserHabitResponse,
    IResumeUserHabitResponse,
    IUserHabitEligibility,
    IUserHabitSoloGrace,
    USER_HABIT_NOTIFICATION_CATEGORIES,
    UserHabitNotificationCategory,
    getUserHabitNotificationPreferences,
    IJournalEntry,
    IJournalFeedItem,
    IHabitsLifetimePurchase,
    IHabitsLifetimeOffer,
    IHabitsPremiumSubscription,
    IHabitsPremiumOffer,
    IDailyStreak,
    IDailyStreakWeekDay,
    IDailyStreakPendingCelebration,
    IDailyBonus,
    DailyBonusTier,
    DailyBonusRarity,
    IDailyStreakPendingPlacement,

    // Maps
    IMapState,
    MapActionTypes,

    // Messages
    IMessagesState,
    MessageActionTypes,
    IForumMsg,
    IForumMsgList,
    IForumMsgs,
    IDirectMsg,
    IDirectMsgReaction,

    // Notifications
    INotification,
    INotificationsState,
    NotificationActionTypes,

    // Reactions
    IReactionsState,
    ReactionActionTypes,

    // User
    IUser,
    ISocketDetails,
    IUserState,
    IMobileThemeName,
    IContentAlgorithmName,

    // User Connections
    IUserConnection,
    IUserConnectionsState,
    UserConnectionActionTypes,

    // Network
    INetworkState,
    NetworkActionTypes,

    // User Interface
    IUserInterfaceState,
    UserInterfaceActionTypes,
};
