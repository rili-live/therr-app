import React from 'react'; // eslint-disable-line @typescript-eslint/no-unused-vars
import { RouteConfig, StackNavigationState } from '@react-navigation/native';
import {
    NativeStackNavigationOptions,
    NativeStackNavigationEventMap,
    NativeStackNavigationProp,
} from '@react-navigation/native-stack';
import { FeatureFlags } from 'therr-js-utilities/constants';
import { IAccess } from 'therr-react/types';
import ActivityGenerator from './Activities/ActivityGenerator';
import ActivityScheduler from './Activities/ActivityScheduler';
import AdvancedSearch from './AdvancedSearch';
import MapFilteredSearch from './AdvancedSearch/MapFilteredSearch';
import BookMarked from './Areas/BookMarked';
import MyLists from './Areas/MyLists';
import BookmarkListDetail from './Areas/BookmarkListDetail';
import MyDrafts from './Areas/MyDrafts';
import Home from './Home';
import DirectMessage from './DirectMessage';
import Landing from './Landing';
import Login from './Login';
import Map from './Map';
import Achievements from './Achievements';
import Celebration from './Celebration';
import HabitsFeed from './HabitsFeed';
import ApiAccess from './ApiAccess';
import AchievementClaim from './Achievements/AchievementClaim';
import HabitBuddy from './HabitBuddy';
import BuddyQuest from './BuddyQuest';
import Leaderboard from './Leaderboard';
import Drops from './Drops';
import CreateDrop from './Drops/CreateDrop';
import ViewDrop from './Drops/ViewDrop';
import ActivatedAreas from './Areas/ActivatedAreas';
import Areas from './Areas';
import Connect from './Connect';
import Groups from './Groups';
import PhoneContacts from './Invite/PhoneContacts';
import CreateProfile from './CreateProfile';
import EmailVerification from './EmailVerification';
import ForgotPassword from './ForgotPassword';
import Nearby from './Areas/Nearby';
import Notifications from './Notifications';
import ProfileCompletion from './ProfileCompletion';
import Register from './Register';
import Settings from './Settings';
import ManageAccount from './Settings/ManageAccount';
import BlockedUsers from './Settings/BlockedUsers';
import ManageNotifications from './Settings/ManageNotifications';
import ManagePreferences from './Settings/ManagePreferences';
import SocialSync from './ViewUser/SocialSync';
import ViewEvent from './ViewEvent';
import ViewMoment from './ViewMoment';
import EditMoment from './EditMoment';
import EditEvent from './Events/EditEvent';
import ViewSpace from './ViewSpace';
import EditSpace from './EditSpace';
import EditThought from './EditThought';
import EditGroup from './Groups/EditGroup';
import ViewGroup from './Groups/ViewGroup';
import ExchangePointsDisclaimer from './Rewards/ExchangePointsDisclaimer';
import ManageSpaces from './ManageSpaces';
import MyQRCodes from './MyQRCodes';
import MyQRCodeDetail from './MyQRCodes/MyQRCodeDetail';
import Invite from './Invite';
import MyHabits from './MyHabits';
import ViewThought from './ViewThought';
import ViewUser from './ViewUser';
// HABITS routes
import {
    HabitsDashboard, HabitDetail, CheckinDetail, FirstCheckin, UpgradePaywall,
} from './Habits';
import Journal from './Journal';
import WeeklyRecap from './WeeklyRecap';
import DailyStreak from './DailyStreak';
import { ChallengeDetail, CreateChallenge } from './Challenges';
import {
    PactDetail, PactChat, CreatePactInvite, HabitsPushOptIn, AddPactMembers, OpenPacts,
} from './Pacts';
import { AccessPresets } from './access';
import { editStackOptions, momentStackOptions, viewStackOptions } from './stackOptions';

export interface ExtendedRouteOptions extends NativeStackNavigationOptions {
    access?: IAccess;
    requiredFeatures?: FeatureFlags[];
}

const routes: RouteConfig<
    Record<string, object>,
    any,
    StackNavigationState<any>,
    ExtendedRouteOptions,
    NativeStackNavigationEventMap,
    NativeStackNavigationProp<Record<string, object>>
>[] = [
    {
        name: 'Landing',
        component: Landing,
        options: () => ({
            title: 'Landing',
            headerShown: false,
            access: AccessPresets.PUBLIC_DEFAULT,
        }),
    },
    {
        name: 'Login',
        component: Login,
        options: () => ({
            title: 'Login',
            access: AccessPresets.PUBLIC_DEFAULT,
        }),
    },
    {
        name: 'Map',
        component: Map,
        options: () => ({
            title: 'Map',
            requiredFeatures: [FeatureFlags.ENABLE_MAP],
            access: AccessPresets.PUBLIC_PARTIAL,
        }),
    },
    {
        // ORDER IS LOAD-BEARING: Layout renders these in array order, and for any
        // brand `Layout.getBrandInitialRouteName()` does not answer for (today:
        // everything except HABITS) it sets no `initialRouteName`, so the first
        // route the user is authorized for becomes the landing screen.
        // `CreateProfile` must sit AFTER `Map`:
        //   - onboarding users (missing properties) fail Landing/Login/Map, so
        //     CreateProfile is their first surviving route — first-run onboarding;
        //   - fully verified users now also match CreateProfile (they re-enter it
        //     from the "Finish your profile" checklist), and Map keeps its place
        //     as their landing screen only because it comes first.
        name: 'CreateProfile',
        component: CreateProfile,
        options: () => ({
            title: 'Create Profile',
            access: AccessPresets.ANY_AUTHENTICATED,
        }),
    },
    {
        // Sits after `CreateProfile` for the same ordering reason: onboarding
        // users must land on CreateProfile, not on the checklist that links to it.
        name: 'ProfileCompletion',
        component: ProfileCompletion,
        options: () => ({
            title: 'Finish Your Profile',
            access: AccessPresets.ANY_AUTHENTICATED,
        }),
    },
    {
        name: 'Achievements',
        component: Achievements,
        options: () => ({
            title: 'Achievements',
            requiredFeatures: [FeatureFlags.ENABLE_ACHIEVEMENTS],
            access: AccessPresets.EMAIL_VERIFIED,
        }),
    },
    {
        name: 'HabitsFeed',
        component: HabitsFeed,
        options: () => ({
            title: 'Feed',
            // Same flag the bottom-bar Feed tab reads — a tab and its route must agree, or the
            // tab navigates to a screen the navigator never registered. See habitsTabLayout.ts.
            requiredFeatures: [FeatureFlags.ENABLE_HABITS_FEED],
            access: AccessPresets.EMAIL_VERIFIED,
        }),
    },
    {
        // Friends with Habits only — the drawer links here only for that brand, and the
        // growth ladder is tuned to the habits achievements.
        name: 'HabitBuddy',
        component: HabitBuddy,
        options: () => ({
            title: 'Habit Buddy',
            requiredFeatures: [FeatureFlags.ENABLE_ACHIEVEMENTS],
            access: AccessPresets.EMAIL_VERIFIED,
        }),
    },
    {
        // The habit buddy's mini game, opened only from the Habit Buddy screen (Friends with
        // Habits). The hero is the buddy at its growth stage, so it shares that screen's gate.
        name: 'BuddyQuest',
        component: BuddyQuest,
        options: () => ({
            title: 'Buddy Quest',
            requiredFeatures: [FeatureFlags.ENABLE_ACHIEVEMENTS],
            access: AccessPresets.EMAIL_VERIFIED,
        }),
    },
    {
        name: 'ActivityGenerator',
        component: ActivityGenerator,
        options: () => ({
            title: 'ActivityGenerator',
            requiredFeatures: [FeatureFlags.ENABLE_ACTIVITIES],
            access: AccessPresets.EMAIL_VERIFIED,
        }),
    },
    {
        name: 'ActivityScheduler',
        component: ActivityScheduler,
        options: () => ({
            title: 'ActivityScheduler',
            requiredFeatures: [FeatureFlags.ENABLE_ACTIVITY_SCHEDULER],
            access: AccessPresets.EMAIL_VERIFIED,
        }),
    },
    {
        name: 'AchievementClaim',
        component: AchievementClaim,
        options: () => ({
            title: 'AchievementClaim',
            requiredFeatures: [FeatureFlags.ENABLE_ACHIEVEMENTS],
            access: AccessPresets.EMAIL_VERIFIED,
        }),
    },
    {
        // Full-screen streak / milestone / placement celebration. Reached only through
        // `utilities/celebrationQueue`, which is what keeps it from pre-empting the check-in
        // toast and the note/photo screen. No header: the screen owns its own dismissal, and a
        // back arrow would let the user leave without the server being told it was seen.
        name: 'Celebration',
        component: Celebration,
        options: () => ({
            title: 'Celebration',
            headerShown: false,
            presentation: 'fullScreenModal',
            animation: 'fade',
            access: AccessPresets.EMAIL_VERIFIED,
        }),
    },
    {
        name: 'Leaderboard',
        component: Leaderboard,
        options: () => ({
            title: 'Leaderboard',
            requiredFeatures: [FeatureFlags.ENABLE_ACHIEVEMENTS],
            access: AccessPresets.EMAIL_VERIFIED,
        }),
    },
    // Drops (docs/DROPS.md) — need the map's location stack as well as their own flag.
    {
        name: 'Drops',
        component: Drops,
        options: () => ({
            title: 'Drops',
            requiredFeatures: [FeatureFlags.ENABLE_DROPS, FeatureFlags.ENABLE_MAP],
            access: AccessPresets.EMAIL_VERIFIED,
        }),
    },
    {
        name: 'CreateDrop',
        component: CreateDrop,
        options: () => ({
            title: 'Leave a Drop',
            requiredFeatures: [FeatureFlags.ENABLE_DROPS, FeatureFlags.ENABLE_MAP],
            access: AccessPresets.EMAIL_VERIFIED,
            ...editStackOptions,
        }),
    },
    {
        name: 'ViewDrop',
        component: ViewDrop,
        options: () => ({
            title: 'Drop',
            requiredFeatures: [FeatureFlags.ENABLE_DROPS, FeatureFlags.ENABLE_MAP],
            access: AccessPresets.EMAIL_VERIFIED,
            ...viewStackOptions,
        }),
    },
    {
        name: 'ActivatedAreas',
        component: ActivatedAreas,
        options: () => ({
            title: 'Activated Areas',
            requiredFeatures: [FeatureFlags.ENABLE_AREAS],
            access: AccessPresets.EMAIL_VERIFIED,
        }),
    },
    {
        name: 'Areas',
        component: Areas,
        options: () => ({
            title: 'Areas',
            requiredFeatures: [FeatureFlags.ENABLE_AREAS],
            access: AccessPresets.EMAIL_VERIFIED,
        }),
    },
    {
        name: 'AdvancedSearch',
        component: AdvancedSearch,
        options: () => ({
            title: 'Advanced Search',
            requiredFeatures: [FeatureFlags.ENABLE_AREAS],
            access: AccessPresets.EMAIL_VERIFIED,
        }),
    },
    {
        name: 'BookMarked',
        component: BookMarked,
        options: () => ({
            title: 'Bookmarked',
            requiredFeatures: [FeatureFlags.ENABLE_AREAS],
            access: AccessPresets.EMAIL_VERIFIED,
        }),
    },
    {
        name: 'MyLists',
        component: MyLists,
        options: () => ({
            title: 'My Lists',
            requiredFeatures: [FeatureFlags.ENABLE_AREAS],
            access: AccessPresets.EMAIL_VERIFIED,
        }),
    },
    {
        name: 'BookmarkListDetail',
        component: BookmarkListDetail,
        options: () => ({
            title: 'List',
            requiredFeatures: [FeatureFlags.ENABLE_AREAS],
            access: AccessPresets.EMAIL_VERIFIED,
        }),
    },
    {
        name: 'MyDrafts',
        component: MyDrafts,
        options: () => ({
            title: 'My Drafts',
            requiredFeatures: [FeatureFlags.ENABLE_AREAS],
            access: AccessPresets.EMAIL_VERIFIED,
        }),
    },
    {
        name: 'Home',
        component: Home,
        options: () => ({
            title: 'Home',
            access: AccessPresets.PUBLIC_PARTIAL,
        }),
    },
    {
        name: 'Connect',
        component: Connect,
        options: () => ({
            title: 'Connect',
            requiredFeatures: [FeatureFlags.ENABLE_CONNECT],
            access: AccessPresets.EMAIL_VERIFIED,
        }),
    },
    {
        name: 'Invite',
        component: Invite,
        options: () => ({
            title: 'Invite',
            access: AccessPresets.EMAIL_VERIFIED,
        }),
    },
    {
        name: 'PhoneContacts',
        component: PhoneContacts,
        options: () => ({
            title: 'Phone Contacts',
            access: AccessPresets.EMAIL_VERIFIED,
        }),
    },
    {
        name: 'DirectMessage',
        component: DirectMessage,
        options: () => ({
            title: 'Direct Message',
            requiredFeatures: [FeatureFlags.ENABLE_DIRECT_MESSAGING],
            access: AccessPresets.EMAIL_VERIFIED,
            ...momentStackOptions,
        }),
    },
    {
        name: 'ForgotPassword',
        component: ForgotPassword,
        options: () => ({
            title: 'Password Reset',
        }),
    },
    {
        name: 'MapFilteredSearch',
        component: MapFilteredSearch,
        options: () => ({
            title: 'Map Search Filters',
            requiredFeatures: [FeatureFlags.ENABLE_MAP],
            access: AccessPresets.PUBLIC_PARTIAL,
        }),
    },
    {
        name: 'Nearby',
        component: Nearby,
        options: () => ({
            title: 'Nearby',
            requiredFeatures: [FeatureFlags.ENABLE_AREAS],
            access: AccessPresets.EMAIL_VERIFIED,
        }),
    },
    {
        name: 'Notifications',
        component: Notifications,
        options: () => ({
            title: 'Notifications',
            requiredFeatures: [FeatureFlags.ENABLE_NOTIFICATIONS],
            access: AccessPresets.EMAIL_VERIFIED,
        }),
    },
    {
        name: 'EmailVerification',
        component: EmailVerification,
        options: () => ({
            title: 'Email Verification',
            access: AccessPresets.PUBLIC_AUTHENTICATED,
        }),
    },
    {
        name: 'Register',
        component: Register,
        options: () => ({
            title: 'Create Account',
            access: AccessPresets.PUBLIC_DEFAULT,
        }),
    },
    {
        name: 'Settings',
        component: Settings,
        options: () => ({
            title: 'Settings',
            access: AccessPresets.EMAIL_VERIFIED,
        }),
    },
    {
        // No `access` on purpose: this screen is the landing target for the therr.com/api-access
        // App Link, and Layout.tsx registers routes without `access` for everyone. Signed-out
        // visitors must see the instructions rather than a login wall, and signed-in users (the
        // likeliest tappers) must reach it too. Do not use PUBLIC_DEFAULT here: that preset is
        // AccessCheckType.NONE, i.e. signed-out only, which left the link dead for signed-in
        // users (#3407).
        name: 'ApiAccess',
        component: ApiAccess,
        options: () => ({
            title: 'API Access',
        }),
    },
    {
        name: 'ManageAccount',
        component: ManageAccount,
        options: () => ({
            title: 'ManageAccount',
            access: AccessPresets.EMAIL_VERIFIED,
        }),
    },
    {
        name: 'ManageSpaces',
        component: ManageSpaces,
        options: () => ({
            title: 'ManageSpaces',
            access: AccessPresets.EMAIL_VERIFIED,
        }),
    },
    {
        name: 'BlockedUsers',
        component: BlockedUsers,
        options: () => ({
            title: 'BlockedUsers',
            access: AccessPresets.EMAIL_VERIFIED,
        }),
    },
    {
        name: 'ManageNotifications',
        component: ManageNotifications,
        options: () => ({
            title: 'ManageNotifications',
            access: AccessPresets.EMAIL_VERIFIED,
        }),
    },
    {
        name: 'ManagePreferences',
        component: ManagePreferences,
        options: () => ({
            title: 'ManagePreferences',
            access: AccessPresets.EMAIL_VERIFIED,
        }),
    },
    {
        name: 'MyQRCodes',
        component: MyQRCodes,
        options: () => ({
            title: 'My QR Codes',
            access: AccessPresets.EMAIL_VERIFIED,
        }),
    },
    {
        name: 'MyQRCodeDetail',
        component: MyQRCodeDetail,
        options: () => ({
            title: 'QR Code',
            access: AccessPresets.EMAIL_VERIFIED,
        }),
    },
    {
        name: 'SocialSync',
        component: SocialSync,
        options: () => ({
            title: 'Social Sync',
            access: AccessPresets.EMAIL_VERIFIED,
        }),
    },
    {
        name: 'EditGroup',
        component: EditGroup,
        options: () => ({
            title: 'Create/Edit Group',
            requiredFeatures: [FeatureFlags.ENABLE_GROUPS],
            access: AccessPresets.EMAIL_VERIFIED,
            ...editStackOptions,
        }),
    },
    {
        name: 'ExchangePointsDisclaimer',
        component: ExchangePointsDisclaimer,
        options: () => ({
            title: 'Exchange Points',
            access: AccessPresets.EMAIL_VERIFIED,
        }),
    },
    {
        name: 'Groups',
        component: Groups,
        options: () => ({
            title: 'Groups',
            requiredFeatures: [FeatureFlags.ENABLE_GROUPS],
            access: AccessPresets.EMAIL_VERIFIED,
        }),
    },
    {
        name: 'ViewGroup',
        component: ViewGroup,
        options: () => ({
            title: 'View Group',
            requiredFeatures: [FeatureFlags.ENABLE_GROUPS],
            access: AccessPresets.EMAIL_VERIFIED,
            ...editStackOptions,
        }),
    },
    {
        name: 'ViewEvent',
        component: ViewEvent,
        options: () => ({
            title: 'View Event',
            requiredFeatures: [FeatureFlags.ENABLE_EVENTS],
            access: AccessPresets.EMAIL_VERIFIED,
            ...viewStackOptions,
        }),
    },
    {
        name: 'ViewMoment',
        component: ViewMoment,
        options: () => ({
            title: 'View Moment',
            requiredFeatures: [FeatureFlags.ENABLE_MOMENTS],
            access: AccessPresets.EMAIL_VERIFIED,
            ...viewStackOptions,
        }),
    },
    {
        name: 'EditMoment',
        component: EditMoment,
        options: () => ({
            title: 'Edit Moment',
            requiredFeatures: [FeatureFlags.ENABLE_MOMENTS],
            access: AccessPresets.EMAIL_VERIFIED,
            ...editStackOptions,
        }),
    },
    {
        name: 'EditEvent',
        component: EditEvent,
        options: () => ({
            title: 'Edit Event',
            requiredFeatures: [FeatureFlags.ENABLE_EVENTS],
            access: AccessPresets.EMAIL_VERIFIED,
            ...editStackOptions,
        }),
    },
    {
        name: 'ViewSpace',
        component: ViewSpace,
        options: () => ({
            title: 'View Space',
            requiredFeatures: [FeatureFlags.ENABLE_SPACES],
            access: AccessPresets.PUBLIC_PARTIAL,
            ...viewStackOptions,
        }),
    },
    {
        name: 'EditSpace',
        component: EditSpace,
        options: () => ({
            title: 'Edit Space',
            requiredFeatures: [FeatureFlags.ENABLE_SPACES],
            access: AccessPresets.EMAIL_VERIFIED,
            ...editStackOptions,
        }),
    },
    {
        name: 'EditThought',
        component: EditThought,
        options: () => ({
            title: 'Edit Thought',
            requiredFeatures: [FeatureFlags.ENABLE_THOUGHTS],
            access: AccessPresets.EMAIL_VERIFIED,
            ...editStackOptions,
        }),
    },
    {
        name: 'ViewUser',
        component: ViewUser,
        options: () => ({
            title: 'View User',
            access: AccessPresets.EMAIL_VERIFIED,
        }),
    },
    {
        name: 'ViewThought',
        component: ViewThought,
        options: () => ({
            title: 'View Thought',
            requiredFeatures: [FeatureFlags.ENABLE_THOUGHTS],
            access: AccessPresets.EMAIL_VERIFIED,
            ...viewStackOptions,
        }),
    },
    {
        name: 'MyHabits',
        component: MyHabits,
        options: () => ({
            title: 'My Habits',
            requiredFeatures: [FeatureFlags.ENABLE_HABITS],
            access: AccessPresets.EMAIL_VERIFIED,
        }),
    },
    // HABITS routes
    {
        // Holds the pact invite lists too, as segments — the former `PactsList`
        // screen. Gated on ENABLE_HABITS alone rather than also on
        // ENABLE_PACTS, which the screen reads itself to decide whether to
        // render those segments at all.
        name: 'HabitsDashboard',
        component: HabitsDashboard,
        options: () => ({
            title: 'My Habits',
            requiredFeatures: [FeatureFlags.ENABLE_HABITS],
            access: AccessPresets.EMAIL_VERIFIED,
        }),
    },
    {
        // The first session's first check-in, reached from the wizard's solo start (#3010).
        name: 'FirstCheckin',
        component: FirstCheckin,
        options: () => ({
            title: 'Day 1',
            requiredFeatures: [FeatureFlags.ENABLE_HABITS],
            access: AccessPresets.EMAIL_VERIFIED,
        }),
    },
    {
        name: 'HabitDetail',
        component: HabitDetail,
        options: () => ({
            title: 'Habit Details',
            requiredFeatures: [FeatureFlags.ENABLE_HABITS],
            access: AccessPresets.EMAIL_VERIFIED,
        }),
    },
    {
        // Attach a note or photo to a check-in that has already been logged. Was a bottom sheet
        // owned by Dashboard and HabitDetail; a screen now, so the note field gets the room it
        // needs and back navigation behaves like everywhere else in the app.
        name: 'CheckinDetail',
        component: CheckinDetail,
        options: () => ({
            title: 'Add Detail',
            requiredFeatures: [FeatureFlags.ENABLE_HABITS],
            access: AccessPresets.EMAIL_VERIFIED,
        }),
    },
    {
        name: 'Journal',
        component: Journal,
        options: () => ({
            title: 'Journal',
            requiredFeatures: [FeatureFlags.ENABLE_HABITS_JOURNAL],
            access: AccessPresets.EMAIL_VERIFIED,
        }),
    },
    {
        // Destination of the `weeklyRecap` push. Gated on ENABLE_HABITS alone: the recap reads
        // the daily-streak ledger, which every habits user has, and none of the pact or journal
        // surfaces. A notification whose destination is behind a flag the recipient does not
        // have is a tap that opens nothing.
        name: 'WeeklyRecap',
        component: WeeklyRecap,
        options: () => ({
            title: 'Weekly Recap',
            requiredFeatures: [FeatureFlags.ENABLE_HABITS],
            access: AccessPresets.EMAIL_VERIFIED,
        }),
    },
    {
        // The app-level daily streak in detail — calendar and freezes. Opened from the "Overall
        // streak" stat on the habits dashboard. Gated like WeeklyRecap: it reads only the
        // daily-streak ledger and the freeze pool, which every habits user has.
        name: 'DailyStreak',
        component: DailyStreak,
        options: () => ({
            title: 'Streak',
            requiredFeatures: [FeatureFlags.ENABLE_HABITS],
            access: AccessPresets.EMAIL_VERIFIED,
        }),
    },
    {
        name: 'UpgradePaywall',
        component: UpgradePaywall,
        options: () => ({
            title: 'Free For Life',
            requiredFeatures: [FeatureFlags.ENABLE_HABITS_LIFETIME_OFFER],
            access: AccessPresets.EMAIL_VERIFIED,
        }),
    },
    {
        name: 'PactDetail',
        component: PactDetail,
        options: () => ({
            title: 'Pact Details',
            requiredFeatures: [FeatureFlags.ENABLE_HABITS],
            access: AccessPresets.EMAIL_VERIFIED,
        }),
    },
    {
        // Pact chat. Also the destination of a `pactMessage` push (Layout routes the tap here).
        name: 'PactChat',
        component: PactChat,
        options: () => ({
            title: 'Pact Chat',
            requiredFeatures: [FeatureFlags.ENABLE_HABITS],
            access: AccessPresets.EMAIL_VERIFIED,
        }),
    },
    {
        name: 'CreatePactInvite',
        component: CreatePactInvite,
        options: () => ({
            title: 'Invite a Friend',
            requiredFeatures: [FeatureFlags.ENABLE_HABITS],
            access: AccessPresets.EMAIL_VERIFIED,
        }),
    },
    {
        name: 'AddPactMembers',
        component: AddPactMembers,
        options: () => ({
            title: 'Add Members',
            requiredFeatures: [FeatureFlags.ENABLE_HABITS],
            access: AccessPresets.EMAIL_VERIFIED,
        }),
    },
    {
        name: 'OpenPacts',
        component: OpenPacts,
        options: () => ({
            title: 'Open Pacts',
            requiredFeatures: [FeatureFlags.ENABLE_HABITS],
            access: AccessPresets.EMAIL_VERIFIED,
        }),
    },
    {
        // Join-by-link challenges. Also the destination of a habits.therr.com/c/<token> link and
        // of the `challengeJoined` push, so it is gated on ENABLE_HABITS alone.
        name: 'ChallengeDetail',
        component: ChallengeDetail,
        options: () => ({
            title: 'Challenge',
            requiredFeatures: [FeatureFlags.ENABLE_HABITS],
            access: AccessPresets.EMAIL_VERIFIED,
        }),
    },
    {
        name: 'CreateChallenge',
        component: CreateChallenge,
        options: () => ({
            title: 'Start a Challenge',
            requiredFeatures: [FeatureFlags.ENABLE_HABITS],
            access: AccessPresets.EMAIL_VERIFIED,
        }),
    },
    {
        name: 'HabitsPushOptIn',
        component: HabitsPushOptIn,
        options: () => ({
            title: 'Notifications',
            requiredFeatures: [FeatureFlags.ENABLE_HABITS],
            access: AccessPresets.EMAIL_VERIFIED,
        }),
    },
];

export default routes;
