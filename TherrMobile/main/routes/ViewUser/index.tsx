import React from 'react';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
    Dimensions,
    PixelRatio,
    Pressable,
    Text,
    View} from 'react-native';
import { FAB } from 'react-native-paper';
import 'react-native-gesture-handler';
import { FlatList, RefreshControl } from 'react-native-gesture-handler';
import { connect } from 'react-redux';
import { bindActionCreators } from 'redux';
import {
    HabitActions,
    MapActions,
    UserConnectionsActions,
} from 'therr-react/redux/actions';
import {
    UsersService,
    ReactionsService,
} from 'therr-react/services';
import {
    IContentState,
    IUserState,
    IUserConnectionsState,
    IHabitsState,
    IPact,
} from 'therr-react/types';
import { BrandVariations } from 'therr-js-utilities/constants';
import { TabBar } from 'react-native-tab-view';
import { FeatureFlags, UserConnectionTypes } from 'therr-js-utilities/constants';
import { showToast } from '../../utilities/toasts';
import permissions from '../../utilities/permissionsOrchestrator';
import getRepostErrorKey from '../../utilities/repostErrors';
import { ContentActions } from 'therr-react/redux/actions';
import UsersActions from '../../redux/actions/UsersActions';
import BaseStatusBar from '../../components/BaseStatusBar';
import { isDarkTheme } from '../../styles/themes';
import { buildStyles } from '../../styles';
import { buildStyles as buildButtonsStyles } from '../../styles/buttons';
import { buildStyles as buildConfirmModalStyles } from '../../styles/modal/confirmModal';
import { buildStyles as buildFormStyles } from '../../styles/forms';
import { buildStyles as buildLoaderStyles } from '../../styles/loaders';
import { buildStyles as buildMenuStyles } from '../../styles/navigation/buttonMenu';
import { buildStyles as buildUserStyles } from '../../styles/user-content/user-display';
import { buildStyles as buildHabitStyles } from '../../styles/habits';
import { buildStyles as buildAchievementStyles } from '../../styles/achievements';
import translator from '../../utilities/translator';
import { getConnectAnswerErrorToast, getConnectRequestErrorToast } from '../../utilities/connectRequestErrors';
import MainButtonMenu from '../../components/ButtonMenu/MainButtonMenu';
import LottieLoader, { ILottieId } from '../../components/LottieLoader';
import UserDisplayHeader from './UserDisplayHeader';
import ProfileCompletionLink from '../../components/ProfileCompletionLink';
import ConfirmModal from '../../components/Modals/ConfirmModal';
import RepostModal from '../../components/Modals/RepostModal';
import FullScreenImageModal from '../../components/Modals/FullScreenImageModal';
import LazyPlaceholder from '../../components/LazyPlaceholder';
import TabViewLoadingOverlay from '../../components/TabViewLoadingOverlay';
import CollapsibleHeaderTabView, { ICollapsibleSceneProps } from '../../components/CollapsibleHeaderTabView';
import AreaCarousel from '../Areas/AreaCarousel';
import { PactCard } from '../../components/Habits';
import HabitGlyph from '../../components/Habits/HabitGlyph';
import AchievementShowcaseItem, { buildShowcaseItems, IShowcaseItem } from '../Achievements/AchievementShowcase';
import { getBadgeGridCardWidth, getBadgeGridColumns } from '../Achievements/AchievementBadgeCell';
import { IAchievementBadge } from '../../utilities/achievementCollection';
import { getUserImageUri, isMyContent } from '../../utilities/content';
import { SheetManager } from 'react-native-actions-sheet';
import { IContentSelectionType } from '../../components/ActionSheet/ContentOptionsSheet';
import { handleAreaReaction, handleThoughtReaction, navToViewContent } from '../../utilities/postViewHelpers';
import TherrIcon from '../../components/TherrIcon';
import getConfig from '../../utilities/getConfig';
import getDirections from '../../utilities/getDirections';
import { PEOPLE_CAROUSEL_TABS, PROFILE_CAROUSEL_TABS } from '../../constants';
import { buttonMenuHeight } from '../../styles/navigation/buttonMenu';
import { space } from '../../styles/layouts/spacing';
import { CURRENT_BRAND_VARIATION } from '../../config/brandConfig';

const IS_HABITS = CURRENT_BRAND_VARIATION === BrandVariations.HABITS;

const { width: viewportWidth } = Dimensions.get('window');
const HABITS_TAB_LIST_CONTENT_STYLE = { paddingBottom: 120, paddingTop: 8 };
// Device-pixel size for the full-screen profile picture, capped so very dense screens don't request an oversized original.
const fullSizeImagePx = Math.min(PixelRatio.getPixelSizeForLayoutSize(viewportWidth), 1440);

// HABITS renders every profile tab as a list of elevated cards, and the tab bar casts a
// shadow of its own. Padded flush to the overlay, the first card's own shadow lands inside
// the tab bar's, which reads as the card being tucked underneath it. Therr's lists are flat
// rows with no shadow to collide, so they stay flush.
const HABITS_TAB_LIST_TOP_INSET = IS_HABITS ? space.md : 0;

// The profile FAB opens the composer that fills the first profile tab: Therr's Thoughts tab
// (lightbulb) and, on HABITS, the Goals tab — so it carries a trophy rather than a lightbulb.
const FAB_ICON_NAME = IS_HABITS ? 'trophy' : 'idea';

// Rendered bare: react-native-paper's FAB centers whatever the icon prop returns, and
// that is enough now that the font's side bearings are correct. Earlier revisions chased
// the misalignment in layout — a fixed size x size wrapper, `includeFontPadding: false`,
// a nudge transform — but the cause was in TherrFont.ttf: an IcoMoon rebuild left every
// glyph's `lsb` at 0 while recalculating its `xMin`, so FreeType slid each outline left by
// its own bearing. See `resources/fonts/fix-icon-font-bearings.py`. No layout correction
// belongs here; if icons drift again, check the font first.
const renderComposerIcon = (props: { size: number; color: string }) => (
    <TherrIcon name={FAB_ICON_NAME} size={props.size} color={props.color} />
);
function getRandomLoaderId(): ILottieId {
    const options: ILottieId[] = ['donut', 'earth', 'taco', 'shopping', 'happy-swing', 'karaoke', 'yellow-car', 'zeppelin', 'therr-black-rolling'];
    const selected = Math.floor(Math.random() * options.length);
    return options[selected] as ILottieId;
}

interface IViewUserDispatchProps {
    blockUser: Function;
    getIntegratedMoments: Function;
    getUser: Function;
    createOrUpdateEventReaction: Function;
    createOrUpdateMomentReaction: Function;
    createOrUpdateThoughtReaction: Function;
    createOrUpdateSpaceReaction: Function;
    searchThoughts: Function;
    createThought: Function;
    updateUserInView: Function;
    createUserConnection: Function;
    updateUserConnection: Function;
    getMyAchievements: Function;
    getActivePacts: Function;
    getUserPacts: Function;
    getActiveStreaks: Function;
}

interface IStoreProps extends IViewUserDispatchProps {
    content: IContentState;
    user: IUserState;
    userConnections: IUserConnectionsState;
    habits: IHabitsState;
}

// Regular component props
export interface IViewUserProps extends IStoreProps {
    navigation: any;
    route: any;
}

interface IViewUserState {
    confirmModalText: string;
    activeConfirmModal: '' | 'report-user' | 'block-user' | 'remove-connection-request' | 'send-connection-request';
    activeTabIndex: number;
    // Uri of the profile picture open in the full-screen viewer (null when closed).
    fullScreenImageUri: string | null;
    isConfirmProcessing: boolean;
    isLoading: boolean;
    isRefreshingUserMedia: boolean;
    isRefreshingUserMoments: boolean;
    isRefreshingUserThoughts: boolean;
    isRefreshingHabitsData: boolean;
    isTabViewLaidOut: boolean;
    // The thought the repost composer is open for (null when closed).
    repostTarget: any;
    isReposting: boolean;
    tabRoutes: { key: string; title: string }[];
    userInViewsMoments: any[];
    userInViewsThoughts: any[];
    userInViewsAchievements: any[];
}

const mapStateToProps = (state) => ({
    content: state.content,
    notifications: state.notifications,
    user: state.user,
    habits: state.habits,
});

const mapDispatchToProps = (dispatch: any) => bindActionCreators({
    blockUser: UsersActions.block,
    getIntegratedMoments: MapActions.getIntegratedMoments,
    getUser: UsersActions.get,
    createOrUpdateEventReaction: ContentActions.createOrUpdateEventReaction,
    createOrUpdateMomentReaction: ContentActions.createOrUpdateMomentReaction,
    createOrUpdateThoughtReaction: ContentActions.createOrUpdateThoughtReaction,
    createOrUpdateSpaceReaction: ContentActions.createOrUpdateSpaceReaction,
    searchThoughts: UsersActions.searchThoughts,
    createThought: UsersActions.createThought,
    updateUserInView: UsersActions.updateUserInView,
    createUserConnection: UserConnectionsActions.create,
    updateUserConnection: UserConnectionsActions.update,
    getMyAchievements: UsersActions.getMyAchievements,
    getActivePacts: HabitActions.getActivePacts,
    getUserPacts: HabitActions.getUserPacts,
    getActiveStreaks: HabitActions.getActiveStreaks,
}, dispatch);

class ViewUser extends React.Component<
    IViewUserProps,
    IViewUserState
> {
    private isAcceptingConnection = false;
    private carouselMomentsRef;
    private carouselThoughtsRef;
    private flatListRef: any;
    private loaderId;
    private translate: Function;
    private theme = buildStyles();
    private themeButtons = buildButtonsStyles();
    private themeConfirmModal = buildConfirmModalStyles();
    private themeForms = buildFormStyles();
    private themeLoader = buildLoaderStyles();
    private themeMenu = buildMenuStyles();
    private themeUser = buildUserStyles();
    private themeHabits = buildHabitStyles();
    private themeAchievements = buildAchievementStyles();

    constructor(props) {
        super(props);

        this.translate = (key: string, params: any) =>
            translator(props.user.settings?.locale || 'en-us', key, params);

        const { route } = props;
        const { userInView } = route.params;
        const activeTabIndex = 0;
        const isMe = userInView?.id === props.user.details.id;

        this.state = {
            activeTabIndex,
            confirmModalText: '',
            activeConfirmModal: '',
            fullScreenImageUri: null,
            isConfirmProcessing: false,
            isLoading: true,
            isRefreshingUserMedia: false,
            isRefreshingUserMoments: false,
            isRefreshingUserThoughts: false,
            isRefreshingHabitsData: false,
            isTabViewLaidOut: false,
            repostTarget: null,
            isReposting: false,
            tabRoutes: this.buildTabRoutes(isMe),
            userInViewsMoments: [],
            userInViewsThoughts: [],
            userInViewsAchievements: [],
        };

        this.loaderId = getRandomLoaderId();
        this.theme = buildStyles(props.user.settings?.mobileThemeName);
        this.themeButtons = buildButtonsStyles(props.user.settings?.mobileThemeName);
        this.themeConfirmModal = buildConfirmModalStyles(props.user.settings?.mobileThemeName);
        this.themeForms = buildFormStyles(props.user.settings?.mobileThemeName);
        this.themeLoader = buildLoaderStyles(props.user.settings?.mobileThemeName);
        this.themeMenu = buildMenuStyles(props.user.settings?.mobileThemeName);
        this.themeUser = buildUserStyles(props.user.settings?.mobileThemeName);
        this.themeHabits = buildHabitStyles(props.user.settings?.mobileThemeName);
        this.themeAchievements = buildAchievementStyles(props.user.settings?.mobileThemeName);
        this.translate = (key: string, params: any): string =>
            translator(props.user.settings?.locale || 'en-us', key, params);
    }

    componentDidMount() {
        const { navigation } = this.props;

        navigation.setOptions({
            title: this.translate('pages.viewUser.headerTitle'),
        });

        this.fetchUser();
    }

    componentDidUpdate(prevProps) {
        const prevRouteUserId = prevProps.route?.params?.userInView?.id;
        const currentRouteUserId = this.props.route?.params?.userInView?.id;
        const reduxUserInViewId = this.props.user.userInView?.id;
        const routeParamChanged = prevRouteUserId !== currentRouteUserId;
        // Fallback: if Redux userInView is stale relative to the route param
        // (e.g. after returning to this screen via setParams/navigate where
        // the diff was missed), force a refetch so the UI never keeps the
        // previous user's data visible.
        const reduxOutOfSync = !!currentRouteUserId
            && reduxUserInViewId !== currentRouteUserId
            && !this.state.isLoading;

        if (routeParamChanged || reduxOutOfSync) {
            const isMe = currentRouteUserId === this.props.user.details.id;
            this.setState({
                isLoading: true,
                tabRoutes: this.buildTabRoutes(isMe),
                userInViewsMoments: [],
                userInViewsThoughts: [],
                userInViewsAchievements: [],
            });
            this.fetchUser();
        }
    }

    buildTabRoutes = (isMe: boolean): { key: string; title: string }[] => {
        if (IS_HABITS) {
            const routes = [
                { key: PROFILE_CAROUSEL_TABS.GOALS, title: this.translate('menus.headerTabs.goals') },
            ];
            if (isMe) {
                routes.push(
                    { key: PROFILE_CAROUSEL_TABS.PACTS, title: this.translate('menus.headerTabs.pacts') },
                );
            }
            // Achievements are visible on every HABITS profile. For self, the dedicated screen
            // owns the claim flow; for other users, the public endpoint returns only completed
            // achievements with private fields stripped.
            routes.push(
                { key: PROFILE_CAROUSEL_TABS.ACHIEVEMENTS, title: this.translate('menus.headerTabs.achievements') },
            );
            return routes;
        }
        const routes = [
            { key: PROFILE_CAROUSEL_TABS.THOUGHTS, title: this.translate('menus.headerTabs.thoughts') },
        ];
        if (isMe) {
            routes.unshift({ key: PROFILE_CAROUSEL_TABS.MOMENTS, title: this.translate('menus.headerTabs.moments') });
        }
        return routes;
    };

    fetchUser = () => {
        const { getUser, getIntegratedMoments, navigation, route, user } = this.props;
        const { userInView } = route.params;

        getUser(userInView.id).then((response) => {
            navigation.setOptions({
                title: response?.userName || this.translate('pages.viewUser.headerTitle'),
            });
            this.setState({
                isLoading: false,
            });
            if (response?.id) {
                const isMe = response.id === user.details.id;
                // Media
                // TODO: Maybe only load after clicking tab
                Promise.resolve(getIntegratedMoments(response?.id))
                    .catch((err) => console.log('getIntegratedMoments failed:', err));
                this.fetchMoments();
                this.fetchThoughts();
                if (IS_HABITS) {
                    if (isMe) {
                        this.fetchHabitsProfileData();
                    } else {
                        this.fetchPublicAchievements(response.id);
                    }
                }
            }
        }).catch((error) => {
            console.log(error);
            if (error?.statusCode === 404) {
                navigation?.goBack();
            }
            this.setState({
                isLoading: false,
            });
        });
    };

    goToConnections = () => {
        const { navigation, user } = this.props;
        const isMe = user.userInView?.id === user.details.id;

        if (isMe) {
            navigation.navigate('Connect', {
                activeTab: PEOPLE_CAROUSEL_TABS.CONNECTIONS,
            });
        }
    };

    goToThought = (content) => {
        const { navigation, route, user } = this.props;
        const { userInView } = route.params;

        navigation.navigate('ViewThought', {
            isMyContent: isMyContent(content, user),
            previousView: 'ViewUser',
            previousViewParams: {
                userInView,
            },
            thought: content,
            thoughtDetails: {},
        });
    };

    goToContent = (content) => {
        const { navigation, user, route } = this.props;
        const { userInView } = route.params;

        navToViewContent(content, user, navigation.navigate, 'ViewUser', {
            userInView,
        });
    };

    goToViewUser = (userId) => {
        const { navigation } = this.props;

        navigation.navigate('ViewUser', {
            userInView: {
                id: userId,
            },
        });
    };

    scrollTop = () => {
        this.flatListRef?.scrollToOffset({ animated: true, offset: 0 });
    };

    toggleAreaOptions = (displayArea) => {
        const area = displayArea || {};
        SheetManager.show('content-options-sheet', {
            payload: {
                contentType: 'area',
                translate: this.translate,
                themeForms: this.themeForms,
                onSelect: (type: IContentSelectionType) => this.onAreaOptionSelect(type, area),
            },
        });
    };

    handleRepostPress = (thought) => {
        this.setState({ repostTarget: thought });
    };

    handleRepostCancel = () => {
        this.setState({ repostTarget: null });
    };

    handleRepostConfirm = (message: string) => {
        const { createThought, user } = this.props;
        const { repostTarget } = this.state;

        if (!repostTarget?.id) {
            return;
        }

        // Hashtags come from the user's own quote only. Carrying the original's tags over would
        // put the reposter's account in feeds they never chose to post into.
        const hashTags = message.match(/#[a-z0-9_]+/g) || [];
        const hashTagsString = [
            ...new Set(hashTags.map((t) => t.replace(/#/g, ''))),
        ].join(',');

        this.setState({ isReposting: true });

        createThought({
            fromUserId: user.details.id,
            // Reposting is a public act by definition — it surfaces the original to the
            // reposter's audience, so a private repost would be a no-op with a side effect.
            isPublic: true,
            message,
            hashTags: hashTagsString,
            repostThoughtId: repostTarget.id,
            isDraft: false,
        })
            .then(() => {
                this.setState({ repostTarget: null });
                showToast.success({
                    text1: this.translate('alertTitles.repostSuccess'),
                    text2: this.translate('alertMessages.repostSuccess'),
                });
            })
            .catch((error: any) => {
                showToast.error({
                    text1: this.translate('alertTitles.backendErrorMessage'),
                    // 400 is the server's "you already reposted this" duplicate guard. The
                    // control is gated on the same rule the server enforces, so a 403 means the
                    // original went non-public between opening the composer and confirming —
                    // distinct, and not something retrying fixes.
                    text2: this.translate(getRepostErrorKey(error?.statusCode)),
                });
            })
            .finally(() => {
                this.setState({ isReposting: false });
            });
    };

    toggleThoughtOptions = (displayThought) => {
        const thought = displayThought || {};
        SheetManager.show('content-options-sheet', {
            payload: {
                contentType: 'thought',
                translate: this.translate,
                themeForms: this.themeForms,
                onSelect: (type: IContentSelectionType) => this.onThoughtOptionSelect(type, thought),
            },
        });
    };

    // TODO: This is so damn ugly. Refactor this!
    createUpdateMomentReaction = (
        momentId: number,
        params: any,
        momentUserId: string,
        reactorUserName: string,
    ) => {
        const { createOrUpdateMomentReaction } = this.props;
        const { userInViewsMoments } = this.state;

        createOrUpdateMomentReaction(momentId, params, momentUserId, reactorUserName).then((reaction) => {
            const modifiedMoments = userInViewsMoments.map((moment) => {
                if (moment.id === momentId) {
                    moment.reaction = reaction;
                }

                return moment;
            });

            this.setState({
                userInViewsMoments: modifiedMoments,
            });
        });
    };

    // TODO: This is so damn ugly. Refactor this!
    createUpdateThoughtReaction = (
        thoughtId: number,
        params: any,
        thoughtUserId: string,
        reactorUserName: string,
    ) => {
        const { createOrUpdateThoughtReaction } = this.props;
        const { userInViewsThoughts } = this.state;

        createOrUpdateThoughtReaction(thoughtId, params, thoughtUserId, reactorUserName).then((reaction) => {
            const modifiedThoughts = userInViewsThoughts.map((thought) => {
                if (thought.id === thoughtId) {
                    thought.reaction = reaction;
                }

                return thought;
            });

            this.setState({
                userInViewsThoughts: modifiedThoughts,
            });
        });
    };

    handleRefresh = () => {
        this.setState({ isLoading: true });
        this.fetchUser();
    };

    handleUserMomentsRefresh = () => {
        const { user } = this.props;

        this.setState({ isRefreshingUserMoments: true });

        return user.userInView ? this.fetchMoments().then(() => {
            this.setState({ isRefreshingUserMoments: false });
        }) : null;
    };

    handleUserThoughtsRefresh = () => {
        const { user } = this.props;

        this.setState({ isRefreshingUserThoughts: true });

        return user.userInView ? this.fetchThoughts().then(() => {
            this.setState({ isRefreshingUserThoughts: false });
        }) : null;
    };

    fetchMoments = () => {
        const { user } = this.props;
        const isMe = user.userInView?.id === user.details.id;

        // TODO: Change this to a service request rather than redux action to prevent altering redux state
        return ReactionsService.searchActiveMoments(
            {
                authorId: user.userInView?.id,
                withUser: true,
                withMedia: true,
                offset: 0,
                // ...content.activeAreasFilters,
                blockedUsers: user.details.blockedUsers,
                shouldHideMatureContent: isMe ? false : user.details.shouldHideMatureContent,
            },
            63, // NOTE: SQL Query includes moment replies, so use (21 * 3) for more results per request
        ).then(({ data }) => {
            // TODO: Store these on userInView? or nearby
            this.setState({
                userInViewsMoments: data?.moments || [],
            });
        });
    };

    fetchThoughts = () => {
        const { user } = this.props;
        const isMe = user.userInView?.id === user.details.id;

        // TODO: Change this to a service request rather than redux action to prevent altering redux state
        return ReactionsService.searchActiveThoughts(
            {
                authorId: user.userInView?.id,
                withUser: true,
                withReplies: true,
                offset: 0,
                // ...content.activeAreasFilters,
                blockedUsers: user.details.blockedUsers,
                shouldHideMatureContent: isMe ? false : user.details.shouldHideMatureContent,
            },
            63, // NOTE: SQL Query includes thought replies, so use (21 * 3) for more results per request
        ).then(({ data }) => {
            // TODO: Store these on userInView? or nearby
            this.setState({
                userInViewsThoughts: data?.thoughts || [],
            });
        });
    };

    fetchHabitsProfileData = () => {
        const { getActivePacts, getUserPacts, getMyAchievements, getActiveStreaks } = this.props;
        return Promise.all([
            getActivePacts(),
            getUserPacts(),
            getMyAchievements(),
            getActiveStreaks(),
        ]).catch((err) => console.log('fetchHabitsProfileData failed:', err));
    };

    // Public achievements are stored in local state rather than Redux because they belong to
    // the viewed user, not the current user — putting them in the global user.achievements slice
    // would clobber the viewer's own claim flow on the dedicated Achievements screen.
    fetchPublicAchievements = (targetUserId: string) => UsersService
        .getPublicUserAchievements(targetUserId)
        .then(({ data }) => {
            this.setState({
                userInViewsAchievements: Array.isArray(data) ? data : [],
            });
        })
        .catch((err) => console.log('fetchPublicAchievements failed:', err));

    handleHabitsRefresh = () => {
        const { user } = this.props;
        const isMe = user.userInView?.id === user.details.id;
        const targetUserId = user.userInView?.id;
        this.setState({ isRefreshingHabitsData: true });
        const refresh = isMe
            ? this.fetchHabitsProfileData()
            : (targetUserId ? this.fetchPublicAchievements(targetUserId) : Promise.resolve());
        refresh.finally(() => {
            this.setState({ isRefreshingHabitsData: false });
        });
    };

    handleEditThought = () => {
        const { navigation } = this.props;

        navigation.navigate('EditThought', {});
    };

    onAreaOptionSelect = (type: IContentSelectionType, area: any) => {
        const { createOrUpdateEventReaction, createOrUpdateSpaceReaction, createOrUpdateMomentReaction, user } = this.props;

        if (type === 'getDirections') {
            getDirections({
                latitude: area.latitude,
                longitude: area.longitude,
                title: area.notificationMsg,
            });
        } else {
            handleAreaReaction(area, type, {
                user,
                createOrUpdateEventReaction,
                createOrUpdateMomentReaction,
                createOrUpdateSpaceReaction,
                translate: this.translate,
            });
        }
    };

    onThoughtOptionSelect = (type: IContentSelectionType, thought: any) => {
        const { createOrUpdateThoughtReaction, user } = this.props;

        handleThoughtReaction(thought, type, {
            user,
            createOrUpdateThoughtReaction,
            translate: this.translate,
        });
    };

    onProfilePicturePress = (selectedUser) => {
        if (!selectedUser?.id) {
            return;
        }
        this.setState({
            fullScreenImageUri: getUserImageUri({ details: selectedUser }, fullSizeImagePx),
        });
    };

    onCloseFullScreenImage = () => {
        this.setState({ fullScreenImageUri: null });
    };

    onBlockUser = (context, selectedUser) => {
        this.setState({
            confirmModalText: this.translate('modals.confirmModal.blockUser', { userName: selectedUser.userName }),
            activeConfirmModal: 'block-user',
        });
    };

    onConnectionRequest = (context, selectedUser) => {
        if (selectedUser.isNotConnected) {
            this.setState({
                confirmModalText: this.translate('modals.confirmModal.connect', { userName: selectedUser.userName }),
                activeConfirmModal: 'send-connection-request',
            });
        } else {
            this.setState({
                confirmModalText: this.translate('modals.confirmModal.unconnect', { userName: selectedUser.userName }),
                activeConfirmModal: 'remove-connection-request',
            });
        }
    };

    onAcceptConnectionRequest = (selectedUser) => {
        const { updateUserConnection, updateUserInView, user } = this.props;
        if (this.isAcceptingConnection) {
            return Promise.resolve();
        }
        this.isAcceptingConnection = true;

        return updateUserConnection({
            connection: {
                otherUserId: selectedUser.id,
                requestStatus: UserConnectionTypes.COMPLETE,
            },
            user: user.details,
        }).then(() => {
            updateUserInView({
                isNotConnected: false,
                isPendingConnection: false,
                hasIncomingConnectionRequest: false,
            });
            showToast.success({
                text1: this.translate('alertTitles.connectionAccepted'),
            });

            // Same engagement-anchored soft-ask as accepting from the Notifications list
            permissions.requestIfAppropriate('notifications', {
                trigger: 'firstConnectionAccepted',
            });
        }).catch((error) => {
            showToast.error(getConnectAnswerErrorToast(error, this.translate));
        }).finally(() => {
            this.isAcceptingConnection = false;
        });
    };

    onMessageUser = (context, selectedUser) => {
        // TODO: Update DirectMessage to support messaging non-connected users
        const { navigation } = this.props;
        navigation.navigate('DirectMessage', {
            connectionDetails: {
                id: selectedUser.id,
                userName: selectedUser.userName,
            },
        });
    };

    onReportUser = (context, selectedUser) => {
        this.setState({
            confirmModalText: this.translate('modals.confirmModal.reportUser', { userName: selectedUser.userName }),
            activeConfirmModal: 'report-user',
        });
    };

    onCancelConfirmModal = () => {
        this.setState({
            activeConfirmModal: '',
        });
    };

    onAcceptConfirmModal = () => {
        const { activeConfirmModal } = this.state;
        const { blockUser, navigation, updateUserConnection, createUserConnection, user, updateUserInView } = this.props;

        this.setState({ isConfirmProcessing: true });

        const resetProcessing = () => {
            this.setState({ isConfirmProcessing: false, activeConfirmModal: '' });
        };

        const showNotSaved = () => {
            showToast.error({
                text1: this.translate('alertTitles.backendErrorMessage'),
                text2: this.translate('alertMessages.backendErrorMessage'),
            });
        };

        // Friends with Habits has no Areas screen, and navigating to a missing screen does nothing.
        const leaveProfile = () => {
            if (getConfig().featureFlags?.[FeatureFlags.ENABLE_AREAS] === true) {
                navigation.navigate('Areas');
            } else if (navigation.isFocused()) {
                // goBack closes the top screen, which is another one if a push was opened meanwhile.
                navigation.goBack();
            }
        };

        // Both answers wait for the server: someone who reads "blocked" stops looking out for that person.
        if (activeConfirmModal === 'report-user') {
            UsersService.report(user?.userInView.id).then(() => {
                showToast.success({
                    text1: this.translate('alertTitles.userReportSent'),
                });
            }).catch(showNotSaved).finally(resetProcessing);
        } else if (activeConfirmModal === 'block-user') {
            blockUser(user.userInView?.id, user.details.blockedUsers).then(() => {
                showToast.success({
                    text1: this.translate('alertTitles.userBlocked'),
                });
                leaveProfile();
            }).catch(showNotSaved).finally(resetProcessing);
        } else if (activeConfirmModal === 'send-connection-request') {
            createUserConnection({
                requestingUserId: user.details.id,
                requestingUserFirstName: user.details.firstName,
                requestingUserLastName: user.details.lastName,
                requestingUserEmail: user.details.email,
                acceptingUserId: user?.userInView.id,
                acceptingUserPhoneNumber: user?.userInView.phoneNumber,
                acceptingUserEmail: user?.userInView.email,
            }, {
                userName: user?.details?.userName,
            }).then(() => {
                updateUserInView({
                    isPendingConnection: true,
                });
            }).catch((error) => {
                showToast.error(getConnectRequestErrorToast(error, this.translate));
            }).finally(() => {
                resetProcessing();
            });
        } else if (activeConfirmModal === 'remove-connection-request') {
            updateUserConnection({
                connection: {
                    isConnectionBroken: true,
                    otherUserId: user.userInView?.id,
                },
                user: user.details,
            }).then(() => {
                showToast.success({
                    text1: this.translate('alertTitles.connectionRemoved'),
                });
                leaveProfile();
            }).catch(showNotSaved).finally(resetProcessing);
        } else {
            resetProcessing();
        }
    };

    // NOTE: Tab switches deliberately do NOT reset scroll position. CollapsibleHeaderTabView
    // keeps every tab aligned with the header, so resetting here would fight that sync and
    // yank the header back open on each swipe.
    onTabSelect = (index: number) => {
        this.setState({
            activeTabIndex: index,
        });
    };

    handleTabContainerLayout = (e) => {
        if (this.state.isTabViewLaidOut) {
            return;
        }
        const { width, height } = e.nativeEvent.layout;
        if (width > 0 && height > 0) {
            this.setState({ isTabViewLaidOut: true });
        }
    };

    // The collapsible part of the screen: everything above the tab bar.
    renderProfileHeader = () => {
        const { habits, navigation, user } = this.props;
        const isMe = user.userInView?.id === user.details.id;

        return (
            <>
                <UserDisplayHeader
                    goToConnections={this.goToConnections}
                    navigation={navigation}
                    isDarkMode={isDarkTheme(user.settings?.mobileThemeName)}
                    onProfilePicturePress={this.onProfilePicturePress}
                    onAcceptConnectionRequest={this.onAcceptConnectionRequest}
                    onBlockUser={this.onBlockUser}
                    onConnectionRequest={this.onConnectionRequest}
                    onMessageUser={this.onMessageUser}
                    onReportUser={this.onReportUser}
                    themeForms={this.themeForms}
                    themeUser={this.themeUser}
                    themeHabits={this.themeHabits}
                    translate={this.translate}
                    user={user}
                    userInView={user.userInView || {}}
                    activeStreaks={habits?.activeStreaks || []}
                />
                {
                    isMe &&
                    <ProfileCompletionLink
                        navigation={navigation}
                        translate={this.translate as any}
                        user={user}
                        themeName={user.settings?.mobileThemeName}
                    />
                }
            </>
        );
    };

    renderTabBar = props => {
        return (
            <TabBar
                {...props}
                indicatorStyle={this.themeMenu.styles.tabFocusedIndicator}
                style={this.themeMenu.styles.tabBar}
                renderLabel={this.renderTabLabel}
            />
        );
    };

    renderTabLabel = ({ route, focused }) => {
        return (
            <Text style={focused ? this.themeMenu.styles.tabTextFocused : this.themeMenu.styles.tabText}>
                {route.title}
            </Text>
        );
    };

    // Scroll wiring a scene must forward for the collapsible header to track it.
    // Empty when the scene renders outside CollapsibleHeaderTabView.
    getCollapsibleScrollProps = (collapsible?: ICollapsibleSceneProps) => (collapsible ? {
        ref: collapsible.registerRef,
        onScroll: collapsible.onScroll,
        onScrollEndDrag: collapsible.onScrollEndDrag,
        onMomentumScrollEnd: collapsible.onMomentumScrollEnd,
        onContentSizeChange: collapsible.onContentSizeChange,
        scrollEventThrottle: collapsible.scrollEventThrottle,
        scrollIndicatorInsets: collapsible.scrollIndicatorInsets,
    } : {});

    renderThoughtsScene = (emptyMessageKey: string, collapsible?: ICollapsibleSceneProps) => {
        const { isRefreshingUserMedia, userInViewsThoughts } = this.state;
        const { content, user } = this.props;
        const fetchMedia = () => {};
        const noop = () => {};
        return (
            <AreaCarousel
                activeData={userInViewsThoughts}
                collapsible={collapsible}
                content={content}
                inspectContent={this.goToContent}
                isLoading={isRefreshingUserMedia}
                fetchMedia={fetchMedia}
                goToViewMap={noop}
                goToViewUser={this.goToViewUser}
                toggleAreaOptions={noop}
                toggleThoughtOptions={this.toggleThoughtOptions}
                onRepostPress={this.handleRepostPress}
                translate={this.translate}
                containerRef={(component) => { this.carouselThoughtsRef = component; }}
                handleRefresh={this.handleUserThoughtsRefresh}
                onEndReached={noop} // TODO
                updateEventReaction={noop}
                updateMomentReaction={noop}
                updateSpaceReaction={noop}
                updateThoughtReaction={this.createUpdateThoughtReaction}
                emptyListMessage={this.translate(emptyMessageKey)}
                renderHeader={() => null}
                renderLoader={() => <LottieLoader id={this.loaderId} theme={this.themeLoader} />}
                user={user}
                rootStyles={this.theme.styles}
            />
        );
    };

    renderEmptyPacts = () => (
        <View style={this.themeHabits.styles.emptyStateContainer}>
            <HabitGlyph name="handshake" size={32} color={this.themeHabits.colors.brand} />
            <Text style={this.themeHabits.styles.emptyStateSubtitle}>
                {this.translate('user.profile.text.noMePacts')}
            </Text>
        </View>
    );

    renderEmptyAchievements = () => {
        const { user } = this.props;
        const isMe = user.userInView?.id === user.details.id;
        const messageKey = isMe ? 'user.profile.text.noMeAchievements' : 'user.profile.text.noAchievements';
        return (
            <View style={this.themeHabits.styles.emptyStateContainer}>
                <HabitGlyph name="trophy" size={32} color={this.themeHabits.colors.brand} />
                <Text style={this.themeHabits.styles.emptyStateSubtitle}>
                    {this.translate(messageKey)}
                </Text>
                {/* "Keep building habits to unlock rewards" names no reward; the collection shows all of them. */}
                {isMe && (
                    <Pressable
                        accessibilityRole="button"
                        onPress={this.goToAchievements}
                        style={this.themeHabits.styles.emptyStateActionButton}
                    >
                        <Text style={this.themeHabits.styles.emptyStateActionLabel}>
                            {this.translate('pages.achievements.buttons.viewCollection')}
                        </Text>
                    </Pressable>
                )}
            </View>
        );
    };

    renderPactItem = ({ item }: { item: IPact }) => {
        const { navigation, user } = this.props;
        const currentUserId = user.details?.id || '';
        return (
            <PactCard
                pact={item}
                currentUserId={currentUserId}
                onPress={() => navigation.navigate('PactDetail', { pactId: item.id })}
                themeHabits={this.themeHabits}
                translate={this.translate}
            />
        );
    };

    // Opens the badge's detail screen. For self it reads the Redux achievements and can
    // claim; for another user the rows the public endpoint returned travel with the route
    // (`ownerAchievements`), which is also what marks the screen read-only.
    onPressProfileBadge = (badge: IAchievementBadge) => {
        const { navigation, user } = this.props;
        const isMe = user.userInView?.id === user.details.id;

        navigation.navigate('AchievementClaim', {
            userAchievement: badge.userAchievement,
            isClaiming: false,
            ...(isMe ? {} : { ownerAchievements: this.state.userInViewsAchievements }),
        });
    };

    goToAchievements = () => {
        this.props.navigation.navigate('Achievements');
    };

    // The achievements tab is a badge grid whose columns follow the screen, the same way
    // the Achievements screen's do. Read when the tab renders rather than once at import,
    // so a fold, a rotation or split-screen is picked up on the next render.
    getAchievementGrid = () => {
        const { width } = Dimensions.get('window');
        const columns = getBadgeGridColumns(width);

        return { columns, cardWidth: getBadgeGridCardWidth(width, columns) };
    };

    renderAchievementItem = ({ item }: { item: IShowcaseItem }) => {
        const { columns, cardWidth } = this.getAchievementGrid();

        return (
            <AchievementShowcaseItem
                item={item}
                columns={columns}
                cardWidth={cardWidth}
                onPressBadge={this.onPressProfileBadge}
                onPressCollection={this.goToAchievements}
                themeAchievements={this.themeAchievements}
                translate={this.translate as (key: string, params?: any) => string}
            />
        );
    };

    renderHabitsPactsScene = (collapsible?: ICollapsibleSceneProps) => {
        const { habits } = this.props;
        const { isRefreshingHabitsData } = this.state;
        const ListComponent: any = collapsible?.ScrollComponent || FlatList;
        // Show active pacts first, then completed pacts beneath. Filter out other lifecycle states
        // (pending, abandoned, expired) — those belong on the habits dashboard's "All" segment,
        // which is what the dedicated PactsList screen became.
        const allPacts = habits.pacts || [];
        const activePacts = allPacts.filter((p) => p.status === 'active');
        const completedPacts = allPacts.filter((p) => p.status === 'completed');
        const data: IPact[] = [...activePacts, ...completedPacts];
        return (
            <ListComponent
                data={data}
                keyExtractor={(item: IPact) => item.id}
                renderItem={this.renderPactItem}
                refreshControl={
                    <RefreshControl
                        refreshing={isRefreshingHabitsData}
                        onRefresh={this.handleHabitsRefresh}
                        progressViewOffset={collapsible?.progressViewOffset}
                    />
                }
                ListEmptyComponent={this.renderEmptyPacts}
                contentContainerStyle={[HABITS_TAB_LIST_CONTENT_STYLE, collapsible?.contentContainerStyle]}
                {...this.getCollapsibleScrollProps(collapsible)}
            />
        );
    };

    renderHabitsAchievementsScene = (collapsible?: ICollapsibleSceneProps) => {
        const { user } = this.props;
        const { isRefreshingHabitsData, userInViewsAchievements } = this.state;
        const isMe = user.userInView?.id === user.details.id;
        // Self uses the Redux user.achievements slice (already loaded by the dedicated Achievements
        // screen and refreshed via fetchHabitsProfileData); other users use the public endpoint
        // result kept in local state so the viewer's Redux slice stays clean for their claim flow.
        const achievements = isMe
            ? Object.values(user.achievements || {})
            : userInViewsAchievements;
        // A grid drawn as rows, so the tab's scroll component can stay a plain list.
        const items = buildShowcaseItems({
            userAchievements: achievements,
            columns: this.getAchievementGrid().columns,
            translate: this.translate as (key: string, params?: any) => string,
            showCollectionLink: isMe,
        });
        const ListComponent: any = collapsible?.ScrollComponent || FlatList;
        return (
            <ListComponent
                data={items}
                keyExtractor={(item: IShowcaseItem) => item.key}
                renderItem={this.renderAchievementItem}
                refreshControl={
                    <RefreshControl
                        refreshing={isRefreshingHabitsData}
                        onRefresh={this.handleHabitsRefresh}
                        progressViewOffset={collapsible?.progressViewOffset}
                    />
                }
                ListEmptyComponent={this.renderEmptyAchievements}
                contentContainerStyle={[HABITS_TAB_LIST_CONTENT_STYLE, collapsible?.contentContainerStyle]}
                {...this.getCollapsibleScrollProps(collapsible)}
            />
        );
    };

    renderSceneMap = ({ route, collapsible }: { route: any; collapsible: ICollapsibleSceneProps }) => {
        const { isRefreshingUserMedia, userInViewsMoments } = this.state;
        const {
            content,
            user,
        } = this.props;
        const isMe = user.userInView?.id === user.details.id;

        // TODO: Fetch missing media
        const fetchMedia = () => {};
        const noop = () => {};

        switch (route.key) {
            case PROFILE_CAROUSEL_TABS.MOMENTS:
                return (
                    <AreaCarousel
                        activeData={userInViewsMoments}
                        collapsible={collapsible}
                        content={content}
                        inspectContent={this.goToContent}
                        isLoading={isRefreshingUserMedia}
                        fetchMedia={fetchMedia}
                        goToViewMap={noop}
                        goToViewUser={this.goToViewUser}
                        toggleAreaOptions={this.toggleAreaOptions}
                        toggleThoughtOptions={noop}
                        translate={this.translate}
                        containerRef={(component) => { this.carouselMomentsRef = component; }}
                        handleRefresh={this.handleUserMomentsRefresh}
                        onEndReached={noop} // TODO
                        updateEventReaction={noop}
                        updateMomentReaction={this.createUpdateMomentReaction}
                        updateSpaceReaction={noop}
                        updateThoughtReaction={noop}
                        emptyListMessage={this.translate(isMe ? 'user.profile.text.noMeMoments' : 'user.profile.text.noMoments')}
                        renderHeader={() => null}
                        renderLoader={() => <LottieLoader id={this.loaderId} theme={this.themeLoader} />}
                        user={user}
                        rootStyles={this.theme.styles}
                    />
                );
            case PROFILE_CAROUSEL_TABS.THOUGHTS:
                return this.renderThoughtsScene(
                    isMe ? 'user.profile.text.noMeThoughts' : 'user.profile.text.noThoughts',
                    collapsible,
                );
            case PROFILE_CAROUSEL_TABS.GOALS:
                // HABITS reuses the thoughts data path; backend filters to habits-tagged thoughts.
                return this.renderThoughtsScene(
                    isMe ? 'user.profile.text.noMeGoals' : 'user.profile.text.noGoals',
                    collapsible,
                );
            case PROFILE_CAROUSEL_TABS.PACTS:
                return this.renderHabitsPactsScene(collapsible);
            case PROFILE_CAROUSEL_TABS.ACHIEVEMENTS:
                return this.renderHabitsAchievementsScene(collapsible);
            default:
                return null;
        }
    };

    render() {
        const { navigation, user } = this.props;
        const {
            activeTabIndex,
            activeConfirmModal,
            confirmModalText,
            fullScreenImageUri,
            isConfirmProcessing,
            isLoading,
            isReposting,
            isTabViewLaidOut,
            repostTarget,
            tabRoutes,
        } = this.state;

        return (
            <>
                <BaseStatusBar therrThemeName={this.props.user.settings?.mobileThemeName}/>
                <SafeAreaView edges={[]}  style={this.theme.styles.safeAreaView}>
                    {
                        isLoading ?
                            <LottieLoader id="therr-black-rolling" theme={this.themeLoader} /> :
                            <View style={this.themeUser.styles.container}>
                                <CollapsibleHeaderTabView
                                    lazy
                                    lazyPreloadDistance={0}
                                    headerStyle={this.themeUser.styles.profileHeaderCollapsible}
                                    listBottomInset={buttonMenuHeight}
                                    listTopInset={HABITS_TAB_LIST_TOP_INSET}
                                    navigationState={{
                                        index: activeTabIndex,
                                        routes: tabRoutes,
                                    }}
                                    onIndexChange={this.onTabSelect}
                                    onLayout={this.handleTabContainerLayout}
                                    renderHeader={this.renderProfileHeader}
                                    renderTabBar={this.renderTabBar}
                                    renderScene={this.renderSceneMap}
                                    renderLazyPlaceholder={() => (
                                        <View style={this.theme.styles.sectionContainer}>
                                            <LazyPlaceholder lines={[undefined, undefined]} />
                                            <LazyPlaceholder lines={[undefined, undefined]} />
                                            <LazyPlaceholder lines={[undefined, undefined]} />
                                            <LazyPlaceholder lines={[undefined, undefined]} />
                                            <LazyPlaceholder lines={[undefined, undefined]} />
                                            <LazyPlaceholder lines={[undefined, undefined]} />
                                            <LazyPlaceholder lines={[undefined, undefined]} />
                                            <LazyPlaceholder lines={[undefined, undefined]} />
                                        </View>
                                    )}
                                    initialLayout={{ width: viewportWidth }}
                                    style={this.theme.styles.tabviewContainer}
                                />
                                {!isTabViewLaidOut && <TabViewLoadingOverlay color={this.theme.colors.textWhite} />}
                            </View>
                    }
                </SafeAreaView>
                {
                    user.userInView?.id === user.details.id &&
                        <FAB
                            icon={renderComposerIcon}
                            style={this.themeButtons.styles.addAThought}
                            variant="secondary"
                            size="small"
                            onPress={this.handleEditThought}
                        />
                }
                <ConfirmModal
                    isConfirming={isConfirmProcessing}
                    isDismissable={!isConfirmProcessing}
                    isVisible={!!activeConfirmModal}
                    onCancel={this.onCancelConfirmModal}
                    onConfirm={this.onAcceptConfirmModal}
                    text={confirmModalText}
                    translate={this.translate}
                    width={activeConfirmModal === 'remove-connection-request' ? '70%' : '60%'}
                    theme={this.theme}
                    themeButtons={this.themeButtons}
                    themeModal={this.themeConfirmModal}
                />
                <RepostModal
                    isVisible={!!repostTarget}
                    isSubmitting={isReposting}
                    onCancel={this.handleRepostCancel}
                    onConfirm={this.handleRepostConfirm}
                    thought={repostTarget}
                    translate={this.translate}
                    themeButtons={this.themeButtons}
                />
                <FullScreenImageModal
                    imageUri={fullScreenImageUri}
                    onRequestClose={this.onCloseFullScreenImage}
                    accessibilityLabel={this.translate('modals.fullScreenImage.profilePictureLabel', {
                        userName: user.userInView?.userName || '',
                    })}
                    closeLabel={this.translate('modals.fullScreenImage.close', {})}
                />
                <MainButtonMenu
                    activeRoute="ViewUser"
                    navigation={navigation}
                    onActionButtonPress={this.handleRefresh}
                    translate={this.translate}
                    user={user}
                    themeMenu={this.themeMenu}
                />
            </>
        );
    }
}

export default connect(mapStateToProps, mapDispatchToProps)(ViewUser);
