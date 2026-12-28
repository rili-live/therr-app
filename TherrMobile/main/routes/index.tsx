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
import ViewThought from './ViewThought';
import ViewUser from './ViewUser';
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
        // ORDER IS LOAD-BEARING: Layout renders these in array order and does not
        // set `initialRouteName`, so the first route the user is authorized for
        // becomes the landing screen. `CreateProfile` must sit AFTER `Map`:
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
];

export default routes;
