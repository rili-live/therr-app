import Categories from './Categories';
import Cities from './Cities';
import Content from './Content';
import ErrorCodes from './ErrorCodes';
import FilePaths from './FilePaths';
import Location from './Location';
import Reactions from './Reactions';
import {
    DIRECT_MESSAGE_REACTIONS,
    IDirectMessageReaction,
    IReactionSummary,
    applyMyReaction,
    getMyReaction,
    getNextReaction,
    isDirectMessageReaction,
    isReactableMessage,
    summarizeReactions,
} from './directMessages';
import LogLevelMap, { ILogLevel } from './LogLevelMap';
import {
    CurrentSocialValuations,
    CurrentMomentValuations,
    CurrentCheckInValuations,
    ReferralRewards,
} from './Currencies';
import {
    COIN_PACKAGES,
    COIN_PACKAGE_IDS,
    CoinPackageId,
    ICoinPackage,
    getCoinPackageById,
} from './CoinPackages';
import OAuthIntegrationProviders from './OAuthIntegrationProviders';
import {
    DefaultUserResources,
    ResourceExchangeRates,
} from './Resources';
import {
    JWT_ISSUER,
    JWT_AUDIENCE,
    hasValidStandardClaims,
} from './jwt';
import {
    GROUP_ACCESS_ENDED_CHANNEL,
    IGroupAccessEndedEvent,
    IUserDeletedEvent,
    USER_DELETED_CHANNEL,
} from './groupMembershipEvents';

// Enums
import AccessLevels from './enums/AccessLevels';
import {
    BrandVariations,
} from './enums/Branding';
import {
    BRAND_THOUGHTS_VISIBILITY,
    getReadableBrands,
} from './brandThoughtsVisibility';
import {
    BRAND_NAMES,
    DEFAULT_BRAND_NAME,
    getBrandName,
} from './brandNames';
import {
    IBrandAppStore,
    APP_STORES_BY_BRAND,
    getBrandAppStore,
    getPlayStoreUrl,
    getAppStoreUrl,
} from './brandAppStores';
import {
    PhoneAccountType,
    PHONE_ACCOUNT_TYPES,
    MAX_ACCOUNTS_PER_PHONE_BY_BRAND,
    DEFAULT_MAX_ACCOUNTS_PER_PHONE,
    getMaxAccountsPerPhone,
    getPhoneAccountType,
    getAvailablePhoneAccountTypes,
} from './phoneAccounts';
import {
    FeatureFlags,
    HABITS_FREE_HABIT_LIMIT,
    DEFAULT_HABITS_FREE_HABIT_LIMIT,
    HABITS_FREE_HABIT_STARTS_PER_WINDOW,
    DEFAULT_HABITS_FREE_HABIT_STARTS_PER_WINDOW,
    HABITS_FREE_HABIT_START_WINDOW_DAYS,
    DEFAULT_HABITS_FREE_HABIT_START_WINDOW_DAYS,
    HABITS_SOLO_UNLOCK_INVITE_COUNT,
    DEFAULT_HABITS_SOLO_UNLOCK_INVITE_COUNT,
    HABITS_LIFETIME_FOUNDER_LIMIT,
    DEFAULT_HABITS_LIFETIME_FOUNDER_LIMIT,
    HABITS_REFERRAL_REWARD_FRIEND_COUNT,
    DEFAULT_HABITS_REFERRAL_REWARD_FRIEND_COUNT,
    HABITS_REFERRAL_REWARD_ACTIVE_DAYS,
    DEFAULT_HABITS_REFERRAL_REWARD_ACTIVE_DAYS,
} from './enums/FeatureFlags';
import {
    HABITS_PREMIUM_ACCESS_LEVELS,
    hasHabitsPremiumEntitlement,
} from './habitsEntitlements';
import {
    HABITS_PLUS_BASE_PLANS,
    HABITS_PLUS_TRIAL_OFFER_TAG,
    HABITS_FOUNDER_PASS_END_DATE,
    HABITS_FOUNDER_PASS_ENDS_AT,
    isFounderPassOnSale,
} from './habitsPlus';
import {
    HabitGoalTypes,
    HabitGoalType,
} from './enums/HabitGoalTypes';
import {
    SavingsTargetScopes,
    SavingsTargetScope,
    DEFAULT_SAVINGS_TARGET_SCOPE,
    DEFAULT_SAVINGS_CURRENCY_CODE,
    MAX_SAVINGS_AMOUNT,
    SavingsAmountError,
    IParsedSavingsAmount,
    parseSavingsAmount,
    sumSavingsAmounts,
    hasReachedSavingsTarget,
} from './savingsGoals';
import {
    HabitAmountUnits,
    HabitAmountUnit,
    HABIT_AMOUNT_UNITS,
    isHabitAmountUnit,
    isMeasuredHabitGoal,
    tracksHabitAmount,
} from './habitAmounts';
import {
    PledgeCharityKeys,
    PledgeCharityKey,
    IPledgeCharity,
    PLEDGE_CHARITIES,
    isPledgeCharityKey,
    getPledgeCharity,
    MIN_PLEDGE_AMOUNT,
    MAX_PLEDGE_AMOUNT,
    IHabitPledge,
    IPledgeMiss,
    PledgeInputError,
    getPledgeInputError,
} from './habitPledges';
import CampaignTypes from './enums/CampaignTypes';
import CampaignAdGoals from './enums/CampaignAdGoals';
import CampaignAssetTypes from './enums/CampaignAssetTypes';
import CampaignStatuses from './enums/CampaignStatuses';
import CurrencyTransactionMessages from './enums/CurrencyTransactionMessages';
import GroupMemberRoles from './enums/GroupMemberRoles';
import GroupRequestStatuses from './enums/GroupRequestStatuses';
import IncentiveRequirementKeys from './enums/IncentiveRequirementKeys';
import IncentiveRewardKeys from './enums/IncentiveRewardKeys';
import MetricNames from './enums/MetricNames';
import MetricValueTypes from './enums/MetricValueTypes';
import * as Notifications from './enums/Notifications';
import * as PushNotifications from './enums/PushNotifications';
import { PasswordRegex, PasswordSymbolRegex } from './PasswordRules';
import SocketClientActionTypes from './enums/SocketClientActionTypes';
import SocketServerActionTypes from './enums/SocketServerActionTypes';
import SpaceBusinessStatuses from './enums/SpaceBusinessStatuses';
import UserConnectionTypes from './enums/UserConnectionTypes';

// If you change these string values, be sure to update the relative enums
// Enumers cannot be build from string concatenation so much be input manually
export const SERVER_PREFIX = 'SERVER';
export const WEB_CLIENT_PREFIX = 'CLIENT';
export const SOCKET_MIDDLEWARE_ACTION = 'action';

// The `main.thoughts.category` stamped on a post minted from a Friends with Habits
// check-in share (see users-service handlers/habitCheckins shareCheckin). It is the
// one signal that separates a shared check-in from a composed goal update at read
// time: both are HABITS-brand thoughts, but only a composed goal should carry the
// "Goals update:" cross-brand label in the Therr feed — a check-in post reads as a
// bare photo post with no pre-text. Kept out of `Categories.ThoughtCategories` on
// purpose so it never appears as a pickable category or drives interest mapping.
export const HABIT_CHECKIN_THOUGHT_CATEGORY = 'habit-checkin';

export {
    AccessLevels,
    DIRECT_MESSAGE_REACTIONS,
    IDirectMessageReaction,
    IReactionSummary,
    applyMyReaction,
    getMyReaction,
    getNextReaction,
    isDirectMessageReaction,
    isReactableMessage,
    summarizeReactions,
    BrandVariations,
    BRAND_THOUGHTS_VISIBILITY,
    BRAND_NAMES,
    DEFAULT_BRAND_NAME,
    getBrandName,
    IBrandAppStore,
    APP_STORES_BY_BRAND,
    getBrandAppStore,
    getPlayStoreUrl,
    getAppStoreUrl,
    getReadableBrands,
    FeatureFlags,
    HABITS_FREE_HABIT_LIMIT,
    DEFAULT_HABITS_FREE_HABIT_LIMIT,
    HABITS_FREE_HABIT_STARTS_PER_WINDOW,
    DEFAULT_HABITS_FREE_HABIT_STARTS_PER_WINDOW,
    HABITS_FREE_HABIT_START_WINDOW_DAYS,
    DEFAULT_HABITS_FREE_HABIT_START_WINDOW_DAYS,
    HABITS_SOLO_UNLOCK_INVITE_COUNT,
    DEFAULT_HABITS_SOLO_UNLOCK_INVITE_COUNT,
    HABITS_LIFETIME_FOUNDER_LIMIT,
    DEFAULT_HABITS_LIFETIME_FOUNDER_LIMIT,
    HABITS_REFERRAL_REWARD_FRIEND_COUNT,
    DEFAULT_HABITS_REFERRAL_REWARD_FRIEND_COUNT,
    HABITS_REFERRAL_REWARD_ACTIVE_DAYS,
    DEFAULT_HABITS_REFERRAL_REWARD_ACTIVE_DAYS,
    HABITS_PREMIUM_ACCESS_LEVELS,
    hasHabitsPremiumEntitlement,
    HABITS_PLUS_BASE_PLANS,
    HABITS_PLUS_TRIAL_OFFER_TAG,
    HABITS_FOUNDER_PASS_END_DATE,
    HABITS_FOUNDER_PASS_ENDS_AT,
    isFounderPassOnSale,
    HabitGoalTypes,
    HabitGoalType,
    SavingsTargetScopes,
    SavingsTargetScope,
    DEFAULT_SAVINGS_TARGET_SCOPE,
    DEFAULT_SAVINGS_CURRENCY_CODE,
    MAX_SAVINGS_AMOUNT,
    SavingsAmountError,
    IParsedSavingsAmount,
    parseSavingsAmount,
    sumSavingsAmounts,
    hasReachedSavingsTarget,
    HabitAmountUnits,
    HabitAmountUnit,
    HABIT_AMOUNT_UNITS,
    isHabitAmountUnit,
    isMeasuredHabitGoal,
    tracksHabitAmount,
    PledgeCharityKeys,
    PledgeCharityKey,
    IPledgeCharity,
    PLEDGE_CHARITIES,
    isPledgeCharityKey,
    getPledgeCharity,
    MIN_PLEDGE_AMOUNT,
    MAX_PLEDGE_AMOUNT,
    IHabitPledge,
    IPledgeMiss,
    PledgeInputError,
    getPledgeInputError,
    CampaignTypes,
    CampaignAdGoals,
    CampaignAssetTypes,
    CampaignStatuses,
    CurrencyTransactionMessages,
    GroupMemberRoles,
    GroupRequestStatuses,
    Categories,
    Cities,
    Content,
    ErrorCodes,
    FilePaths,
    IncentiveRequirementKeys,
    IncentiveRewardKeys,
    MetricNames,
    MetricValueTypes,
    Location,
    Reactions,
    ILogLevel,
    LogLevelMap,
    Notifications,
    OAuthIntegrationProviders,
    PushNotifications,
    PasswordRegex,
    PasswordSymbolRegex,
    PhoneAccountType,
    PHONE_ACCOUNT_TYPES,
    MAX_ACCOUNTS_PER_PHONE_BY_BRAND,
    DEFAULT_MAX_ACCOUNTS_PER_PHONE,
    getMaxAccountsPerPhone,
    getPhoneAccountType,
    getAvailablePhoneAccountTypes,
    CurrentSocialValuations,
    CurrentMomentValuations,
    CurrentCheckInValuations,
    ReferralRewards,
    COIN_PACKAGES,
    COIN_PACKAGE_IDS,
    CoinPackageId,
    ICoinPackage,
    getCoinPackageById,
    DefaultUserResources,
    ResourceExchangeRates,
    SocketClientActionTypes,
    SocketServerActionTypes,
    SpaceBusinessStatuses,
    UserConnectionTypes,
    JWT_ISSUER,
    JWT_AUDIENCE,
    hasValidStandardClaims,
    GROUP_ACCESS_ENDED_CHANNEL,
    IGroupAccessEndedEvent,
    IUserDeletedEvent,
    USER_DELETED_CHANNEL,
};
