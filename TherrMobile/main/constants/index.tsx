import { AndroidChannel, AndroidImportance } from '@notifee/react-native';
import { BrandVariations } from 'therr-js-utilities/constants';
import { CURRENT_BRAND_VARIATION } from '../config/brandConfig';

import { METERS_PER_MILE } from './units';

// CAROUSEL Constants
const CAROUSEL_TABS = {
    DISCOVERIES: 'discoveries',
    EVENTS: 'events',
    THOUGHTS: 'thoughts',
    NEWS: 'news',
};
const GROUP_CAROUSEL_TABS = {
    CHAT: 'chat',
    EVENTS: 'events',
    MEMBERS: 'members',
};
const GROUPS_CAROUSEL_TABS = {
    DISCOVER: 'discover',
    GROUPS: 'groups',
};
const PEOPLE_CAROUSEL_TABS = {
    PEOPLE: 'people',
    MESSAGES: 'messages',
    CONNECTIONS: 'connections',
};
const PROFILE_CAROUSEL_TABS = {
    THOUGHTS: 'people',
    MEDIA: 'groups',
    MOMENTS: 'moments',
    // HABITS profile tabs (Friends with Habits niche app)
    GOALS: 'goals',
    PACTS: 'pacts',
    ACHIEVEMENTS: 'achievements',
};

const HAPTIC_FEEDBACK_TYPE = 'soft';

// Area Constants
const DEFAULT_RADIUS = 10;
const DEFAULT_RADIUS_MEDIUM = 10;
const MIN_RADIUS_PRIVATE = 3;
const MAX_RADIUS_PRIVATE = 50;
const MIN_RADIUS_PUBLIC = 3;
const MAX_RADIUS_PUBLIC = 50;
const MIN_TIME_BTW_CHECK_INS_MS = 1000 * 60 * 30; // 30 MINUTES
const MIN_TIME_BTW_MOMENTS_MS = 1000 * 60 * 30; // 30 MINUTES

// MAP Constants
const ANIMATE_TO_REGION_DURATION = 750;
const ANIMATE_TO_REGION_DURATION_SLOW = 1500;
const ANIMATE_TO_REGION_DURATION_FAST = 500;
const ANIMATE_TO_REGION_DURATION_VERY_FAST = 350;
const ANIMATE_TO_REGION_DURATION_RAPID = 200;
const DEFAULT_LONGITUDE = -99.458829; // U.S. TEXAS
const DEFAULT_LATITUDE = 39.7629981; // U.S. TEXAS
const INITIAL_LATITUDE_DELTA = 42;
const INITIAL_LONGITUDE_DELTA = 42;
const PRIMARY_LATITUDE_DELTA = 0.017;
const PRIMARY_LONGITUDE_DELTA = 0.006;
const SECONDARY_LATITUDE_DELTA = 0.01;
const SECONDARY_LONGITUDE_DELTA = 0.01;
const MAX_ANIMATION_LATITUDE_DELTA = 0.6;
const MAX_ANIMATION_LONGITUDE_DELTA = 0.4;
const MAX_LOAD_TIMEOUT = 5000;
const MIN_LOAD_TIMEOUT = 350;
const DEFAULT_MOMENT_PROXIMITY = 25;
const MIN_ZOOM_LEVEL = 1; // Setting this too high may break animation to regions that excede the minimum zoom
const MOMENTS_REFRESH_THROTTLE_MS = 30 * 1000;
const MAP_SEARCH_MIN_DISTANCE_METERS = 150; // Skip refetch when user has moved less than this since the last search
const LOCATION_PROCESSING_THROTTLE_MS = 5 * 1000;
const MAX_DISTANCE_TO_NEARBY_SPACE = 120; // Distance in meters (roughly 400 feet)
const EST_US_RADIUS_METERS = 6250000;

// RegEx
// Video ids are always 11 characters. Matching fewer handed the player a half-typed id, which it rejects for good.
const youtubeLinkRegex = /(?:http(?:s?):\/\/)?(?:www\.)?youtu(?:be\.com\/watch\?v=|\.be\/)([\w-]{11})(&(amp;)?[\w?‌​=]*)?/mi;

// User Constants
const DEFAULT_FIRSTNAME = 'Anonymous';
const DEFAULT_LASTNAME = 'User';

enum AndroidChannelIds {
    default = 'default',
    contentDiscovery = 'contentDiscovery',
    rewardUpdates = 'rewardUpdates',
    reminders = 'reminders'
}

const isHabits = CURRENT_BRAND_VARIATION === BrandVariations.HABITS;

const AndroidChannels = {
    default: {
        id: 'default',
        name: isHabits ? 'General' : 'Other',
        importance: AndroidImportance.DEFAULT,
    },
    contentDiscovery: {
        id: 'contentDiscovery',
        name: isHabits ? 'Friend Activity' : 'Content Discovery',
        importance: AndroidImportance.DEFAULT,
    },
    rewardUpdates: {
        id: 'rewardUpdates',
        name: isHabits ? 'Streak Updates' : 'Reward Updates',
        importance: AndroidImportance.HIGH,
    },
    reminders: {
        id: 'reminders',
        name: isHabits ? 'Habit Reminders' : 'Reminders',
        importance: AndroidImportance.HIGH,
    },
};

const getAndroidChannel = (channelId: AndroidChannelIds, vibration = true): AndroidChannel => ({
    ...AndroidChannels[channelId],
    vibration,
});

// Every channel the app declares. Used by createAndroidNotificationChannels to
// register all four up front instead of lazily on first render — see the comment
// there for why a channel that doesn't exist yet costs us the notification's
// importance and its user-facing name.
const getAllAndroidChannels = (): AndroidChannel[] => Object
    .values(AndroidChannelIds)
    .map((channelId) => getAndroidChannel(channelId));

// Intent-action click ids are prefixed per brand — e.g.
//   app.therrmobile.NEW_CONNECTION (Therr)
//   com.therr.mobile.NEW_CONNECTION (Teem)
//   com.therr.mobile.habits.NEW_CONNECTION (Habits)
// — so we classify by the key suffix (the last dot-segment) to keep this
// function brand-agnostic. Any new intent-action key that isn't listed here
// falls through to the default channel.
const REMINDER_ACTION_KEYS = new Set<string>([
    'LATEST_POST_VIEWCOUNT_STATS',
    'NEW_CONNECTION',
    'NEW_CONNECTION_REQUEST',
    'NEW_DIRECT_MESSAGE',
    'NEW_GROUP_MESSAGE',
    'NEW_LIKE_RECEIVED',
    'NEW_SUPER_LIKE_RECEIVED',
    'NEW_THOUGHT_REPLY_RECEIVED',
    'NEW_THOUGHT_REPOST_RECEIVED',
    // HABITS — time-sensitive nudges. These are the retention loop; on the
    // DEFAULT-importance channel they post silently with no heads-up banner,
    // which is indistinguishable from "push isn't working" to a user.
    'STREAK_AT_RISK',
    'PACT_INVITATION',
    'PACT_NUDGE',
    'PACT_EXPIRING',
    // `pactEnded` sits one step past PACT_EXPIRING in the same lifecycle and is the
    // only moment renewal is legal at all (`isPactRenewable` is false while a pact is
    // still inside its window), so it carries the "Start New Cycle" button that the
    // whole fixed-cycle design turns on. It is data-only — that is what lets the
    // button exist, since Notifee renders actions and only sees data messages — which
    // means the channel comes from this set, not from a `channelId` the backend names.
    // Left unbucketed it landed on "General" at DEFAULT importance: the notification
    // arrived, the button worked, and only its prominence was wrong, which is why
    // nothing reported it.
    'PACT_ENDED',
    // The daily reminder moved from an OS-rendered display notification to
    // data-only so Notifee can render its "Check In" action button — the display
    // path cannot carry one. That also moved the channel decision here: the
    // backend no longer names a `channelId`, this set does. Without these three
    // the reminder posts on the DEFAULT-importance "General" channel with no
    // heads-up banner, which is indistinguishable from "push isn't working".
    'DAILY_HABIT_REMINDER',
    'MORNING_MOTIVATION',
    'EVENING_CHECK_IN',
    // Pact chat: a partner wrote to you. Heads-up, like NEW_DIRECT_MESSAGE above. Data-only, so
    // the channel comes from this set; the server already holds it to one per pact per hour.
    'PACT_MESSAGE',
    // Drops (docs/DROPS.md): a friend's drop waiting for you, and your drop being found.
    'DROP_RECEIVED',
    'DROP_OPENED',
]);

const REWARD_ACTION_KEYS = new Set<string>([
    'NUDGE_SPACE_ENGAGEMENT',
    // HABITS — "Streak Updates" channel. Celebratory milestones.
    'STREAK_MILESTONE',
    'NEW_PERSONAL_RECORD',
    'LEADERBOARD_RANK_MILESTONE',
    // The weekly recap belongs with the milestones, not with the reminders: it
    // is a summary of something already achieved, and "Reminders" is the wrong
    // switch for a user who wants recaps but not nudges. Left unbucketed it
    // falls through to "General" at DEFAULT importance, which is the silent
    // failure this whole classification exists to prevent.
    'WEEKLY_RECAP',
]);

// HABITS — "Friend Activity" channel. Partner/pact state changes: worth
// surfacing, but not urgent enough for a HIGH-importance heads-up.
const CONTENT_DISCOVERY_ACTION_KEYS = new Set<string>([
    'PARTNER_CHECKED_IN',
    'PARTNER_MISSED_DAY',
    'PARTNER_CELEBRATED',
    'PACT_ACCEPTED',
    'PACT_COMPLETED',
]);

const getIntentActionKey = (clickActionId: string): string => {
    if (!clickActionId || typeof clickActionId !== 'string') return '';
    const idx = clickActionId.lastIndexOf('.');
    return idx >= 0 ? clickActionId.slice(idx + 1) : clickActionId;
};

const getAndroidChannelFromClickActionId = (clickActionId: string): AndroidChannel => {
    const key = getIntentActionKey(clickActionId);

    if (REMINDER_ACTION_KEYS.has(key)) {
        return getAndroidChannel(AndroidChannelIds.reminders);
    }

    if (REWARD_ACTION_KEYS.has(key)) {
        return getAndroidChannel(AndroidChannelIds.rewardUpdates);
    }

    if (CONTENT_DISCOVERY_ACTION_KEYS.has(key)) {
        return getAndroidChannel(AndroidChannelIds.contentDiscovery);
    }

    return getAndroidChannel(AndroidChannelIds.default);
};

export {
    // Carousel
    CAROUSEL_TABS,
    GROUP_CAROUSEL_TABS,
    GROUPS_CAROUSEL_TABS,
    PEOPLE_CAROUSEL_TABS,
    PROFILE_CAROUSEL_TABS,

    HAPTIC_FEEDBACK_TYPE,

    // Area
    DEFAULT_RADIUS,
    DEFAULT_RADIUS_MEDIUM,
    MIN_RADIUS_PRIVATE,
    MAX_RADIUS_PRIVATE,
    MIN_RADIUS_PUBLIC,
    MAX_RADIUS_PUBLIC,
    MIN_TIME_BTW_CHECK_INS_MS,
    MIN_TIME_BTW_MOMENTS_MS,

    // Map
    ANIMATE_TO_REGION_DURATION,
    ANIMATE_TO_REGION_DURATION_SLOW,
    ANIMATE_TO_REGION_DURATION_FAST,
    ANIMATE_TO_REGION_DURATION_RAPID,
    ANIMATE_TO_REGION_DURATION_VERY_FAST,
    DEFAULT_LONGITUDE,
    DEFAULT_LATITUDE,
    INITIAL_LATITUDE_DELTA,
    INITIAL_LONGITUDE_DELTA,
    PRIMARY_LATITUDE_DELTA,
    PRIMARY_LONGITUDE_DELTA,
    SECONDARY_LATITUDE_DELTA,
    SECONDARY_LONGITUDE_DELTA,
    MAX_ANIMATION_LATITUDE_DELTA,
    MAX_ANIMATION_LONGITUDE_DELTA,
    MIN_LOAD_TIMEOUT,
    DEFAULT_MOMENT_PROXIMITY,
    MAX_LOAD_TIMEOUT,
    MIN_ZOOM_LEVEL,
    MOMENTS_REFRESH_THROTTLE_MS,
    MAP_SEARCH_MIN_DISTANCE_METERS,
    LOCATION_PROCESSING_THROTTLE_MS,
    MAX_DISTANCE_TO_NEARBY_SPACE,
    EST_US_RADIUS_METERS,
    METERS_PER_MILE,

    // RegEx
    youtubeLinkRegex,

    // Push Notifications
    AndroidChannels,
    AndroidChannelIds,
    getAllAndroidChannels,
    getAndroidChannel,
    getAndroidChannelFromClickActionId,

    // User
    DEFAULT_FIRSTNAME,
    DEFAULT_LASTNAME,
};
