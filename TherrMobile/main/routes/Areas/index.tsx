import React from 'react';
import { Dimensions, Platform, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { FAB } from 'react-native-paper';
import 'react-native-gesture-handler';
import { connect } from 'react-redux';
import { bindActionCreators } from 'redux';
import { ContentActions } from 'therr-react/redux/actions';
import {
    IAreaType,
    IContentState,
    ILocationState,
    IMapState,
    IUserState,
} from 'therr-react/types';
import { TabBar, TabView } from 'react-native-tab-view';
import { IUIState } from '../../types/redux/ui';
import { buildStyles } from '../../styles';
import { buildStyles as buildAreaStyles } from '../../styles/user-content/areas';
import { buildStyles as buildButtonsStyles } from '../../styles/buttons';
import { buildStyles as buildLoaderStyles } from '../../styles/loaders';
import { buildStyles as buildDisclosureStyles } from '../../styles/modal/locationDisclosure';
import { buildStyles as buildMenuStyles } from '../../styles/navigation/buttonMenu';
import { buildStyles as buildFormStyles } from '../../styles/forms';
import translator from '../../utilities/translator';
import { hasBypassedInterestsRedirect } from '../../utilities/interestsRedirectGuard';
import { loadUserInterests } from '../../utilities/loadInterests';
import MainButtonMenu from '../../components/ButtonMenu/MainButtonMenu';
import BaseStatusBar from '../../components/BaseStatusBar';
import { SheetManager } from 'react-native-actions-sheet';
import { IContentSelectionType } from '../../components/ActionSheet/ContentOptionsSheet';
import LottieLoader, { ILottieId } from '../../components/LottieLoader';
import getActiveCarouselData from '../../utilities/getActiveCarouselData';
import LocationActions from '../../redux/actions/LocationActions';
import { CAROUSEL_TABS } from '../../constants';
import { handleAreaReaction, handleThoughtReaction, loadMorePosts, navToViewContent } from '../../utilities/postViewHelpers';
import getDirections from '../../utilities/getDirections';
import { SELECT_ALL } from '../../utilities/categories';
import { createFeedOrderKey } from '../../utilities/feedRanking';
import LazyPlaceholder from '../../components/LazyPlaceholder';
import TabViewLoadingOverlay from '../../components/TabViewLoadingOverlay';
import AreaCarousel from './AreaCarousel';
import TherrIcon from '../../components/TherrIcon';
import IncompleteProfileBanner from '../../components/IncompleteProfileBanner';
import requestLocationServiceActivation from '../../utilities/requestLocationServiceActivation';
import { isLocationPermissionGranted } from '../../utilities/requestOSPermissions';
import LocationUseDisclosureModal from '../../components/Modals/LocationUseDisclosureModal';
import RepostModal from '../../components/Modals/RepostModal';
import { showToast } from '../../utilities/toasts';
import getRepostErrorKey from '../../utilities/repostErrors';
import { isUserAuthenticated } from '../../utilities/authUtils';
import { hasUsableCoords } from '../../utilities/coordinates';
import UsersActions from '../../redux/actions/UsersActions';

const { width: viewportWidth } = Dimensions.get('window');

const renderIdeaIcon = (props: { size: number; color: string }) => (
    <TherrIcon name="idea" size={props.size} color={props.color} />
);
const renderPlusIcon = (props: { size: number; color: string }) => (
    <TherrIcon name="plus" size={props.size} color={props.color} />
);
const renderMinusIcon = (props: { size: number; color: string }) => (
    <TherrIcon name="minus" size={props.size} color={props.color} />
);
const renderMapMarkerPlusIcon = (props: { size: number; color: string }) => (
    <TherrIcon name="map-marker-plus" size={props.size} color={props.color} />
);

const tabMap = {
    0: CAROUSEL_TABS.DISCOVERIES,
    1: CAROUSEL_TABS.EVENTS,
    // 2: CAROUSEL_TABS.THOUGHTS,
    // 3: CAROUSEL_TABS.NEWS,
};

const defaultActiveTab = tabMap[0];

function getRandomLoaderId(): ILottieId {
    const options: ILottieId[] = ['donut', 'earth', 'taco', 'shopping', 'happy-swing', 'karaoke', 'yellow-car', 'zeppelin', 'therr-black-rolling'];
    const selected = Math.floor(Math.random() * options.length);
    return options[selected] as ILottieId;
}

interface IAreasDispatchProps {
    searchActiveEvents: Function;
    updateActiveEventsStream: Function;
    createOrUpdateEventReaction: Function;

    searchActiveMoments: Function;
    updateActiveMomentsStream: Function;
    createOrUpdateMomentReaction: Function;

    searchActiveSpaces: Function;
    updateActiveSpacesStream: Function;
    createOrUpdateSpaceReaction: Function;

    searchActiveThoughts: Function;
    updateActiveThoughtsStream: Function;
    createOrUpdateThoughtReaction: Function;
    createThought: Function;

    updateLocationDisclosure: Function;
    updateLocationPermissions: Function;
    updateGpsStatus: Function;
    updateTour: Function;

    logout: Function;
}

interface IStoreProps extends IAreasDispatchProps {
    content: IContentState;
    location: ILocationState;
    user: IUserState;
    filtersCategory: IMapState['filtersCategory'];
    isLoadingActiveMoments: IUIState['isLoadingActiveMoments'];
    isLoadingActiveThoughts: IUIState['isLoadingActiveThoughts'];
    isLoadingActiveEvents: IUIState['isLoadingActiveEvents'];
}

// Regular component props
export interface IAreasProps extends IStoreProps {
    navigation: any;
}

interface IAreasState {
    activeTabIndex: number;
    areCreateActionsVisible: boolean;
    isLoadingMoments: boolean;
    isLoadingSpaces: boolean;
    isLoadingThoughts: boolean;
    isLoadingEvents: boolean;
    isLocationUseDisclosureModalVisible: boolean;
    isTabViewLaidOut: boolean;
    locationDisclosureAreaType: IAreaType;
    // The thought the repost composer is open for (null when closed).
    repostTarget: any;
    isReposting: boolean;
    tabRoutes: { key: string; title: string }[]
}

// Narrowed from whole-slice subscriptions (content/location/map/user/userConnections/ui)
// to only the fields Areas actually reads. Prior shape caused 88% of re-renders to be
// props-driven — every socket presence ping, loading-flag toggle, and map pan dispatched
// a new object into Areas' props and cascaded through the TabView/AreaCarousel subtree.
// `userConnections` was declared but never consumed; dropped entirely.
const mapStateToProps = (state: any) => ({
    content: state.content,
    location: state.location,
    user: state.user,
    filtersCategory: state.map.filtersCategory,
    isLoadingActiveMoments: state.ui.isLoadingActiveMoments,
    isLoadingActiveThoughts: state.ui.isLoadingActiveThoughts,
    isLoadingActiveEvents: state.ui.isLoadingActiveEvents,
});

const mapDispatchToProps = (dispatch: any) =>
    bindActionCreators(
        {
            searchActiveEvents: ContentActions.searchActiveEvents,
            updateActiveEventsStream: ContentActions.updateActiveEventsStream,
            createOrUpdateEventReaction: ContentActions.createOrUpdateEventReaction,

            searchActiveMoments: ContentActions.searchActiveMoments,
            updateActiveMomentsStream: ContentActions.updateActiveMomentsStream,
            createOrUpdateMomentReaction: ContentActions.createOrUpdateMomentReaction,

            searchActiveSpaces: ContentActions.searchActiveSpaces,
            updateActiveSpacesStream: ContentActions.updateActiveSpacesStream,
            createOrUpdateSpaceReaction: ContentActions.createOrUpdateSpaceReaction,

            searchActiveThoughts: ContentActions.searchActiveThoughts,
            updateActiveThoughtsStream: ContentActions.updateActiveThoughtsStream,
            createOrUpdateThoughtReaction: ContentActions.createOrUpdateThoughtReaction,

            updateGpsStatus: LocationActions.updateGpsStatus,
            updateLocationDisclosure: LocationActions.updateLocationDisclosure,
            updateLocationPermissions: LocationActions.updateLocationPermissions,

            updateTour: UsersActions.updateTour,
            createThought: UsersActions.createThought,
        },
        dispatch
    );

class Areas extends React.PureComponent<IAreasProps, IAreasState> {
    static whyDidYouRender = true;

    private carouselDiscoveriesRef;
    private carouselEventsRef;
    private carouselNewsRef;
    private carouselThoughtsRef;
    private translate: Function;
    private loaderId: ILottieId;
    // Hold the ranked tabs' rendered order still while they page — see getRankedFeedOrderKey.
    private discoveriesOrderKey = createFeedOrderKey();
    private thoughtsOrderKey = createFeedOrderKey();
    private loadMomentsTimeoutId: any;
    private loadThoughtsTimeoutId: any;
    private loadEventsTimeoutId: any;
    private theme = buildStyles();
    private themeAreas = buildAreaStyles();
    private themeButtons = buildButtonsStyles();
    private themeLoader = buildLoaderStyles();
    private themeDisclosure = buildDisclosureStyles();
    private themeForms = buildFormStyles();
    private themeMenu = buildMenuStyles();

    constructor(props) {
        super(props);

        this.translate = (key: string, params: any) =>
            translator(props.user.settings?.locale || 'en-us', key, params);

        this.state = {
            areCreateActionsVisible: false,
            activeTabIndex: 0,
            isLoadingMoments: false,
            isLoadingSpaces: false,
            isLoadingThoughts: false,
            isLoadingEvents: false,
            isLocationUseDisclosureModalVisible: false,
            isTabViewLaidOut: false,
            locationDisclosureAreaType: 'moments',
            repostTarget: null,
            isReposting: false,
            tabRoutes: [
                { key: CAROUSEL_TABS.DISCOVERIES, title: this.translate('menus.headerTabs.discoveries') },
                { key: CAROUSEL_TABS.EVENTS, title: this.translate('menus.headerTabs.events') },
                // { key: CAROUSEL_TABS.THOUGHTS, title: this.translate('menus.headerTabs.thoughts') },
                // { key: CAROUSEL_TABS.NEWS, title: this.translate('menus.headerTabs.news') },
            ],
        };

        this.theme = buildStyles(props.user.settings?.mobileThemeName);
        this.themeAreas = buildAreaStyles(props.user.settings?.mobileThemeName);
        this.themeButtons = buildButtonsStyles(props.user.settings?.mobileThemeName);
        this.themeLoader = buildLoaderStyles(props.user.settings?.mobileThemeName);
        this.themeDisclosure = buildDisclosureStyles(props.user.settings?.mobileThemeName);
        this.themeForms = buildFormStyles(props.user.settings?.mobileThemeName);
        this.themeMenu = buildMenuStyles(props.user.settings?.mobileThemeName);
        this.loaderId = getRandomLoaderId();
    }

    componentDidMount() {
        const { content, navigation, updateTour, user } = this.props;

        navigation.setOptions({
            title: this.translate('pages.myDrafts.headerTitle'),
        });

        if (isUserAuthenticated(user) && !hasBypassedInterestsRedirect()) {
            loadUserInterests().then((userInterests) => {
                if (!userInterests.length && !hasBypassedInterestsRedirect()) {
                    updateTour({
                        isTouring: false,
                        isNavigationTouring: false,
                    }, user?.details.id);
                    navigation.navigate('ManagePreferences');
                }
            }).catch((err) => {
                // Not knowing is no reason to ask for them again
                console.log(err);
            });
        }

        const activeData = getActiveCarouselData({
            activeTab: defaultActiveTab,
            content,
            isForBookmarks: false,
            shouldIncludeEvents: true,
            shouldIncludeThoughts: true,
            shouldIncludeMoments: true,
            shouldIncludeSpaces: true,
            translate: this.translate,
        }, 'createdAt');
        if (!activeData?.length || activeData.length < 21) {
            this.handleRefresh();
        }
    }

    componentWillUnmount() {
        clearTimeout(this.loadMomentsTimeoutId);
        clearTimeout(this.loadThoughtsTimeoutId);
        clearTimeout(this.loadEventsTimeoutId);
    }

    getEmptyListMessage = (activeTab) => {
        if (activeTab === CAROUSEL_TABS.DISCOVERIES) {
            return this.translate('pages.areas.noSocialAreasFound');
        }
        if (activeTab === CAROUSEL_TABS.THOUGHTS) {
            return this.translate('pages.areas.noThoughtsFound');
        }

        if (activeTab === CAROUSEL_TABS.NEWS) {
            return this.translate('pages.areas.noNewsAreasFound');
        }

        // CAROUSEL_TABS.EVENTS
        return this.translate('pages.areas.noEventsAreasFound');
    };

    goToMap = () => {
        const { navigation } = this.props;
        navigation.navigate('Map', {
            shouldShowPreview: false,
        });
    };

    goToContent = (content) => {
        const { navigation, user } = this.props;

        navToViewContent(content, user, navigation.navigate);
    };

    goToViewMap = (lat, long) => {
        const { navigation } = this.props;

        navigation.replace('Map', {
            latitude: lat,
            longitude: long,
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

    handleCreate = () => {
        this.setState({
            areCreateActionsVisible: !this.state.areCreateActionsVisible,
        });
    };

    handleEditThought = () => {
        const { navigation } = this.props;

        navigation.navigate('EditThought', {});
    };

    handleCreateEvent = () => {
        return this.handleCreateArea('events');
    };

    handleCreateMoment = () => {
        return this.handleCreateArea('moments');
    };

    handleCreateArea = (areaType: IAreaType) => {
        const { location, navigation, updateLocationDisclosure, updateGpsStatus } = this.props;

        this.setState({
            locationDisclosureAreaType: areaType,
        });

        if (!hasUsableCoords(location?.user)) {
            navigation.navigate('Map', {
                shouldInitiateLocation: true,
                shouldShowPreview: false,
            });
            return;
        }
        // NOTE: This logic is re-used in the Map/index.tsx file
        // We may want to find a better way rather than copy/paste to keep things in sync
        requestLocationServiceActivation({
            isGpsEnabled: location?.settings?.isGpsEnabled,
            translate: this.translate,
            shouldIgnoreRequirement: false,
        }).then((response: any) => {
            if (response?.status || Platform.OS === 'ios') {
                if (response?.alreadyEnabled && isLocationPermissionGranted(location.permissions)) {
                    // Ensure that the user sees location disclosure even if gps is already enabled (otherwise requestOSMapPermissions will handle it)
                    if (!location?.settings?.isLocationDislosureComplete) {
                        this.setState({
                            isLocationUseDisclosureModalVisible: true,
                        });
                        return true;
                    } else {
                        return false;
                    }
                }

                updateLocationDisclosure(true);
                updateGpsStatus(response?.status || 'enabled');

                return false;
            }

            return Promise.resolve(false);
        }).then((shouldAbort) => {
            if (shouldAbort) {
                return;
            }

            if (location?.settings?.isGpsEnabled && hasUsableCoords(location?.user)) {
                navigation.reset({
                    index: 1,
                    routes: [
                        {
                            name: 'Areas',
                            params: {
                                latitude: location?.user?.latitude,
                                longitude: location?.user?.longitude,
                            },
                        },
                        {
                            name: areaType === 'events' ? 'EditEvent' : 'EditMoment',
                            params: {
                                latitude: location?.user?.latitude,
                                longitude: location?.user?.longitude,
                                imageDetails: {},
                                // nearbySpaces,
                                area: {},
                            },
                        },
                    ],
                });
            }
        });
    };

    handleLocationDisclosureSelect = (selection, areaType: IAreaType) => {
        const { updateLocationDisclosure } = this.props;
        // TODO: Decide if selection should be dynamic
        // console.log(selection);
        updateLocationDisclosure(true).then(() => {
            this.toggleLocationUseDisclosure();
            this.handleCreateArea(areaType);
        });
    };

    handleRefresh = () => {
        const {
            activeTabIndex,
            isLoadingMoments,
            isLoadingThoughts,
            isLoadingEvents,
        } = this.state;
        const {
            content,
            updateActiveEventsStream,
            updateActiveMomentsStream,
            updateActiveThoughtsStream,
            user,
            isLoadingActiveMoments,
            isLoadingActiveThoughts,
            isLoadingActiveEvents,
        } = this.props;
        let promises: Promise<any>[] = [];
        if (tabMap[activeTabIndex] === CAROUSEL_TABS.DISCOVERIES && !isLoadingActiveMoments && !isLoadingMoments) {
            this.setState({
                isLoadingMoments: true,
            });
            promises.push(updateActiveMomentsStream({
                withMedia: true,
                withUser: true,
                offset: 0,
                ...content.activeAreasFilters,
                blockedUsers: user.details.blockedUsers,
                shouldHideMatureContent: user.details.shouldHideMatureContent,
            }).catch((err) => {
                console.log(err);
            }).finally(() => {
                this.loadMomentsTimeoutId = setTimeout(() => {
                    this.setState({
                        isLoadingMoments: false,
                    });
                }, 200);
            }));
        }

        if ((tabMap[activeTabIndex] === CAROUSEL_TABS.DISCOVERIES || tabMap[activeTabIndex] === CAROUSEL_TABS.THOUGHTS)
            && !isLoadingActiveThoughts && !isLoadingThoughts) {
            this.setState({
                isLoadingThoughts: true,
            });
            promises.push(updateActiveThoughtsStream({
                withUser: true,
                withReplies: true,
                offset: 0,
                // ...content.activeAreasFilters,
                blockedUsers: user.details.blockedUsers,
                shouldHideMatureContent: user.details.shouldHideMatureContent,
            }).catch((err) => {
                console.log(err);
            }).finally(() => {
                this.loadThoughtsTimeoutId = setTimeout(() => {
                    this.setState({
                        isLoadingThoughts: false,
                    });
                }, 200);
            }));
        }

        if (tabMap[activeTabIndex] === CAROUSEL_TABS.EVENTS && !isLoadingActiveEvents && !isLoadingEvents) {
            this.setState({
                isLoadingEvents: true,
            });
            promises.push(updateActiveEventsStream({
                withMedia: true,
                withUser: true,
                offset: 0,
                ...content.activeAreasFilters,
                blockedUsers: user.details.blockedUsers,
                shouldHideMatureContent: user.details.shouldHideMatureContent,
            }).catch((err) => {
                console.log(err);
            }).finally(() => {
                this.loadEventsTimeoutId = setTimeout(() => {
                    this.setState({
                        isLoadingEvents: false,
                    });
                }, 200);
            }));
        }

        return Promise.all(promises);
    };

    toggleLocationUseDisclosure = () => {
        const { isLocationUseDisclosureModalVisible } = this.state;
        this.setState({
            isLocationUseDisclosureModalVisible: !isLocationUseDisclosureModalVisible,
        });
    };

    // TODO: We don't need to load more areas when scrolling thoughts and vice versa
    tryLoadMore = () => {
        const { content, location, searchActiveEvents, searchActiveMoments, searchActiveSpaces, searchActiveThoughts, user } = this.props;

        loadMorePosts({
            content,
            user,
            location,
            searchActiveEvents,
            searchActiveMoments,
            searchActiveSpaces,
            searchActiveThoughts,
        });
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

    scrollTop = () => {
        const { activeTabIndex } = this.state;
        switch (tabMap[activeTabIndex]) {
            case CAROUSEL_TABS.DISCOVERIES:
                this.carouselDiscoveriesRef?.scrollToOffset({ animated: true, offset: 0 });
                break;
            case CAROUSEL_TABS.THOUGHTS:
                this.carouselThoughtsRef?.scrollToOffset({ animated: true, offset: 0 });
                break;
            case CAROUSEL_TABS.EVENTS:
                this.carouselEventsRef?.scrollToOffset({ animated: true, offset: 0 });
                break;
            case CAROUSEL_TABS.NEWS:
                this.carouselNewsRef?.scrollToOffset({ animated: true, offset: 0 });
                break;
            default:
                break;
        }
    };

    toggleAreaOptions = (displayArea) => {
        const area = displayArea || {};
        SheetManager.show('content-options-sheet', {
            payload: {
                contentType: 'area',
                shouldIncludeShareButton: true,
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

    renderFooter = ({
        content,
    }) => {
        if (content?.length < 1) {
            return null;
        }
        return (
            <View style={[
                this.theme.styles.carouselSpacingFooter,
                { backgroundColor: this.theme.colors.brandingWhite },
            ]} />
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

    /**
     * The `stableOrderKey` for a ranked tab. Without one, every page `onEndReached` appends is
     * ranked together with the posts already on screen, so the list jumps under the user's
     * thumb. The key changes — accepting a fresh ranking — only when:
     *   - a first page of moments or thoughts lands (mount, pull-to-refresh, a stream reset);
     *   - the user publishes a thought (THOUGHT_CREATED puts it first in `myThoughts`), which
     *     would otherwise be appended below every post they have already scrolled past;
     *   - the filters or content algorithm that decide the ranking change.
     */
    getRankedFeedOrderKey = (orderKey: ReturnType<typeof createFeedOrderKey>, filters: string[]) => {
        const { content, user } = this.props;

        return orderKey({
            paginations: [content.activeMomentsPagination, content.activeThoughtsPagination],
            resetOn: [user.myThoughts?.[0]?.id, user.settings?.settingsContentAlgorithm, ...filters],
        });
    };

    renderSceneMap = ({ route }) => {
        const {
            isLoadingMoments,
            isLoadingThoughts,
            isLoadingEvents,
        } = this.state;
        const {
            content,
            filtersCategory,
            createOrUpdateEventReaction,
            createOrUpdateMomentReaction,
            createOrUpdateSpaceReaction,
            createOrUpdateThoughtReaction,
            user,
        } = this.props;

        // TODO: Fetch missing media
        const fetchMedia = () => {};

        switch (route.key) {
            case CAROUSEL_TABS.DISCOVERIES:
                const contentTypeFilter = content.activeAreasFilters?.contentType || 'all';
                const categoriesFilter = (filtersCategory?.length && filtersCategory?.filter(c => c.isChecked).map(c => c.name)) || [SELECT_ALL];
                const socialData = (isLoadingMoments && isLoadingThoughts) ? [] : getActiveCarouselData({
                    activeTab: route.key,
                    content,
                    isForBookmarks: false,
                    shouldIncludeThoughts: contentTypeFilter !== 'moments',
                    shouldIncludeMoments: contentTypeFilter !== 'thoughts',
                    // TODO: Include promoted spaces in discoveries
                    shouldIncludeSpaces: false,
                    translate: this.translate,
                    contentAlgorithm: user.settings?.settingsContentAlgorithm,
                }, 'ranked', categoriesFilter);

                return (
                    <AreaCarousel
                        activeData={socialData}
                        content={content}
                        inspectContent={this.goToContent}
                        isLoading={isLoadingMoments && isLoadingThoughts}
                        fetchMedia={fetchMedia}
                        goToViewMap={this.goToViewMap}
                        goToViewUser={this.goToViewUser}
                        toggleAreaOptions={this.toggleAreaOptions}
                        toggleThoughtOptions={this.toggleThoughtOptions}
                        onRepostPress={this.handleRepostPress}
                        translate={this.translate}
                        containerRef={(component) => { this.carouselDiscoveriesRef = component; }}
                        handleRefresh={this.handleRefresh}
                        onEndReached={this.tryLoadMore}
                        updateEventReaction={createOrUpdateEventReaction}
                        updateMomentReaction={createOrUpdateMomentReaction}
                        updateSpaceReaction={createOrUpdateSpaceReaction}
                        updateThoughtReaction={createOrUpdateThoughtReaction}
                        emptyListMessage={this.getEmptyListMessage(CAROUSEL_TABS.DISCOVERIES)}
                        emptyIconName="map"
                        renderHeader={() => null}
                        renderLoader={() => <LottieLoader id={this.loaderId} theme={this.themeLoader} />}
                        renderFooter={this.renderFooter}
                        user={user}
                        rootStyles={this.theme.styles}
                        stableOrderKey={this.getRankedFeedOrderKey(this.discoveriesOrderKey, [contentTypeFilter, categoriesFilter.join(',')])}
                        // viewportHeight={viewportHeight}
                        // viewportWidth={viewportWidth}
                    />
                );
            case CAROUSEL_TABS.THOUGHTS:
                const thoughtCategoriesFilter = (filtersCategory?.length && filtersCategory?.filter(c => c.isChecked).map(c => c.name)) || [SELECT_ALL];
                const thoughtSocialData = isLoadingThoughts ? [] : getActiveCarouselData({
                    activeTab: route.key,
                    content,
                    isForBookmarks: false,
                    shouldIncludeThoughts: true,
                    translate: this.translate,
                    contentAlgorithm: user.settings?.settingsContentAlgorithm,
                }, 'ranked', thoughtCategoriesFilter);

                return (
                    <AreaCarousel
                        activeData={thoughtSocialData}
                        content={content}
                        inspectContent={this.goToContent}
                        isLoading={isLoadingThoughts}
                        fetchMedia={fetchMedia}
                        goToViewMap={this.goToViewMap}
                        goToViewUser={this.goToViewUser}
                        toggleAreaOptions={this.toggleAreaOptions}
                        toggleThoughtOptions={this.toggleThoughtOptions}
                        onRepostPress={this.handleRepostPress}
                        translate={this.translate}
                        containerRef={(component) => { this.carouselThoughtsRef = component; }}
                        handleRefresh={this.handleRefresh}
                        onEndReached={this.tryLoadMore}
                        updateEventReaction={createOrUpdateEventReaction}
                        updateMomentReaction={createOrUpdateMomentReaction}
                        updateSpaceReaction={createOrUpdateSpaceReaction}
                        updateThoughtReaction={createOrUpdateThoughtReaction}
                        emptyListMessage={this.getEmptyListMessage(CAROUSEL_TABS.THOUGHTS)}
                        emptyIconName="idea"
                        renderHeader={() => null}
                        renderLoader={() => <LottieLoader id={this.loaderId} theme={this.themeLoader} />}
                        renderFooter={this.renderFooter}
                        user={user}
                        rootStyles={this.theme.styles}
                        stableOrderKey={this.getRankedFeedOrderKey(this.thoughtsOrderKey, [thoughtCategoriesFilter.join(',')])}
                        // viewportHeight={viewportHeight}
                        // viewportWidth={viewportWidth}
                    />
                );
            case CAROUSEL_TABS.EVENTS:
                const eventsData = isLoadingEvents ? [] : getActiveCarouselData({
                    activeTab: route.key,
                    content,
                    isForBookmarks: false,
                    shouldIncludeEvents: true,
                    shouldIncludeThoughts: false,
                    shouldIncludeMoments: false,
                    // TODO: Include promoted spaces in discoveries
                    shouldIncludeSpaces: false,
                    translate: this.translate,
                }, 'reaction.createdAt', categoriesFilter);
                return (
                    (<AreaCarousel
                        activeData={eventsData}
                        content={content}
                        inspectContent={this.goToContent}
                        isLoading={isLoadingEvents}
                        fetchMedia={fetchMedia}
                        goToViewMap={this.goToViewMap}
                        goToViewUser={this.goToViewUser}
                        toggleAreaOptions={this.toggleAreaOptions}
                        toggleThoughtOptions={this.toggleThoughtOptions}
                        onRepostPress={this.handleRepostPress}
                        translate={this.translate}
                        containerRef={(component) => { this.carouselEventsRef = component; }}
                        handleRefresh={this.handleRefresh}
                        onEndReached={this.tryLoadMore}
                        updateEventReaction={createOrUpdateEventReaction}
                        updateMomentReaction={createOrUpdateMomentReaction}
                        updateSpaceReaction={createOrUpdateSpaceReaction}
                        updateThoughtReaction={createOrUpdateThoughtReaction}
                        emptyListMessage={this.getEmptyListMessage(CAROUSEL_TABS.EVENTS)}
                        emptyIconName="calendar"
                        renderHeader={() => null}
                        renderLoader={() => <LottieLoader id={this.loaderId} theme={this.themeLoader} />}
                        renderFooter={this.renderFooter}
                        user={user}
                        rootStyles={this.theme.styles}
                        // viewportHeight={viewportHeight}
                        // viewportWidth={viewportWidth}
                    />)
                );
            // case CAROUSEL_TABS.NEWS:
            //     const newsData = [];
            //     return (
            //         <AreaCarousel
            //             activeData={newsData}
            //             content={content}
            //             inspectContent={this.goToContent}
            //             isLoading={isLoading}
            //             fetchMedia={fetchMedia}
            //             goToViewMap={this.goToViewMap}
            //             goToViewUser={this.goToViewUser}
            //             toggleAreaOptions={this.toggleAreaOptions}
            //             toggleThoughtOptions={this.toggleThoughtOptions}
            //             translate={this.translate}
            //             containerRef={(component) => { this.carouselNewsRef = component; }}
            //             handleRefresh={this.handleRefresh}
            //             onEndReached={this.tryLoadMore}
            //             updateEventReaction={createOrUpdateEventReaction}
            //             updateMomentReaction={createOrUpdateMomentReaction}
            //             updateSpaceReaction={createOrUpdateSpaceReaction}
            //             updateThoughtReaction={createOrUpdateThoughtReaction}
            //             emptyListMessage={this.getEmptyListMessage(CAROUSEL_TABS.NEWS)}
            //             renderHeader={() => null}
            //             renderLoader={() => <LottieLoader id={this.loaderId} theme={this.themeLoader} />}
            //             renderFooter={this.renderFooter}
            //             user={user}
            //             rootStyles={this.theme.styles}
            //             // viewportHeight={viewportHeight}
            //             // viewportWidth={viewportWidth}
            //         />
            //     );
        }
    };

    render() {
        const {
            areCreateActionsVisible,
            activeTabIndex,
            isLocationUseDisclosureModalVisible,
            isTabViewLaidOut,
            isReposting,
            locationDisclosureAreaType,
            repostTarget,
            tabRoutes,
        } = this.state;
        const { navigation, user } = this.props;
        const tabName = tabMap[activeTabIndex];

        return (
            <>
                <BaseStatusBar therrThemeName={this.props.user.settings?.mobileThemeName}/>
                <SafeAreaView
                    edges={[]}
                    style={[this.theme.styles.safeAreaView, { backgroundColor: this.theme.colorVariations.backgroundNeutral }]}
                    onLayout={this.handleTabContainerLayout}
                >
                    <IncompleteProfileBanner
                        navigation={navigation}
                        translate={this.translate}
                        user={user}
                        themeName={user.settings?.mobileThemeName}
                    />
                    <TabView
                        lazy
                        lazyPreloadDistance={0}
                        navigationState={{
                            index: activeTabIndex,
                            routes: tabRoutes,
                        }}
                        renderTabBar={this.renderTabBar}
                        renderScene={this.renderSceneMap}
                        renderLazyPlaceholder={() => (
                            <View style={this.theme.styles.sectionContainer}>
                                <LazyPlaceholder animation="fade" lines={[80, undefined, undefined, 30]} />
                                <LazyPlaceholder animation="fade" lines={[80, undefined, undefined, 30]} />
                                <LazyPlaceholder animation="fade" lines={[80, undefined, undefined, 30]} />
                                <LazyPlaceholder animation="fade" lines={[80, undefined, undefined, 30]} />
                                <LazyPlaceholder animation="fade" lines={[80, undefined, undefined, 30]} />
                                <LazyPlaceholder animation="fade" lines={[80, undefined, undefined, 30]} />
                                <LazyPlaceholder animation="fade" lines={[80, undefined, undefined, 30]} />
                            </View>
                        )}
                        onIndexChange={this.onTabSelect}
                        initialLayout={{ width: viewportWidth }}
                        // style={styles.container}
                    />
                    {!isTabViewLaidOut && <TabViewLoadingOverlay color={this.theme.colors.textWhite} />}
                </SafeAreaView>
                {
                    tabName === CAROUSEL_TABS.THOUGHTS
                    && <FAB
                        icon={renderIdeaIcon}
                        style={this.themeButtons.styles.addAThought}
                        variant="secondary"
                        size="small"
                        onPress={this.handleEditThought}
                    />
                }
                {
                    tabName === CAROUSEL_TABS.EVENTS
                    && <FAB
                        icon={renderPlusIcon}
                        style={this.themeButtons.styles.addAThought}
                        variant="secondary"
                        size="small"
                        onPress={this.handleCreateEvent}
                    />
                }
                {
                    tabName === CAROUSEL_TABS.DISCOVERIES
                    && <FAB
                        icon={areCreateActionsVisible ? renderMinusIcon : renderPlusIcon}
                        style={this.themeButtons.styles.addAThought}
                        variant="secondary"
                        size="small"
                        onPress={this.handleCreate}
                    />
                }
                {
                    tabName === CAROUSEL_TABS.DISCOVERIES && areCreateActionsVisible
                    && <FAB
                        icon={renderIdeaIcon}
                        label={this.translate('menus.mapActions.shareAThought')}
                        style={this.themeButtons.styles.addAThoughtDiscovered}
                        variant="secondary"
                        size="small"
                        onPress={this.handleEditThought}
                    />
                }
                {
                    tabName === CAROUSEL_TABS.DISCOVERIES && areCreateActionsVisible
                    && <FAB
                        icon={renderMapMarkerPlusIcon}
                        label={this.translate('menus.mapActions.uploadAMoment')}
                        style={this.themeButtons.styles.addAMomentDiscovered}
                        variant="secondary"
                        size="small"
                        onPress={this.handleCreateMoment}
                    />
                }
                <LocationUseDisclosureModal
                    isVisible={isLocationUseDisclosureModalVisible}
                    translate={this.translate}
                    onRequestClose={this.toggleLocationUseDisclosure}
                    onSelect={this.handleLocationDisclosureSelect}
                    themeButtons={this.themeButtons}
                    themeDisclosure={this.themeDisclosure}
                    areaType={locationDisclosureAreaType}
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
                {/* <MainButtonMenu navigation={navigation} onActionButtonPress={this.scrollTop} translate={this.translate} user={user} /> */}
                <MainButtonMenu
                    activeRoute="Areas"
                    navigation={navigation}
                    onActionButtonPress={this.scrollTop}
                    translate={this.translate}
                    user={user}
                    themeMenu={this.themeMenu}
                />
            </>
        );
    }
}

export default connect(mapStateToProps, mapDispatchToProps)(Areas);
