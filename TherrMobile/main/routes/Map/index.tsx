import React, { Ref } from 'react';
import { Dimensions, InteractionManager, PermissionsAndroid, Keyboard, Platform } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { StackActions } from '@react-navigation/native';
import MapView from 'react-native-maps';
import { bindActionCreators } from 'redux';
import Toast from 'react-native-toast-message';
import { showToast } from '../../utilities/toasts';
import { showPermissionSettingsToast } from '../../utilities/permissionSettings';
import pickImage from '../../utilities/pickImage';
import { MapsService, UsersService, PushNotificationsService } from 'therr-react/services';
import { AccessCheckType, IMapState as IMapReduxState, IUserState } from 'therr-react/types';
import { IAreaType } from 'therr-js-utilities/types';
import { Categories, ErrorCodes, MetricNames, PushNotifications } from 'therr-js-utilities/constants';
import { MapActions, ReactionActions, UserInterfaceActions } from 'therr-react/redux/actions';
import { AccessLevels, Location } from 'therr-js-utilities/constants';
import Geolocation from 'react-native-geolocation-service';
import EarthLoader from '../../components/Loaders/EarthLoader';
import { distanceTo } from 'geolocation-utils';
import ReactNativeHapticFeedback from 'react-native-haptic-feedback';
import { GOOGLE_APIS_ANDROID_KEY, GOOGLE_APIS_IOS_KEY } from 'react-native-dotenv';
import { BottomSheetMethods } from '@gorhom/bottom-sheet/lib/typescript/types';
import MapActionButtons, { ICreateAction as ICreateMomentAction } from './MapActionButtons';
import MainButtonMenu from '../../components/ButtonMenu/MainButtonMenu';
import { ILocationState } from '../../types/redux/location';
import LocationActions from '../../redux/actions/LocationActions';
import translator from '../../utilities/translator';
import {
    ANIMATE_TO_REGION_DURATION,
    ANIMATE_TO_REGION_DURATION_SLOW,
    PRIMARY_LATITUDE_DELTA,
    PRIMARY_LONGITUDE_DELTA,
    MIN_LOAD_TIMEOUT,
    MOMENTS_REFRESH_THROTTLE_MS,
    MAP_SEARCH_MIN_DISTANCE_METERS,
    DEFAULT_LONGITUDE,
    DEFAULT_LATITUDE,
    MAX_ANIMATION_LATITUDE_DELTA,
    METERS_PER_MILE,
    ANIMATE_TO_REGION_DURATION_FAST,
    MAX_ANIMATION_LONGITUDE_DELTA,
    getAndroidChannel,
    AndroidChannelIds,
    MIN_TIME_BTW_CHECK_INS_MS,
    HAPTIC_FEEDBACK_TYPE,
} from '../../constants';
import { buildStyles } from '../../styles';
import { buildStyles as buildBottomSheetStyles } from '../../styles/bottom-sheet';
import { buildStyles as buildButtonStyles } from '../../styles/buttons';
import { buildStyles as buildConfirmModalStyles } from '../../styles/modal/confirmModal';
import { buildStyles as buildLoaderStyles } from '../../styles/loaders';
import { buildStyles as buildMenuStyles } from '../../styles/navigation/buttonMenu';
import { buildStyles as buildDisclosureStyles } from '../../styles/modal/locationDisclosure';
import { buildStyles as buildTourStyles } from '../../styles/modal/tourModal';
import { buildStyles as buildViewAreaStyles } from '../../styles/user-content/areas/viewing';
import { buildStyles as buildSearchStyles } from '../../styles/modal/typeAhead';
import requestLocationServiceActivation from '../../utilities/requestLocationServiceActivation';
import {
    requestOSMapPermissions,
    isLocationPermissionBlocked,
    isLocationPermissionGranted,
    checkAndroidPermission,
} from '../../utilities/requestOSPermissions';
import BaseStatusBar from '../../components/BaseStatusBar';
import SearchTypeAheadResults from '../../components/SearchTypeAheadResults';
import SearchThisAreaButtonGroup from '../../components/SearchThisAreaButtonGroup';
import LocationUseDisclosureModal from '../../components/Modals/LocationUseDisclosureModal';
import UsersActions from '../../redux/actions/UsersActions';
import TouringModal from '../../components/Modals/TouringModal';
import BottomSheetPlus, { defaultSnapPoints } from '../../components/BottomSheet/BottomSheetPlus';
import MapBottomSheetContent, { IMapSheetContentTypes } from '../../components/BottomSheet/MapBottomSheetContent';
import TherrMapView from './TherrMapView';
import { isMyContent } from '../../utilities/content';
import getNearbySpaces from '../../utilities/getNearbySpaces';
import { getLastMapLocation, setLastMapLocation } from '../../utilities/lastMapLocation';
import { sendForegroundNotification } from '../../utilities/pushNotifications';
import QuickFiltersList from '../../components/QuickFiltersList';
import { SELECT_ALL } from '../../utilities/categories';
import { ILocationSearch } from '../../utilities/locationsLink';
import { getInitialAuthorFilters, getInitialCategoryFilters, getInitialVisibilityFilters } from '../../utilities/getInitialFilters';
import LottieView from 'lottie-react-native';
import MapTourRenderer from './MapTourRenderer';
import { connect } from 'react-redux';

const { height: viewPortHeight, width: viewportWidth } = Dimensions.get('window');
const matchUpLoader = require('../../assets/match-up.json');
const createAMomentLoader = require('../../assets/ftui-moment.json');
const AREAS_SEARCH_COUNT = Platform.OS === 'android' ? 250 : 400;
const AREAS_SEARCH_COUNT_ZOOMED = Platform.OS === 'android' ? 100 : 200;
const MAX_RENDERED_CIRCLES = (2 * AREAS_SEARCH_COUNT_ZOOMED) - 1;

// Last-resort center when nothing is known about the user's location: no route params, no
// user.details.lastKnown*, nothing in the local map-location cache.
//
// This replaces a Google Places lookup for "United States", which centered the map on the
// country's geographic middle at a whole-country zoom — an empty basemap over Kansas, which
// reads as a broken app. A populated map of a seeded market reads as a working one, and it
// gives the location permission prompt something to contrast against. Chicago is the first
// outreach market in docs/GROWTH_STRATEGY.md, so it is the most likely to have content.
const FALLBACK_METRO_COORDS = {
    latitude: 41.8781,
    longitude: -87.6298,
};

// Zoom for a directory link: wide enough to show several places across a city
const LOCATION_SEARCH_LATITUDE_DELTA = 0.2;
const LOCATION_SEARCH_LONGITUDE_DELTA = 0.14;

/** The category the map is filtered to, when it is exactly one. */
const getSingleCategory = (filters?: any[]): string | undefined => {
    const checked = (filters || []).filter((filter) => filter.isChecked);
    return checked.length === 1 && checked[0].name !== SELECT_ALL ? checked[0].name : undefined;
};

const hapticFeedbackOptions = {
    enableVibrateFallback: false,
    ignoreAndroidSystemSettings: false,
};

// Frozen empties so a missing `state.reactions.*` slice doesn't return a fresh
// `{}` on every render (which would defeat downstream memoization).
const EMPTY_REACTIONS: { [areaId: string]: any } = Object.freeze({});

interface IMapDispatchProps {
    captureClickTarget: Function;
    createOrUpdateMomentReaction: Function;
    createOrUpdateSpaceReaction: Function;
    findEventReactions: Function;
    findMomentReactions: Function;
    findSpaceReactions: Function;
    updateUserCoordinates: Function;
    updateMapViewCoordinates: Function;
    setMapFilters: Function;
    searchEvents: Function;
    searchMoments: Function;
    searchSpaces: Function;
    setInitialUserLocation: Function;
    setSearchDropdownVisibility: Function;
    createMoment: Function;
    deleteMoment: Function;
    createSpaceCheckInMetrics: Function;
    updateGpsStatus: Function;
    updateLocationDisclosure: Function;
    updateLocationPermissions: Function;
    updateTour: Function;
    updateFirstTimeUI: Function;
}

interface IStoreProps extends IMapDispatchProps {
    location: ILocationState;
    map: IMapReduxState;
    notificationsHasUnread: boolean;
    myEventReactions: { [areaId: string]: any };
    myMomentReactions: { [areaId: string]: any };
    mySpaceReactions: { [areaId: string]: any };
    user: IUserState;
}

// Regular component props
export interface IMapProps extends IStoreProps {
    navigation: any;
    route: any;
}

interface IMapState {
    activeQuickFilterId: string;
    areButtonsVisible: boolean;
    areLayersVisible: boolean;
    bottomSheetContentType: IMapSheetContentTypes;
    bottomSheetIsTransparent: boolean;
    bottomSheetSnapPoints: (string | number)[];
    exchangeRate: number;
    region: {
        latitude?: number,
        longitude?: number,
        latitudeDelta?: number,
        longitudeDelta?: number,
    };
    shouldFollowUserLocation: boolean;
    isScrollEnabled: boolean;
    isLocationReady: boolean;
    isSearchLoading: boolean;
    isLocationUseDisclosureModalVisible: boolean;
    isMapReady: boolean;
    isMinLoadTimeComplete: boolean;
    // The area preview card strip is open. Map action buttons stay mounted but drop to a
    // compact subset so the strip does not bury the map behind a column of FABs.
    isPreviewStripOpen: boolean;
    isSearchThisLocationBtnVisible: boolean;
    isUserNewish: boolean;
    nearbySpaces: {
        id: string;
        title: string;
        featuredIncentiveRewardValue?: number;
    }[];
    shouldIgnoreSearchThisAreaButton: boolean;
    shouldRenderMapCircles: boolean;
    shouldShowCreateActions: boolean;
    lastMomentsRefresh?: number,
    lastLocationSendForProcessing?: number,
    lastLocationSendForProcessingCoords?: {
        longitude: number,
        latitude: number,
    },
    circleCenter: {longitude: number, latitude: number};
}

const mapStateToProps = (state: any) => ({
    location: state.location,
    map: state.map,
    // Narrow subscriptions: react-redux short-circuits when these primitives/refs
    // don't change, so a content/notifications/reactions mutation only re-renders Map
    // when the specific values it uses changed.
    notificationsHasUnread: !!(state.notifications?.messages?.some((m: any) => m.isUnread)),
    myEventReactions: state.reactions?.myEventReactions || EMPTY_REACTIONS,
    myMomentReactions: state.reactions?.myMomentReactions || EMPTY_REACTIONS,
    mySpaceReactions: state.reactions?.mySpaceReactions || EMPTY_REACTIONS,
    user: state.user,
});

const mapDispatchToProps = (dispatch: any) =>
    bindActionCreators(
        {
            captureClickTarget: UserInterfaceActions.captureClickEvent,
            updateUserCoordinates: MapActions.updateUserCoordinates,
            updateMapViewCoordinates: MapActions.updateMapViewCoordinates,
            searchEvents: MapActions.searchEvents,
            searchMoments: MapActions.searchMoments,
            searchSpaces: MapActions.searchSpaces,
            setInitialUserLocation: MapActions.setInitialUserLocation,
            setSearchDropdownVisibility: MapActions.setSearchDropdownVisibility,
            setMapFilters: MapActions.setMapFilters,
            createMoment: MapActions.createMoment,
            deleteMoment: MapActions.deleteMoment,
            createSpaceCheckInMetrics: MapActions.createSpaceCheckInMetrics,
            createOrUpdateMomentReaction: ReactionActions.createOrUpdateMomentReaction,
            createOrUpdateSpaceReaction: ReactionActions.createOrUpdateSpaceReaction,
            findEventReactions: ReactionActions.findEventReactions,
            findMomentReactions: ReactionActions.findMomentReactions,
            findSpaceReactions: ReactionActions.findSpaceReactions,
            updateGpsStatus: LocationActions.updateGpsStatus,
            updateLocationDisclosure: LocationActions.updateLocationDisclosure,
            updateLocationPermissions: LocationActions.updateLocationPermissions,
            updateTour: UsersActions.updateTour,
            updateFirstTimeUI: UsersActions.updateFirstTimeUI,
        },
        dispatch
    );

class Map extends React.PureComponent<IMapProps, IMapState> {
    private bottomSheetRef: React.RefObject<BottomSheetMethods> | undefined;
    private scrollAnimationRef;
    private initialAuthorFilters;
    private initialCategoryFilters;
    private initialVisibilityFilters;
    // The single category the map is filtered to. Sent with each places search: filtering only what a
    // general search returned leaves few or none of a sparse category such as hotels.
    private searchCategory?: string;
    private locationSearchId = 0;
    private pendingLocationSearchRegion?: any;
    private isUnmounted = false;
    private mapRef: any;

    // Guards the cold-start preview strip open so it fires once per mount and never
    // fights a strip the user opened (or closed) themselves.
    private hasAutoOpenedPreview = false;

    // Set when the cold-start search resolved before the map mounted; onMapLayout retries.
    private pendingAutoOpenCoords?: { latitude: number, longitude: number };
    private mapWatchId;
    private lastSearchAt?: number;
    private lastSearchCoords?: { latitude: number, longitude: number };
    private searchInFlight?: Promise<any>;
    private searchAbortController?: AbortController;
    private theme = buildStyles();
    private themeConfirmModal = buildConfirmModalStyles();
    private themeBottomSheet = buildBottomSheetStyles();
    private themeViewArea = buildViewAreaStyles();
    private themeButtons = buildButtonStyles();
    private themeLoader = buildLoaderStyles();
    private themeMenu = buildMenuStyles();
    private themeDisclosure = buildDisclosureStyles();
    private themeTour = buildTourStyles();
    private themeSearch = buildSearchStyles({ viewPortHeight });
    private timeoutIdTourFailsafe;
    private timeoutIdPreviewRegion;
    private timeoutIdLocationReady;
    private timeoutIdRefreshMoments;
    private timeoutIdSearchButton;
    private timeoutIdWaitForSearchSelect;
    private translate: Function;
    private unsubscribeBlurListener: any;
    private unsubscribeFocusListener: any;
    private unsubscribeNavigationListener: any;
    private previewScrollIndex: number = 0;
    private quickFilterButtons: {
        index: string;
        icon: string;
        title: string;
    }[];

    // Per-collection cache so identical (areas, mapFilters) refs return the same
    // array. Keeps TherrMapView's PureComponent shallow-equality short-circuit working.
    private _filteredAreasCache: {
        [key: string]: {
            areas: any;
            filtersAuthor: any;
            filtersCategory: any;
            filtersVisibility: any;
            result: any[];
        };
    } = {};

    constructor(props) {
        super(props);

        const routeLongitude = props.route?.params?.longitude;
        const routeLatitude = props.route?.params?.latitude;

        this.state = {
            activeQuickFilterId: '0',
            areButtonsVisible: true,
            areLayersVisible: false,
            bottomSheetContentType: 'nearby',
            bottomSheetIsTransparent: false,
            bottomSheetSnapPoints: defaultSnapPoints,
            exchangeRate: 0.25,
            region: {},
            shouldFollowUserLocation: false,
            isScrollEnabled: true,
            isLocationUseDisclosureModalVisible: false,
            isLocationReady: false,
            isSearchLoading: false,
            isMapReady: false,
            isMinLoadTimeComplete: false,
            isPreviewStripOpen: false,
            isSearchThisLocationBtnVisible: false,
            // User exists and was created less than 2 weeks ago
            isUserNewish: props?.user?.details?.createdAt && new Date(props?.user?.details?.createdAt).getTime() > (Date.now() - 1000 * 60 * 60 * 24 * 14),
            nearbySpaces: [],
            shouldIgnoreSearchThisAreaButton: false,
            shouldRenderMapCircles: false,
            shouldShowCreateActions: false,
            // Note: This is essentially the same as redux state `location.user.longitude/latitude` (plus defaults)
            // We should probably consolidate this into redux
            circleCenter: {
                longitude: routeLongitude || props?.user?.details?.lastKnownLongitude || DEFAULT_LONGITUDE,
                latitude: routeLatitude || props?.user?.details?.lastKnownLatitude || DEFAULT_LATITUDE,
            },
        };

        this.searchCategory = getSingleCategory(props.map?.filtersCategory);
        this.reloadTheme();
        this.translate = (key: string, params: any) =>
            translator(props.user.settings?.locale || 'en-us', key, params);
        this.initialAuthorFilters = getInitialAuthorFilters(this.translate);
        this.initialCategoryFilters = getInitialCategoryFilters(this.translate);
        this.initialVisibilityFilters = getInitialVisibilityFilters(this.translate);
        this.quickFilterButtons = [
            {
                index: '0',
                icon: 'globe',
                title: this.translate('pages.map.filterButtons.all'),
            },
            {
                index: '1',
                icon: 'group',
                title: this.translate('pages.map.filterButtons.people'),
            },
            {
                index: '2',
                icon: 'utensils',
                title: this.translate('pages.map.filterButtons.places'),
            },
            {
                index: '3',
                icon: 'calendar',
                title: this.translate('pages.map.filterButtons.events'),
            },
            {
                index: '4',
                icon: 'music',
                title: this.translate('pages.map.filterButtons.music'),
            },
        ];
    }

    componentDidMount = async () => {
        const {
            navigation,
            setSearchDropdownVisibility,
            updateFirstTimeUI,
            route,
            user,
        } = this.props;

        // Exchange rate only feeds price formatting in the preview cards, never
        // shown before the user interacts with a marker — defer off the cold-start
        // critical path so the map paints first.
        InteractionManager.runAfterInteractions(() => {
            UsersService.getExchangeRate().then((response) => {
                this.setState({
                    exchangeRate: response.data?.exchangeRate,
                });
            }).catch((err) => console.log(`Failed to get exchange rate: ${err.message}`));
        });

        if (user?.details?.loginCount < 2 && !user.settings?.hasCompletedFTUI) {
            updateFirstTimeUI(true);
        }

        if (route.params?.locationSearch) {
            this.runLocationSearch(route.params.locationSearch);
        } else if (!route.params?.longitude || !route.params?.latitude) {
            if (user?.details?.lastKnownLatitude && user?.details?.lastKnownLongitude) {
                // Load the users last known location
                // Note: See getLongitudeDelta()
                // This converts degrees to miles then miles to meters (times 4 for extended search)
                const radiusMeters = 4 * MAX_ANIMATION_LATITUDE_DELTA * 69 * METERS_PER_MILE;
                this.handleSearchThisLocation(radiusMeters, user?.details?.lastKnownLatitude, user?.details?.lastKnownLongitude)
                    .finally(() => this.autoOpenPreviewStrip(user?.details?.lastKnownLatitude, user?.details?.lastKnownLongitude));
            } else {
                this.searchFromCachedOrFallbackLocation();
            }
        } else {
            this.handleSearchThisLocation(undefined, route.params?.latitude, route.params?.longitude)
                .finally(() => this.autoOpenPreviewStrip(route.params?.latitude, route.params?.longitude));
        }

        this.unsubscribeNavigationListener = navigation.addListener('state', () => {
            setSearchDropdownVisibility(false);
            clearTimeout(this.timeoutIdLocationReady);
            this.setState({
                isMinLoadTimeComplete: true,
                isLocationReady: true,
            });
        });

        this.unsubscribeBlurListener = navigation.addListener('blur', () => {
            this.clearTimeouts();
            if (this.mapWatchId !== undefined) {
                Geolocation.clearWatch(this.mapWatchId);
                this.mapWatchId = undefined;
            }
            if (this.searchAbortController) {
                this.searchAbortController.abort();
                this.searchAbortController = undefined;
            }
        });

        this.unsubscribeFocusListener = navigation.addListener('focus', () => {
            const { map, location, route: inScopeRoute } = this.props;
            const restoredScrollIndex = inScopeRoute?.params?.previewScrollIndex || 0;
            this.expandBottomSheet(-1);
            // TherrMapView tears the strip down on blur, so it is always closed by the time
            // the map is focused again. Anything below that re-opens it sets this back to
            // true once its search resolves.
            this.setState({
                areButtonsVisible: true,
                isPreviewStripOpen: false,
            });
            setSearchDropdownVisibility(false);

            if (inScopeRoute?.params?.shouldInitiateLocation) {
                this.handleGpsRecenterPress(true);
            } else if (inScopeRoute?.params?.shouldShowPreview &&
                ((map?.latitude && map?.longitude) || (location?.user?.latitude && location?.user?.longitude))) {
                navigation.setParams({
                    shouldShowPreview: false,
                    previewScrollIndex: undefined,
                });

                const searchRadiusMeters = 4 * MAX_ANIMATION_LATITUDE_DELTA * 69 * METERS_PER_MILE;
                const latitude = map?.latitude || location?.user?.latitude;
                const longitude = map?.longitude || location?.user?.longitude;
                this.handleSearchThisLocation(searchRadiusMeters, latitude, longitude)
                    .finally(() => {
                        // TODO: Determine if this needs to be canceled when navigating to a new view
                        this.mapRef.props.onPress({
                            nativeEvent: {
                                coordinate: {
                                    latitude: latitude,
                                    longitude: longitude,
                                },
                            },
                        }, true, restoredScrollIndex);
                    });
            }

            clearTimeout(this.timeoutIdLocationReady);
        });

        navigation.setOptions({
            title: this.translate('pages.map.headerTitle'),
        });

        this.timeoutIdLocationReady = setTimeout(() => {
            this.setState({
                isMinLoadTimeComplete: true,
                isLocationReady: true,
                isSearchThisLocationBtnVisible: false,
            });
        }, MIN_LOAD_TIMEOUT);
    };

    componentDidUpdate(prevProps: IMapProps) {
        const { map, route, setSearchDropdownVisibility, user } = this.props;

        // A directory link tapped while the map is already open
        const locationSearch = route?.params?.locationSearch;
        if (locationSearch && locationSearch !== prevProps.route?.params?.locationSearch) {
            this.runLocationSearch(locationSearch);
        } else if (map?.filtersCategory !== prevProps.map?.filtersCategory) {
            const category = getSingleCategory(map?.filtersCategory);
            if (category !== this.searchCategory) {
                this.searchCategory = category;
                // What is loaded was fetched for the previous category
                if (this.state.region?.latitude && this.state.region?.longitude) {
                    this.handleSearchThisLocation(undefined, undefined, undefined, true);
                }
            }
        }

        if (prevProps.user?.settings?.mobileThemeName !== user?.settings?.mobileThemeName) {
            this.reloadTheme();
        }

        if (!prevProps.user?.settings?.isNavigationTouring && user?.settings?.isNavigationTouring) {
            this.expandBottomSheet(-1);
            this.setState({
                areButtonsVisible: true,
            });
            setSearchDropdownVisibility(false);
        }
    }

    componentWillUnmount() {
        this.isUnmounted = true;
        Geolocation.clearWatch(this.mapWatchId);
        this.clearTimeouts();
        if (this.searchAbortController) {
            this.searchAbortController.abort();
            this.searchAbortController = undefined;
        }
        if (this.unsubscribeNavigationListener) {
            this.unsubscribeNavigationListener();
        }
        if (this.unsubscribeBlurListener) {
            this.unsubscribeBlurListener();
        }
        if (this.unsubscribeFocusListener) {
            this.unsubscribeFocusListener();
        }
        this.setState({
            isMapReady: false,
        });
    }

    clearTimeouts = () => {
        clearTimeout(this.timeoutIdTourFailsafe);
        clearTimeout(this.timeoutIdPreviewRegion);
        clearTimeout(this.timeoutIdLocationReady);
        clearTimeout(this.timeoutIdSearchButton);
        clearTimeout(this.timeoutIdRefreshMoments);
        clearTimeout(this.timeoutIdWaitForSearchSelect);
    };

    reloadTheme = (shouldForceUpdate: boolean = false) => {
        const themeName = this.props.user.settings?.mobileThemeName;
        this.theme = buildStyles(themeName);
        this.themeConfirmModal = buildConfirmModalStyles(themeName);
        this.themeBottomSheet = buildBottomSheetStyles(themeName);
        this.themeViewArea = buildViewAreaStyles(themeName);
        this.themeButtons = buildButtonStyles(themeName);
        this.themeLoader = buildLoaderStyles(themeName);
        this.themeMenu = buildMenuStyles(themeName);
        this.themeDisclosure = buildDisclosureStyles(themeName);
        this.themeTour = buildTourStyles(themeName);
        this.themeSearch = buildSearchStyles({ viewPortHeight }, themeName);

        if (shouldForceUpdate) {
            this.forceUpdate();
        }
    };

    getCurrentScreen = () => {
        const { navigation } = this.props;
        const navState = navigation.getState();

        return navState.routes[navState.routes.length - 1]?.name;
    };

    isUserAuthenticated = () => {
        const { user } = this.props;

        return UsersService.isAuthorized(
            {
                type: AccessCheckType.ANY,
                levels: [AccessLevels.DEFAULT, AccessLevels.EMAIL_VERIFIED, AccessLevels.EMAIL_VERIFIED_MISSING_PROPERTIES],
            },
            user
        );
    };

    isUserAuthorized = () => {
        const { user } = this.props;
        return UsersService.isAuthorized(
            {
                type: AccessCheckType.ALL,
                levels: [AccessLevels.EMAIL_VERIFIED],
            },
            user
        );
    };

    animateToWithHelp = (doAnimate) => {
        if (this.state.isMapReady) {
            this.setState({
                shouldIgnoreSearchThisAreaButton: true,
            });
            clearTimeout(this.timeoutIdSearchButton);
            clearTimeout(this.timeoutIdWaitForSearchSelect);
            doAnimate();
            this.timeoutIdWaitForSearchSelect = setTimeout(() => {
                this.setState({
                    shouldIgnoreSearchThisAreaButton: false,
                });
            }, ANIMATE_TO_REGION_DURATION_SLOW + 1000); // Add some buffer room
        }
    };

    hasNoMapFilters = () => {
        const { map } = this.props;
        const mapFilters = {
            filtersAuthor: map.filtersAuthor,
            filtersCategory: map.filtersCategory,
            filtersVisibility: map.filtersVisibility,
        };

        return (!mapFilters.filtersAuthor?.length && !mapFilters.filtersCategory?.length && !mapFilters.filtersVisibility?.length)
        || (mapFilters.filtersAuthor[0]?.isChecked && mapFilters.filtersCategory[0]?.isChecked && mapFilters.filtersVisibility[0]?.isChecked);
    };

    getFilteredAreas = (areas, mapFilters, cacheKey?: string): any[] => {
        if (cacheKey) {
            const cached = this._filteredAreasCache[cacheKey];
            if (cached
                && cached.areas === areas
                && cached.filtersAuthor === mapFilters.filtersAuthor
                && cached.filtersCategory === mapFilters.filtersCategory
                && cached.filtersVisibility === mapFilters.filtersVisibility) {
                return cached.result;
            }
        }

        let result: any[];
        if (this.hasNoMapFilters()) {
            result = Object.values(areas);
        } else {
            const filtered: any[] = [];
            Object.values(areas).forEach((area: any) => {
                if (this.shouldRenderArea(area, mapFilters)) {
                    filtered.push(area);
                }
            });
            result = filtered;
        }

        if (cacheKey) {
            this._filteredAreasCache[cacheKey] = {
                areas,
                filtersAuthor: mapFilters.filtersAuthor,
                filtersCategory: mapFilters.filtersCategory,
                filtersVisibility: mapFilters.filtersVisibility,
                result,
            };
        }

        return result;
    };

    shouldRenderArea = (area, mapFilters) => {
        const { user } = this.props;
        let passesFilterAuthor = true;
        let passesFilterCategory = true;
        let passesFilterVisibility = true;

        if (!area.latitude || !area.longitude) {
            return false;
        }

        // Filters have been populated and "Select All" is not checked
        if (mapFilters.filtersAuthor?.length && !mapFilters.filtersAuthor[0]?.isChecked) {
            passesFilterAuthor = mapFilters.filtersAuthor.some(filter => {
                if (!filter.isChecked) {
                    return false;
                }

                return (isMyContent(area, user) && filter.name === 'me') || (!isMyContent(area, user) && filter.name === 'notMe');
            });
        }

        // Filters have been populated and "Select All" is not checked
        if (mapFilters.filtersCategory.length && !mapFilters.filtersCategory[0]?.isChecked) {
            passesFilterCategory = mapFilters.filtersCategory.some(filter => {
                if (!filter.isChecked) {
                    return false;
                }

                // TODO: Remove this.translate after backwards compatibility rollout
                return area.category === filter.name || area.category === this.translate(filter.name);
            });
        }

        // Filters have been populated and "Select All" is not checked
        if (mapFilters.filtersVisibility.length && !mapFilters.filtersVisibility[0]?.isChecked) {
            const shouldHide = mapFilters.filtersVisibility.filter((f) => ['events', 'moments', 'spaces'].includes(f.name))
                .every(filter => !filter.isChecked);
            const shouldHide2 = mapFilters.filtersVisibility.filter((f) => ['events', 'moments', 'spaces'].includes(f.name))
                .some(filter => !filter.isChecked && filter.name === area.areaType);
            passesFilterVisibility = !shouldHide && !shouldHide2 && mapFilters.filtersVisibility.some(filter => {
                if (!filter.isChecked) {
                    return false;
                }

                return (area.isPublic && filter.name === 'public') || (!area.isPublic && filter.name === 'private');
            });
        }

        return passesFilterAuthor && passesFilterCategory && passesFilterVisibility;
    };

    goToMoments = () => {
        const { navigation } = this.props;

        navigation.navigate('Areas');
    };

    goToHome = () => {
        const { navigation } = this.props;

        navigation.dispatch(
            StackActions.replace('Areas', {})
        );
    };

    goToNotifications = () => {
        const { navigation } = this.props;

        this.setState({
            shouldShowCreateActions: false,
        });

        navigation.navigate('Notifications');
    };

    expandBottomSheet = (index = 1, shouldToggle = false, content: IMapSheetContentTypes = 'nearby') => {
        const { areButtonsVisible, areLayersVisible } = this.state;
        const bottomSheetRef = this.bottomSheetRef;
        this.setState({
            areButtonsVisible: false,
            areLayersVisible: false,
            bottomSheetIsTransparent: false,
            bottomSheetContentType: content,
            bottomSheetSnapPoints: defaultSnapPoints,
        }, () => {
            if (index < 0) {
                bottomSheetRef?.current?.close();
            } else {
                if (shouldToggle && !areButtonsVisible && !areLayersVisible) {
                    // UX: Helps users more easily understand that they can hide the bottom sheet and show buttons
                    bottomSheetRef?.current?.close();
                } else if (this.isUserAuthorized()) {
                    bottomSheetRef?.current?.snapToIndex(index);
                }
            }
        });
    };

    handleImageSelect = (imageResponse, userCoords, areaType: IAreaType = 'moments') => {
        const { navigation } = this.props;
        const routeName = areaType === 'spaces' ? 'EditSpace' : 'EditMoment';

        if (!imageResponse.didCancel && !imageResponse.errorCode) {
            return navigation.navigate(routeName, {
                ...userCoords,
                imageDetails: imageResponse,
            });
        }
    };

    handleCreate = (action: ICreateMomentAction = 'moment', isBusinessAccount = false, isCreatorAccount = false) => {
        const { createSpaceCheckInMetrics, location, navigation } = this.props;
        const { circleCenter, nearbySpaces } = this.state;

        this.setState({
            shouldShowCreateActions: false,
        });

        // Drops (docs/DROPS.md) take their own fresh location fix on the create screen.
        if (action === 'drop') {
            if (!this.isUserAuthenticated()) {
                this.showPublicUserToast({
                    lottieLoader: createAMomentLoader,
                    title: this.translate('alertTitles.loginRequired'),
                    message: this.translate('alertMessages.createRequiresLogin'),
                });
                return;
            }
            navigation.navigate('CreateDrop', {});
            return;
        }

        // On iOS `isGpsEnabled` turns true before the permission is answered. Without the second check
        // a refused user could post, pinned to the map's fallback center instead of where they are.
        if (location?.settings?.isGpsEnabled && !isLocationPermissionBlocked(location?.permissions)) {
            if (!this.isUserAuthenticated()) {
                this.showPublicUserToast({
                    lottieLoader: createAMomentLoader,
                    title: this.translate('alertTitles.loginRequired'),
                    message: this.translate('alertMessages.createRequiresLogin'),
                });
                return;
            }

            if (action === 'check-in') {
                if (nearbySpaces?.length) {
                    const { map } = this.props;
                    const firstSpace = nearbySpaces[0];
                    if (map.recentEngagements
                        && map.recentEngagements[firstSpace.id]
                        && map.recentEngagements[firstSpace.id].engagementType === 'check-in'
                        && (Date.now() - map.recentEngagements[firstSpace.id].timestamp) < (MIN_TIME_BTW_CHECK_INS_MS)) {
                        // Require at least 30 minutes between check-ins
                        const alertMsg = this.translate('pages.map.areaAlerts.tooManyCheckIns');
                        return this.showAreaAlert(alertMsg);
                    }
                    createSpaceCheckInMetrics({
                        name: MetricNames.SPACE_USER_CHECK_IN,
                        spaceId: firstSpace.id,
                        latitude: circleCenter.latitude,
                        longitude: circleCenter.longitude,
                    }).then((response) => {
                        // TODO: Only send toast if push notifications are disabled
                        if (response?.therrCoinRewarded) {
                            sendForegroundNotification({
                                title: this.translate('alertTitles.coinsReceived'),
                                body: this.translate('alertMessages.coinsReceived', {
                                    total: response?.therrCoinRewarded || '2',
                                }),
                                android: {
                                    pressAction: { id: PushNotifications.PressActionIds.exchange, launchActivity: 'default' },
                                    actions: [
                                        {
                                            pressAction: { id: PushNotifications.PressActionIds.exchange, launchActivity: 'default' },
                                            title: this.translate('alertActions.exchange'),
                                        },
                                    ],
                                },
                            }, getAndroidChannel(AndroidChannelIds.rewardUpdates, false));
                            showToast.success({
                                text1: this.translate('alertTitles.coinsReceived'),
                                text2: this.translate('alertMessages.coinsReceived', {
                                    total: response?.therrCoinRewarded || '2',
                                }),
                            });
                        } else if (response?.therrCoinRewarded === 0 && !response.isMySpace) {
                            // Saved, but no coins were paid (#3994). An answer without the number stays an error.
                            showToast.success({
                                text1: this.translate('pages.map.areaAlerts.checkInSavedTitle'),
                                text2: this.translate('pages.map.areaAlerts.checkInSavedMessage'),
                            });
                        } else {
                            const alertMsg = response?.isMySpace
                                ? this.translate('pages.map.areaAlerts.ownSpaceCheckIn')
                                : this.translate('pages.map.areaAlerts.unknownError');
                            return this.showAreaAlert(alertMsg);
                        }
                    }).catch((err) => {
                        if (err.errorCode === ErrorCodes.INSUFFICIENT_THERR_COIN_FUNDS) {
                            const alertMsg = this.translate('pages.map.areaAlerts.lowFunds', 4000);
                            return this.showAreaAlert(alertMsg);
                        } else {
                            const alertMsg = this.translate('pages.map.areaAlerts.unknownError');
                            return this.showAreaAlert(alertMsg);
                        }
                    });
                }

                return;
            }

            if (action === 'quick-report') {
                this.setState({
                    bottomSheetContentType: 'quick-report',
                    bottomSheetSnapPoints: [defaultSnapPoints[0], '65%', '100%'],
                    areButtonsVisible: false,
                    shouldShowCreateActions: false,
                });
                if (this.bottomSheetRef?.current) {
                    this.bottomSheetRef.current.snapToIndex(1);
                }
                return;
            }

            if (action === 'moment') {
                navigation.reset({
                    index: 1,
                    routes: [
                        {
                            name: 'Map',
                            params: {
                                ...circleCenter,
                            },
                        },
                        {
                            name: 'EditMoment',
                            params: {
                                ...circleCenter,
                                imageDetails: {},
                                nearbySpaces,
                                area: {},
                            },
                        },
                    ],
                });
                return;
            }

            if (action === 'event') {
                navigation.reset({
                    index: 1,
                    routes: [
                        {
                            name: 'Map',
                            params: {
                                ...circleCenter,
                            },
                        },
                        {
                            name: 'EditEvent',
                            params: {
                                ...circleCenter,
                                imageDetails: {},
                                nearbySpaces,
                                area: {},
                            },
                        },
                    ],
                });
                return;
            }

            if (action === 'claim') {
                navigation.reset({
                    index: 1,
                    routes: [
                        {
                            name: 'Map',
                            params: {
                                ...circleCenter,
                            },
                        },
                        {
                            name: 'EditSpace',
                            params: {
                                ...circleCenter,
                                imageDetails: {},
                                area: {},
                                isBusinessAccount,
                                isCreatorAccount,
                            },
                        },
                    ],
                });
                return;
            }

            if (action === 'camera' || action === 'upload') {
                return pickImage({
                    source: action,
                    pickerOptions: {
                        mediaType: 'photo',
                        includeBase64: false,
                        height: 4 * viewportWidth,
                        width: 4 * viewportWidth,
                        multiple: false,
                        cropping: true,
                    },
                    translate: this.translate,
                    userId: this.props.user?.details?.id,
                }).then((imageResponse) => this.handleImageSelect(imageResponse, circleCenter));
            }

            navigation.navigate('EditMoment', {
                ...circleCenter,
                imageDetails: {},
            });
        } else {
            let alertMsg = this.translate('pages.map.areaAlerts.enableMomentLocation');
            if (action === 'claim') {
                alertMsg = isBusinessAccount
                    ? this.translate('pages.map.areaAlerts.enableSpaceLocation')
                    : this.translate('pages.map.areaAlerts.requestSpaceLocation');
            }
            if (action === 'event') {
                alertMsg = this.translate('pages.map.areaAlerts.enableEventLocation');
            }
            this.showAreaAlert(alertMsg);
            // The message alone led nowhere. Recenter asks for location, or, once the OS will not
            // ask again, replaces the message with one that opens Settings (#3409).
            this.handleGpsRecenterPress();
        }
    };

    handleMatchUpPress = () => {
        ReactNativeHapticFeedback.trigger(HAPTIC_FEEDBACK_TYPE, hapticFeedbackOptions);

        if (this.isUserAuthenticated()) {
            this.props.navigation.navigate('ActivityGenerator');
        } else {
            this.showPublicUserToast({
                lottieLoader: matchUpLoader,
                title: this.translate('alertTitles.loginRequired'),
                message: this.translate('alertMessages.matchupRequiresLogin'),
            });
        }
    };

    recenterToKnownUserLocation = (coords: { longitude: number, latitude: number }) => {
        const { region } = this.state;
        this.updateCircleCenter(coords);
        // Widen the delta when the region is already on the target longitude
        // so the animation is visible instead of being a near-no-op.
        const mapDelta = region.longitude && region.latitudeDelta
            && Math.abs(region.latitudeDelta - MAX_ANIMATION_LATITUDE_DELTA) > 0.001
            && Math.abs(region.longitude - coords.longitude) < 0.0001
            ? {
                latitudeDelta: MAX_ANIMATION_LATITUDE_DELTA,
                longitudeDelta: MAX_ANIMATION_LONGITUDE_DELTA,
            }
            : null;
        this.handleGpsRecenter(coords, mapDelta, ANIMATE_TO_REGION_DURATION_FAST);
    };

    handleGpsRecenterPress = (isAutomatic = false) => {
        const {
            location,
            map,
            setInitialUserLocation,
            updateUserCoordinates,
            updateGpsStatus,
            updateLocationDisclosure,
            updateLocationPermissions,
        } = this.props;

        ReactNativeHapticFeedback.trigger(HAPTIC_FEEDBACK_TYPE, hapticFeedbackOptions);

        if (this.state.shouldShowCreateActions) {
            this.setState({ shouldShowCreateActions: false });
        }

        // Skip the permission/OS-settings promise chain when we already have
        // permissions and a cached coord — that chain is what made the press
        // feel latent. handleRefreshMoments still throttles internally so
        // repeat presses won't refire the 6+ search requests.
        if (location?.settings?.isGpsEnabled
            && isLocationPermissionGranted(location?.permissions || {})
            && location.user?.longitude && location.user?.latitude
            && map.hasUserLocationLoaded) {
            const coords = {
                longitude: location.user.longitude,
                latitude: location.user.latitude,
            };
            this.recenterToKnownUserLocation(coords);
            this.handleRefreshMoments(false, coords);
            return Promise.resolve(coords);
        }

        clearTimeout(this.timeoutIdLocationReady);
        this.timeoutIdLocationReady = setTimeout(() => {
            this.setState({
                isMinLoadTimeComplete: true,
            });
        }, MIN_LOAD_TIMEOUT);

        let perms;

        // NOTE: This logic is re-used in the Area/index.tsx file
        // We may want to find a better way rather than copy/paste to keep things in sync
        return requestLocationServiceActivation({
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
            if (shouldAbort) { // short-circuit because backup disclosure is in progress
                return;
            }

            return requestOSMapPermissions(updateLocationPermissions).then((permissions) => {
                return new Promise((resolve, reject) => {
                    let extraPromise = Promise.resolve(false);
                    if (Platform.OS === 'android' && permissions[PermissionsAndroid.PERMISSIONS.ACCESS_COARSE_LOCATION] !== 'granted') {
                        extraPromise = checkAndroidPermission(PermissionsAndroid.PERMISSIONS.ACCESS_COARSE_LOCATION, updateLocationPermissions);
                    }

                    return extraPromise.then((isCoarseLocationGranted) => {
                        perms = {
                            ...permissions,
                            [PermissionsAndroid.PERMISSIONS.ACCESS_COARSE_LOCATION]: isCoarseLocationGranted ? 'granted' : 'denied',
                        };
                        // If permissions are granted
                        if (isLocationPermissionGranted(perms)) {
                            this.setState({
                                isLocationReady: true,
                            });

                            // User has already logged in initially and loaded the map
                            if (location.user?.longitude && location.user?.latitude && map.hasUserLocationLoaded) {
                                const coords = {
                                    longitude: location.user.longitude,
                                    latitude: location.user.latitude,
                                };
                                updateUserCoordinates(coords);
                                this.recenterToKnownUserLocation(coords);
                                return resolve(coords);
                            }
                            // Get Location Success Handler
                            const positionSuccessCallback = (position) => {
                                const coords = {
                                    latitude:
                                        position.coords
                                            .latitude,
                                    longitude:
                                        position.coords
                                            .longitude,
                                };
                                this.updateCircleCenter(coords);
                                setInitialUserLocation();
                                if (coords.latitude !== this.props.location?.user?.latitude || coords.longitude !== location?.user?.longitude) {
                                    updateUserCoordinates(coords);
                                }

                                this.handleGpsRecenter(coords, null, ANIMATE_TO_REGION_DURATION);
                                return resolve(coords);
                            };
                            // Get Location Failed Handler
                            const positionErrorCallback = (error, type) => {
                                console.log('geolocation error', error.code, type);
                                if (type !== 'watch' && error.code !== error.TIMEOUT) {
                                    return reject(error);
                                }
                            };
                            const positionOptions = {
                                enableHighAccuracy: true,
                            };

                            // If this is not cached, response can be slow
                            // Geolocation.getCurrentPosition(
                            //     positionSuccessCallback,
                            //     (error) => positionErrorCallback(error, 'get'),
                            //     positionOptions,
                            // );

                            // Sometimes watch is faster than get, so we'll call both and cancel after one resolves first
                            this.mapWatchId = Geolocation.watchPosition(
                                positionSuccessCallback,
                                (error) => positionErrorCallback(error, 'watch'),
                                positionOptions,
                            );
                        } else {
                            console.log('Location permission denied');
                            return reject('permissionDenied');
                        }
                    });
                });
            })
                .then((coords: any) => {
                    Geolocation.clearWatch(this.mapWatchId);
                    Geolocation.stopObserving();
                    this.handleRefreshMoments(true, coords);
                })
                .catch((error) => {
                    console.log('requestOSPermissionsError', error);
                    if (error === 'permissionDenied') {
                        updateLocationPermissions(perms);
                        // Not on the automatic call, made when another screen opens the map.
                        if (!isAutomatic && isLocationPermissionBlocked(perms)) {
                            showPermissionSettingsToast(this.translate, 'location');
                        }
                    }
                    // this.goToHome();
                });
        }).catch((error) => {
            console.log('locationServiceActivationError', error);
            // this.goToHome();
        });
    };

    handleGpsRecenter = (coords?, delta?, duration?) => {
        const { circleCenter, lastLocationSendForProcessing } = this.state;
        const { map } = this.props;
        const loc = {
            latitude: coords?.latitude || circleCenter.latitude,
            longitude: coords?.longitude || circleCenter.longitude,
            latitudeDelta: delta?.latitudeDelta || PRIMARY_LATITUDE_DELTA,
            longitudeDelta: delta?.longitudeDelta || PRIMARY_LONGITUDE_DELTA,
        };
        /**
         * Send location to backend for processing
         * This helps ensure first time users post their location and get some initial content
         */
        if (this.isUserAuthenticated()) {
            PushNotificationsService.postLocationChange({
                longitude: loc.longitude,
                latitude: loc.latitude,
                lastLocationSendForProcessing,
                radiusOfAwareness: map.radiusOfAwareness,
                radiusOfInfluence: map.radiusOfInfluence,
            }).catch((err) => console.error(err));
        }
        this.animateToWithHelp(() => this.mapRef && this.mapRef.animateToRegion(loc, duration || ANIMATE_TO_REGION_DURATION));
        this.setState({
            areLayersVisible: false,
            shouldFollowUserLocation: false,
            isScrollEnabled: true,
        });
    };

    handleOpenMapFiltersPress = () => {
        const { navigation } = this.props;
        navigation.navigate('MapFilteredSearch');
    };

    // TODO: Call this when user has traveled a certain distance from origin
    handleRefreshMoments = (overrideThrottle = false, coords?: any) => {
        const { isMinLoadTimeComplete } = this.state;
        const { location } = this.props;

        clearTimeout(this.timeoutIdRefreshMoments);

        if (!isMinLoadTimeComplete) {
            this.timeoutIdRefreshMoments = setTimeout(() => {
                this.handleRefreshMoments(overrideThrottle, coords);
            }, 50);

            return;
        }

        this.setState({
            areLayersVisible: false,
        });
        if (!overrideThrottle && this.state.lastMomentsRefresh &&
            (Date.now() - this.state.lastMomentsRefresh <= MOMENTS_REFRESH_THROTTLE_MS)) {
            return;
        }
        const { map } = this.props;
        const userCoords = coords || {
            longitude: map.longitude,
            latitude: map.latitude,
        };

        // TODO: Consider making this one, dynamic request to add efficiency
        return this.searchMapAreas(userCoords, {
            itemsPerPage: AREAS_SEARCH_COUNT,
            meItemsPerPage: 50,
        }, {
            userLatitude: location?.user?.latitude,
            userLongitude: location?.user?.longitude,
        })
            .finally(() =>{
                this.setState({
                    isSearchLoading: false,
                });

                this.setState({
                    lastMomentsRefresh: Date.now(),
                });
            });
    };

    searchMapAreas = (
        longLat: { longitude: string, latitude: string },
        conditions: {
            itemsPerPage: number,
            meItemsPerPage: number,
        },
        distanceOverride?: any,
        options?: { signal?: AbortSignal }
    ) => {
        const {
            findEventReactions,
            findMomentReactions,
            findSpaceReactions,
            searchEvents,
            searchMoments,
            searchSpaces,
        } = this.props;

        const spacesArgs = this.searchCategory
            ? { ...distanceOverride, category: this.searchCategory }
            : distanceOverride;

        const promises = [
            searchMoments({
                query: 'connections',
                itemsPerPage: conditions.itemsPerPage,
                pageNumber: 1,
                order: 'desc',
                filterBy: 'fromUserIds',
                ...longLat,
            }, distanceOverride, options),
            searchSpaces({
                query: 'connections',
                itemsPerPage: conditions.itemsPerPage,
                pageNumber: 1,
                order: 'desc',
                filterBy: 'fromUserIds',
                ...longLat,
            }, spacesArgs, options),
            searchEvents({
                query: 'connections',
                itemsPerPage: conditions.itemsPerPage,
                pageNumber: 1,
                order: 'desc',
                filterBy: 'fromUserIds',
                ...longLat,
            }, distanceOverride, options),
        ];

        if (this.isUserAuthenticated()) {
            promises.push(
                searchMoments({
                    query: 'me',
                    itemsPerPage: conditions.meItemsPerPage,
                    pageNumber: 1,
                    order: 'desc',
                    filterBy: 'fromUserIds',
                    ...longLat,
                }, distanceOverride, options),
                searchSpaces({
                    query: 'me',
                    itemsPerPage: conditions.meItemsPerPage,
                    pageNumber: 1,
                    order: 'desc',
                    filterBy: 'fromUserIds',
                    ...longLat,
                }, spacesArgs, options),
                searchEvents({
                    query: 'me',
                    itemsPerPage: conditions.meItemsPerPage,
                    pageNumber: 1,
                    order: 'desc',
                    filterBy: 'fromUserIds',
                    ...longLat,
                }, distanceOverride, options)
            );
        }

        return Promise.all(promises).then(([publicMoments, publicSpaces, publicEvents]) => {
            // TODO: Find event reactions
            if (this.isUserAuthenticated()) {
                if (publicEvents?.results?.length) {
                    findEventReactions({
                        eventIds: publicEvents?.results?.map(event => event.id),
                        userHasActivated: true,
                    });
                }
                if (publicMoments?.results?.length) {
                    findMomentReactions({
                        momentIds: publicMoments?.results?.map(moment => moment.id),
                        userHasActivated: true,
                    });
                }
                if (publicSpaces?.results?.length) {
                    findSpaceReactions({
                        spaceIds: publicSpaces?.results?.map(space => space.id),
                        userHasActivated: true,
                    });
                }
            }
            this.setState({
                lastMomentsRefresh: Date.now(),
            });
        }).catch((err) => console.log(err));
    };

    getSearchRadius = (locationCenter, locationEdge) => {
        let searchRadiusMeters = distanceTo({
            lon: locationCenter.longitude,
            lat: locationCenter.latitude,
        }, {
            // TODO: Use search polygon rather than rough estimate radius
            lon: locationEdge.longitude,
            lat: locationEdge.latitude,
        });
        searchRadiusMeters = Math.max(searchRadiusMeters, Location.AREA_PROXIMITY_METERS);
        searchRadiusMeters = searchRadiusMeters + (searchRadiusMeters * 0.10); // add 10% padding
        return searchRadiusMeters;
    };

    handleLocationDisclosureSelect = (selection) => {
        const { updateLocationDisclosure } = this.props;
        // TODO: Decide if selection should be dynamic
        console.log(selection);
        updateLocationDisclosure(true).then(() => {
            this.toggleLocationUseDisclosure();
            this.handleGpsRecenterPress();
        });
    };

    handleSearchSelect = (selection, shouldTogglePreview = false) => {
        const { setSearchDropdownVisibility } = this.props;

        Keyboard.dismiss();

        setSearchDropdownVisibility(false);

        if (selection?.provider === 'mapbox' && selection?.mapbox_id) {
            this.handleMapboxSearchSelect(selection, shouldTogglePreview);
            return;
        }

        MapsService.getPlaceDetails({
            apiKey: Platform.OS === 'ios' ? GOOGLE_APIS_IOS_KEY : GOOGLE_APIS_ANDROID_KEY,
            placeId: selection?.place_id,
        }).then((response) => {
            const geometry = response.data?.result?.geometry;
            if (geometry) {
                this.animateToSearchResult(
                    geometry.location.lat,
                    geometry.location.lng,
                    geometry.viewport,
                    shouldTogglePreview
                );
            }
        }).catch((error) => {
            console.log(error);
        });
    };

    handleMapboxSearchSelect = (selection, shouldTogglePreview = false) => {
        MapsService.getMapboxRetrieve(selection.mapbox_id).then((response) => {
            const feature = response.data?.features?.[0];
            if (feature?.geometry?.coordinates) {
                const [lng, lat] = feature.geometry.coordinates;
                const bbox = feature.properties?.bbox;
                const viewport = bbox ? {
                    northeast: { lat: bbox[3], lng: bbox[2] },
                    southwest: { lat: bbox[1], lng: bbox[0] },
                } : undefined;
                this.animateToSearchResult(lat, lng, viewport, shouldTogglePreview);
            }
        }).catch((error) => {
            console.log(error);
        });
    };

    animateToSearchResult = (lat: number, lng: number, viewport: any, shouldTogglePreview = false) => {
        let latDelta = PRIMARY_LATITUDE_DELTA;
        let lngDelta = PRIMARY_LONGITUDE_DELTA;

        if (viewport) {
            latDelta = viewport.northeast.lat - viewport.southwest.lat;
            lngDelta = viewport.northeast.lng - viewport.southwest.lng;
        }

        const loc = {
            latitude: lat,
            longitude: lng,
            latitudeDelta: Math.max(latDelta, PRIMARY_LATITUDE_DELTA),
            longitudeDelta: Math.max(lngDelta, PRIMARY_LONGITUDE_DELTA),
        };
        const searchRadiusMeters = viewport
            ? this.getSearchRadius(loc, { longitude: viewport.northeast.lng, latitude: viewport.northeast.lat })
            : this.getSearchRadius(loc, { longitude: lng + lngDelta / 2, latitude: lat + latDelta / 2 });

        this.animateToWithHelp(() => this.mapRef && this.mapRef.animateToRegion(loc, ANIMATE_TO_REGION_DURATION_SLOW));
        this.handleSearchThisLocation(searchRadiusMeters, lat, lng)
            .finally(() => {
                if (shouldTogglePreview && this.mapRef) {
                    this.mapRef.props.onPress({
                        nativeEvent: {
                            coordinate: { latitude: lat, longitude: lng },
                        },
                    }, true);
                }
            });
    };

    handleQuickFilterSelect = (index: string) => {
        const { setMapFilters, map, location } = this.props;

        this.setState({
            activeQuickFilterId: index,
        });

        let authorFilters = this.initialAuthorFilters.map(x => ({ ...x, isChecked: true}));
        let categoryFilters = this.initialCategoryFilters.map(x => ({ ...x, isChecked: true}));
        let visibilityFilters = this.initialVisibilityFilters.map(x => ({ ...x, isChecked: true}));

        if (this.quickFilterButtons[index].title === this.translate('pages.map.filterButtons.all')) {
            setMapFilters({
                filtersAuthor: authorFilters,
                filtersCategory: categoryFilters,
                filtersVisibility: visibilityFilters,
            });
        }

        if (this.quickFilterButtons[index].title === this.translate('pages.map.filterButtons.people')) {
            setMapFilters({
                filtersAuthor: authorFilters,
                filtersCategory: categoryFilters,
                filtersVisibility: this.initialVisibilityFilters.map(x => ({
                    ...x,
                    isChecked: x.name === 'moments' || x.name === 'public' || x.name === 'private',
                })),
            });
        }

        if (this.quickFilterButtons[index].title === this.translate('pages.map.filterButtons.places')) {
            setMapFilters({
                filtersAuthor: authorFilters,
                filtersCategory: categoryFilters,
                filtersVisibility: this.initialVisibilityFilters.map(x => ({
                    ...x,
                    isChecked: x.name === 'spaces' || x.name === 'public' || x.name === 'private',
                })),
            });
        }

        if (this.quickFilterButtons[index].title === this.translate('pages.map.filterButtons.events')) {
            setMapFilters({
                filtersAuthor: authorFilters,
                filtersCategory: categoryFilters,
                filtersVisibility: this.initialVisibilityFilters
                    .map(x => ({ ...x, isChecked: x.name === Categories.CategoriesMap[10] || x.name.includes('public')})),
            });
        }

        if (this.quickFilterButtons[index].title === this.translate('pages.map.filterButtons.music')) {
            setMapFilters({
                filtersAuthor: authorFilters,
                filtersCategory: this.initialCategoryFilters
                    .map(x => ({ ...x, isChecked: x.name === Categories.CategoriesMap[7] || x.name === Categories.CategoriesMap[15]})),
                filtersVisibility: visibilityFilters,
            });
        }

        // TODO: Eventually we can always use the preview sheet when we implement a people search and moment search
        if (this.quickFilterButtons[index].title !== this.translate('pages.map.filterButtons.people')) {
            const latitude = map?.latitude || location?.user?.latitude;
            const longitude = map?.longitude || location?.user?.longitude;
            this.mapRef.props.onPress({
                nativeEvent: {
                    coordinate: {
                        latitude: latitude,
                        longitude: longitude,
                    },
                },
            }, true);
        } else {
            this.expandBottomSheet(0, true);
        }
    };

    /**
     * Shows what a therr.com directory link lists: its category, around its city or, for a "near me"
     * page, around the user.
     */
    runLocationSearch = async (search: ILocationSearch) => {
        const { setMapFilters } = this.props;
        const { category } = search;
        this.locationSearchId += 1;
        const searchId = this.locationSearchId;
        const isStale = () => this.isUnmounted || searchId !== this.locationSearchId;

        // Set before the filters so componentDidUpdate does not search again for the same category
        this.searchCategory = category;
        // Some web categories (e.g. nightlife) are for posts and events rather than places
        const isPlacesOnly = !category || Categories.SpaceCategories.includes(category);
        setMapFilters({
            filtersAuthor: this.initialAuthorFilters.map(x => ({ ...x, isChecked: true })),
            filtersCategory: this.initialCategoryFilters.map(x => ({ ...x, isChecked: !category || x.name === category })),
            filtersVisibility: this.initialVisibilityFilters.map(x => ({
                ...x,
                isChecked: !isPlacesOnly || ['spaces', 'public', 'private'].includes(x.name),
            })),
        });
        // "Places" is the quick filter that matches a link with no category
        this.setState({ activeQuickFilterId: category ? '' : '2' });

        if (search.latitude !== undefined && search.longitude !== undefined) {
            await this.showLocationSearch(search.latitude, search.longitude, search.radiusMeters, isStale);
            return;
        }

        const liveCoords = this.props.location?.user;
        if (liveCoords?.latitude && liveCoords?.longitude) {
            await this.showLocationSearch(liveCoords.latitude, liveCoords.longitude, undefined, isStale);
            return;
        }

        // Start from the last known place, since a GPS fix can take a while or never come
        const { user } = this.props;
        let coords = { latitude: user?.details?.lastKnownLatitude, longitude: user?.details?.lastKnownLongitude };
        if (!coords.latitude || !coords.longitude) {
            coords = (await getLastMapLocation()) || FALLBACK_METRO_COORDS;
            if (isStale()) { return; }
            this.updateCircleCenter({ latitude: coords.latitude, longitude: coords.longitude });
        }
        await this.showLocationSearch(coords.latitude, coords.longitude, undefined, isStale);
        if (isStale()) { return; }

        await this.handleGpsRecenterPress(true);
        const foundCoords = this.props.location?.user;
        if (!isStale() && foundCoords?.latitude && foundCoords?.longitude) {
            await this.showLocationSearch(foundCoords.latitude, foundCoords.longitude, undefined, isStale);
        }
    };

    showLocationSearch = (latitude: number, longitude: number, radiusMeters: number | undefined, isStale: () => boolean) => {
        const region = {
            latitude,
            longitude,
            latitudeDelta: LOCATION_SEARCH_LATITUDE_DELTA,
            longitudeDelta: LOCATION_SEARCH_LONGITUDE_DELTA,
        };
        if (this.state.isMapReady) {
            this.animateToWithHelp(() => this.mapRef && this.mapRef.animateToRegion(region, ANIMATE_TO_REGION_DURATION_SLOW));
        } else {
            this.pendingLocationSearchRegion = region;
        }

        const radius = radiusMeters || 4 * MAX_ANIMATION_LATITUDE_DELTA * 69 * METERS_PER_MILE;
        return this.handleSearchThisLocation(radius, latitude, longitude, true).finally(() => {
            if (!isStale()) {
                // The strip opens by itself once per mount. This search was asked for, so open it again.
                this.hasAutoOpenedPreview = false;
                this.autoOpenPreviewStrip(latitude, longitude);
            }
        });
    };

    handleSearchThisLocation = (searchRadius?, latitude?, longitude?, overrideThrottle = false): Promise<any> => {
        const { region } = this.state;
        const { location } = this.props;
        this.setState({
            isSearchThisLocationBtnVisible: false,
        });

        let lat = latitude;
        let long = longitude;

        if (!latitude || !longitude) {
            lat = region.latitude;
            long = region.longitude;
        }

        // Skip if we searched recently AND haven't moved far enough. Class fields are used
        // (not state) so these guards don't trigger re-renders.
        if (!overrideThrottle && lat && long && this.lastSearchAt && this.lastSearchCoords &&
            (Date.now() - this.lastSearchAt <= MOMENTS_REFRESH_THROTTLE_MS)) {
            const movedMeters = distanceTo({
                lon: this.lastSearchCoords.longitude,
                lat: this.lastSearchCoords.latitude,
            }, {
                lon: long,
                lat,
            });
            if (movedMeters < MAP_SEARCH_MIN_DISTANCE_METERS) {
                return this.searchInFlight || Promise.resolve();
            }
        }

        // Collapse focus-event stampedes onto the already-running search.
        if (!overrideThrottle && this.searchInFlight) {
            return this.searchInFlight;
        }

        let radius = searchRadius || this.getSearchRadius({
            longitude: long,
            latitude: lat,
        }, {
            longitude: long + region.longitudeDelta,
            latitude: lat + region.latitudeDelta,
        });

        if (lat && long) {
            this.setState({
                isSearchLoading: true,
            });

            // Cancel any prior in-flight search so its stale results don't clobber state.
            if (this.searchAbortController) {
                this.searchAbortController.abort();
            }
            this.searchAbortController = new AbortController();
            this.lastSearchAt = Date.now();
            this.lastSearchCoords = { latitude: lat, longitude: long };

            const promise = this.searchMapAreas({
                latitude: lat,
                longitude: long,
            }, {
                itemsPerPage: AREAS_SEARCH_COUNT_ZOOMED,
                meItemsPerPage: 20,
            }, {
                distanceOverride: radius,
                userLatitude: location?.user?.latitude,
                userLongitude: location?.user?.longitude,
            }, {
                signal: this.searchAbortController.signal,
            }).finally(() => {
                this.setState({
                    isSearchLoading: false,
                });
                if (this.searchInFlight === promise) {
                    this.searchInFlight = undefined;
                    this.searchAbortController = undefined;
                }
            });
            this.searchInFlight = promise;
            return promise;
        }

        return Promise.resolve();
    };

    handleStopTouring = () => {
        const { user, updateTour } = this.props;
        updateTour({
            isTouring: false,
        }, user?.details.id);
    };

    isAreaActivated = (type: IAreaType, area) => {
        const { myEventReactions, myMomentReactions, mySpaceReactions, user } = this.props;

        if (isMyContent(area, user)) {
            return true;
        }

        if (type === 'events') {
            return !!myEventReactions[area.id];
        }

        if (type === 'moments') {
            return !!myMomentReactions[area.id];
        }

        return !!mySpaceReactions[area.id];
    };

    onClusterPress = (/* cluster, markers */) => {
        // if (Platform.OS === 'android') {
        // }
    };

    onPressFindFriends = () => {
        const { navigation } = this.props;

        navigation.navigate('Invite', {
            shouldLaunchContacts: true,
        });
    };

    showAreaAlert = (message?: string, timeout = 2000) => {
        const alertMsg = message || this.translate('pages.map.areaAlerts.walkCloser');
        showToast.warn({
            text1: alertMsg,
            duration: timeout,
        });
    };

    showPublicUserToast = ({
        lottieLoader,
        message,
        title,
    }) => {
        Toast.show({
            type: 'notifyPublic',
            text1: title,
            text2: message,
            visibilityTime: 4000,
            onPress: () => {
                Toast.hide();
                this.props.navigation.reset({
                    index: 1,
                    routes: [
                        {
                            name: 'Map',
                            params: {
                                ...this.state.circleCenter,
                            },
                        },
                        {
                            name: 'Login',
                        },
                    ],
                });
            },
            position: 'bottom',
            props: {
                extraStyle: { minHeight: 90, marginBottom: 10 },
                renderTrailingIcon: () => (
                    <LottieView
                        source={lottieLoader}
                        resizeMode="contain"
                        speed={0.5}
                        autoPlay
                        loop
                        style={{ width: 75, height: '100%', marginRight: 10 }}
                    />
                ),
            },
        });
    };

    // Runs on every map press, including the ones fired from code while the map loads, so it must never prompt.
    hideCreateActions = () => {
        if (this.state.shouldShowCreateActions) {
            this.setState({ shouldShowCreateActions: false });
        }
    };

    toggleCreateActions = () => {
        const { shouldShowCreateActions } = this.state;

        this.setState({
            shouldShowCreateActions: !shouldShowCreateActions,
        });
    };

    toggleLocationUseDisclosure = () => {
        const { isLocationUseDisclosureModalVisible } = this.state;
        this.setState({
            isLocationUseDisclosureModalVisible: !isLocationUseDisclosureModalVisible,
        });
    };

    // Currently not implemented
    toggleMapFollow = () => {
        const {
            shouldFollowUserLocation,
            isScrollEnabled,
        } = this.state;
        const { location } = this.props;

        if (shouldFollowUserLocation === false && location?.user?.longitude && location?.user?.latitude) {
            // Zoom in
            // TODO: Find way to keep pitch while following
            // this.animateToWithHelp(() => {
            //     this.mapRef && this.mapRef.animateCamera({
            //         heading: 0,
            //         pitch: 90,
            //         center: {
            //             longitude: location?.user?.longitude,
            //             latitude: location?.user?.latitude,
            //         },
            //         zoom: 17,
            //     }, {
            //         duration: ANIMATE_TO_REGION_DURATION,
            //     });
            // });
            this.animateToWithHelp(() => {
                this.mapRef && this.mapRef.animateToRegion({
                    longitude: location?.user?.longitude,
                    latitude: location?.user?.latitude,
                    latitudeDelta: PRIMARY_LATITUDE_DELTA,
                    longitudeDelta: PRIMARY_LONGITUDE_DELTA,
                }, ANIMATE_TO_REGION_DURATION);
            });
        } else {
            // Zoom out
            this.animateToWithHelp(() => {
                this.mapRef && this.mapRef.animateToRegion({
                    longitude: location?.user?.longitude,
                    latitude: location?.user?.latitude,
                    latitudeDelta: PRIMARY_LATITUDE_DELTA + (PRIMARY_LATITUDE_DELTA * 0.1),
                    longitudeDelta: PRIMARY_LONGITUDE_DELTA + (PRIMARY_LONGITUDE_DELTA * 0.1),
                }, ANIMATE_TO_REGION_DURATION);
            });
        }

        this.setState({
            shouldFollowUserLocation: !shouldFollowUserLocation,
            isScrollEnabled: !isScrollEnabled,
        });
    };

    toggleMomentBtns = () => {
        if (!this.state.areButtonsVisible) {
            this.bottomSheetRef?.current?.close();
        } else {
            this.expandBottomSheet(0);
        }

        this.setState({
            areButtonsVisible: !this.state.areButtonsVisible,
            areLayersVisible: false,
        });
    };

    toggleNearbySheet = (shouldClose = false) => {
        const { location } = this.props;

        if (!this.state.areButtonsVisible || shouldClose) {
            this.bottomSheetRef?.current?.close();
        } else {
            if (location?.settings?.isGpsEnabled) {
                this.expandBottomSheet(1);
            } else {
                this.expandBottomSheet(2);
            }
        }

        this.setState({
            areButtonsVisible: !this.state.areButtonsVisible,
            areLayersVisible: false,
        });
    };

    closeBottomSheet = () => {
        this.bottomSheetRef?.current?.close();
    };

    onBottomSheetClose = () => {
        this.setState({
            areButtonsVisible: true,
            areLayersVisible: false,
            bottomSheetContentType: 'nearby',
            bottomSheetSnapPoints: defaultSnapPoints,
            shouldFollowUserLocation: false,
            isPreviewStripOpen: false,
            isScrollEnabled: true,
        });
    };

    onPreviewBottomSheetOpen = () => {
        // The buttons deliberately stay mounted here. Hiding them entirely (the previous
        // behavior) meant the strip and the create CTA could never be on screen together,
        // which defeats the point of opening the strip on load. MapActionButtons drops to
        // its compact subset instead — see isCompact there.
        this.setState({
            areButtonsVisible: true,
            areLayersVisible: false,
            shouldFollowUserLocation: false,
            isPreviewStripOpen: true,
            isScrollEnabled: true,
        });
    };

    /**
     * Cold-start path for a user the server has no lastKnown* coordinates for — a logged-out
     * user, a fresh install, or anyone who has never granted location. Prefers the locally
     * cached map location, then the seeded metro.
     *
     * The cached coordinates deliberately do NOT go through handleGpsRecenter: that posts a
     * location change to push-notifications-service, and a possibly-days-old cached point is
     * not a GPS fix. Setting circleCenter is enough — TherrMapView derives its initial region
     * from it, and the map does not render until MIN_LOAD_TIMEOUT has elapsed, which is far
     * longer than the AsyncStorage read.
     */
    searchFromCachedOrFallbackLocation = () => getLastMapLocation().then((cached) => {
        const coords = cached || FALLBACK_METRO_COORDS;
        const radiusMeters = 4 * MAX_ANIMATION_LATITUDE_DELTA * 69 * METERS_PER_MILE;

        this.updateCircleCenter({ latitude: coords.latitude, longitude: coords.longitude });

        return this.handleSearchThisLocation(radiusMeters, coords.latitude, coords.longitude)
            .finally(() => this.autoOpenPreviewStrip(coords.latitude, coords.longitude));
    });

    /**
     * The preview strip's create-prompt card. Deliberately routed through handleCreate so
     * it inherits the same GPS and auth gating as the create FAB rather than opening
     * a second, unguarded path into EditMoment.
     */
    handleCreatePromptPress = () => {
        this.handleCreate('moment');
    };

    onMapLayout = () => {
        this.setState({ isMapReady: true }, () => {
            const region = this.pendingLocationSearchRegion;
            this.pendingLocationSearchRegion = undefined;
            if (region) {
                this.animateToWithHelp(() => this.mapRef && this.mapRef.animateToRegion(region, ANIMATE_TO_REGION_DURATION_SLOW));
            }
        });

        if (this.pendingAutoOpenCoords) {
            const { latitude, longitude } = this.pendingAutoOpenCoords;
            this.autoOpenPreviewStrip(latitude, longitude);
        }
    };

    /**
     * Whether this user/route qualifies for the spotlight tour, ignoring whether the map
     * has finished painting. Checked at mount time (before isMapReady flips) to decide
     * whether the preview strip may auto-open.
     *
     * Mirrors the user/route half of the two MapTourRenderer render conditions below.
     */
    isSpotlightTourEligible = () => {
        const { route, user } = this.props;
        const { isUserNewish } = this.state;

        if (!this.isUserAuthenticated()) {
            return false;
        }

        if (route?.params?.shouldStartNavigationTour) {
            return true;
        }

        return !user?.settings?.isNavigationTouring
            && isUserNewish
            && (!user?.settings?.navigationTourCount || user?.settings?.navigationTourCount < 1);
    };

    /**
     * True while the spotlight tour is running or about to start. Compact mode must not
     * engage during the tour: it unmounts the matchUp (AttachStep 0) and addAMoment
     * (AttachStep 3) anchors, and react-native-spotlight-tour cannot target a step whose
     * anchor has gone away.
     */
    isSpotlightTourActive = () => {
        const { isMapReady, isMinLoadTimeComplete } = this.state;

        return isMapReady && isMinLoadTimeComplete && this.isSpotlightTourEligible();
    };

    /**
     * Opens the area preview strip once, on cold start, when the user's location is
     * already known — so the map lands on scrollable nearby content and a create CTA
     * rather than an empty basemap with no stated value.
     *
     * Uses the same faked map press the shouldShowPreview focus listener uses, which is
     * the established way to ask TherrMapView to open the strip without a real gesture.
     */
    autoOpenPreviewStrip = (latitude?: number, longitude?: number) => {
        const { route } = this.props;

        if (this.hasAutoOpenedPreview
            || !latitude
            || !longitude
            // This route param drives its own open-and-restore-scroll path on focus.
            || route?.params?.shouldShowPreview
            // The tour owns the screen; an auto-opening strip would fight its spotlight.
            || this.isSpotlightTourEligible()) {
            return;
        }

        // The search can resolve before TherrMapView mounts (it is gated behind
        // MIN_LOAD_TIMEOUT, and an offline search rejects immediately). Remember the
        // coordinates and let onMapLayout retry rather than burning the one-shot guard.
        if (!this.mapRef?.props?.onPress) {
            this.pendingAutoOpenCoords = { latitude, longitude };
            return;
        }

        this.hasAutoOpenedPreview = true;
        this.pendingAutoOpenCoords = undefined;
        this.mapRef.props.onPress({
            nativeEvent: {
                coordinate: { latitude, longitude },
            },
        }, true, 0);
    };

    onRegionChange = (region) => {
        if (region.latitude.toFixed(6) === this.state.region?.latitude?.toFixed(6)
            && region.longitude.toFixed(6) === this.state.region?.longitude?.toFixed(6)) {
            return;
        }

        this.setState({
            isSearchThisLocationBtnVisible: false,
            // region,
        });

        // clearTimeout(this.timeoutIdSearchButton);
        // if (!this.state.shouldIgnoreSearchThisAreaButton) {
        //     this.timeoutIdSearchButton = setTimeout(() => {
        //         this.setState({
        //             isSearchThisLocationBtnVisible: true,
        //         });
        //     }, 500);
        // }
    };

    onRegionChangeComplete = (region, filteredAreasCount: number) => {
        const { updateMapViewCoordinates } = this.props;
        updateMapViewCoordinates({
            latitude: region.latitude,
            longitude: region.longitude,
            latitudeDelta: region.latitudeDelta,
            longitudeDelta: region.longitudeDelta,
        });
        this.setState({
            isSearchThisLocationBtnVisible: false,
            region,
            shouldRenderMapCircles: this.shouldRenderCircles(region, filteredAreasCount),
        });

        clearTimeout(this.timeoutIdSearchButton);
        if (!this.state.shouldIgnoreSearchThisAreaButton) {
            this.timeoutIdSearchButton = setTimeout(() => {
                this.setState({
                    isSearchThisLocationBtnVisible: true,
                });
            }, 750);
        }
    };

    shouldRenderCircles = (region, filteredAreasCount: number) => {
        if (filteredAreasCount > MAX_RENDERED_CIRCLES) {
            return false;
        }

        return region.longitudeDelta <= 0.15 || region.latitudeDelta <= 0.1;
    };

    updateCircleCenter = (center: { longitude: number, latitude: number }) => {
        const { circleCenter } = this.state;

        // Cache locally so the next cold start opens somewhere real. Self-throttled, and
        // best-effort — see lastMapLocation.ts.
        setLastMapLocation(center.latitude, center.longitude);

        if (circleCenter.latitude !== center.latitude || circleCenter.longitude !== center.longitude) {
            const { user, myEventReactions, myMomentReactions, mySpaceReactions, map } = this.props;
            const nearbySpaces = getNearbySpaces({
                latitude: circleCenter.latitude,
                longitude: circleCenter.longitude,
            }, user, { myEventReactions, myMomentReactions, mySpaceReactions }, map.spaces);

            this.setState({
                circleCenter: center,
                nearbySpaces,
            });
        }
    };

    updateMapRef = (ref: Ref<MapView>) => { this.mapRef = ref; };

    updateRegion = (region) => {
        const { map } = this.props;
        const mapFilters = {
            filtersAuthor: map.filtersAuthor,
            filtersCategory: map.filtersCategory,
            filtersVisibility: map.filtersVisibility,
        };
        const filteredEvents = this.getFilteredAreas(map.events, mapFilters, 'events');
        const filteredMoments = this.getFilteredAreas(map.moments, mapFilters, 'moments');
        const filteredSpaces = this.getFilteredAreas(map.spaces, mapFilters, 'spaces');
        const filteredAreasCount = filteredEvents.length + filteredMoments.length + filteredSpaces.length;
        this.onRegionChangeComplete(region, filteredAreasCount);
    };

    render() {
        const {
            activeQuickFilterId,
            areButtonsVisible,
            areLayersVisible,
            bottomSheetContentType,
            bottomSheetIsTransparent,
            bottomSheetSnapPoints,
            circleCenter,
            exchangeRate,
            shouldShowCreateActions,
            isLocationReady,
            isLocationUseDisclosureModalVisible,
            isMapReady,
            isMinLoadTimeComplete,
            isPreviewStripOpen,
            isUserNewish,
            isSearchThisLocationBtnVisible,
            isSearchLoading,
            isScrollEnabled,
            nearbySpaces,
            shouldFollowUserLocation,
            shouldRenderMapCircles,
        } = this.state;
        const { captureClickTarget, createMoment, location, map, navigation, notificationsHasUnread, route, updateTour, user } = this.props;
        const searchPredictionResults = map?.searchPredictions?.results || [];
        const isDropdownVisible = map?.searchPredictions?.isSearchDropdownVisible;
        const isAutoCompleteSearching = map?.searchPredictions?.isSearching;
        const hasNotifications = notificationsHasUnread;
        const isTouring = !!user?.settings?.isTouring;
        const mapFilters = {
            filtersAuthor: map.filtersAuthor,
            filtersCategory: map.filtersCategory,
            filtersVisibility: map.filtersVisibility,
        };
        const filteredEvents = this.getFilteredAreas(map.events, mapFilters, 'events');
        const filteredMoments = this.getFilteredAreas(map.moments, mapFilters, 'moments');
        const filteredSpaces = this.getFilteredAreas(map.spaces, mapFilters, 'spaces');

        return (
            <>
                <BaseStatusBar therrThemeName={this.props.user.settings?.mobileThemeName}/>
                <SafeAreaView edges={[]} style={this.theme.styles.safeAreaView} onStartShouldSetResponder={(event: any) => {
                    event.persist();
                    if (event?.target?._nativeTag) {
                        captureClickTarget(event?.target?._nativeTag);
                    }
                    return false;
                }}>
                    {!(isLocationReady && isMinLoadTimeComplete) ? (
                        <EarthLoader
                            visible={true}
                            speed={1.5}
                        />
                    ) : (
                        <>
                            {
                                isDropdownVisible &&
                                <SearchTypeAheadResults
                                    handleSelect={this.handleSearchSelect}
                                    isSearching={isAutoCompleteSearching}
                                    searchPredictionResults={searchPredictionResults}
                                    themeSearch={this.themeSearch}
                                />
                            }
                            <TherrMapView
                                animateToWithHelp={this.animateToWithHelp}
                                circleCenter={circleCenter}
                                expandBottomSheet={this.expandBottomSheet}
                                exchangeRate={exchangeRate}
                                route={route}
                                filteredEvents={filteredEvents}
                                filteredMoments={filteredMoments}
                                filteredSpaces={filteredSpaces}
                                mapRef={this.updateMapRef}
                                navigation={navigation}
                                onRegionChange={this.onRegionChange}
                                onRegionChangeComplete={this.updateRegion}
                                showAreaAlert={this.showAreaAlert}
                                onPreviewBottomSheetClose={this.onBottomSheetClose}
                                onPreviewBottomSheetOpen={this.onPreviewBottomSheetOpen}
                                onCreatePromptPress={this.handleCreatePromptPress}
                                nearestSpaceTitle={nearbySpaces?.[0]?.title}
                                shouldFollowUserLocation={shouldFollowUserLocation}
                                shouldRenderMapCircles={shouldRenderMapCircles}
                                isQuickReportOpen={bottomSheetContentType === 'quick-report'}
                                closeQuickReport={this.closeBottomSheet}
                                hideCreateActions={this.hideCreateActions}
                                isScrollEnabled={isScrollEnabled}
                                onMapLayout={this.onMapLayout}
                                // /* clustering */
                                // onClusterPress={this.onClusterPress}
                                updateCircleCenter={this.updateCircleCenter}
                            />
                        </>
                    )}
                    <QuickFiltersList
                        activeButtonId={activeQuickFilterId}
                        filterButtons={this.quickFilterButtons}
                        onSelect={this.handleQuickFilterSelect}
                        translate={this.translate}
                        themeButtons={this.themeButtons}
                    />
                    {
                        ((isSearchThisLocationBtnVisible || isSearchLoading) && !isDropdownVisible) &&
                        <SearchThisAreaButtonGroup
                            handleSearchLocation={this.handleSearchThisLocation}
                            isSearchLoading={isSearchLoading}
                            translate={this.translate}
                            themeButtons={this.themeButtons}
                        />
                    }
                </SafeAreaView>
                {
                    isLocationReady && isMinLoadTimeComplete && areButtonsVisible &&
                    <>
                        {
                            !areLayersVisible &&
                            <MapActionButtons
                                exchangeRate={exchangeRate}
                                filters={mapFilters}
                                goToMoments={this.goToMoments}
                                goToNotifications={this.goToNotifications}
                                hasNotifications={hasNotifications}
                                handleCreate={this.handleCreate}
                                handleMatchUp={this.handleMatchUpPress}
                                handleGpsRecenter={() => this.handleGpsRecenterPress()}
                                handleOpenMapFilters={this.handleOpenMapFiltersPress}
                                toggleCreateActions={this.toggleCreateActions}
                                toggleFollow={this.toggleMapFollow}
                                shouldShowCreateActions={shouldShowCreateActions}
                                isAuthorized={this.isUserAuthorized}
                                isCompact={isPreviewStripOpen && !this.isSpotlightTourActive()}
                                isFollowEnabled={shouldFollowUserLocation}
                                isGpsEnabled={location?.settings?.isGpsEnabled}
                                nearbySpaces={nearbySpaces}
                                recentEngagements={map.recentEngagements}
                                translate={this.translate}
                                theme={this.theme}
                                themeButtons={this.themeButtons}
                                themeConfirmModal={this.themeConfirmModal}
                                user={user}
                            />
                        }
                    </>
                }
                <LocationUseDisclosureModal
                    isVisible={isLocationUseDisclosureModalVisible}
                    translate={this.translate}
                    onRequestClose={this.toggleLocationUseDisclosure}
                    onSelect={this.handleLocationDisclosureSelect}
                    themeButtons={this.themeButtons}
                    themeDisclosure={this.themeDisclosure}
                />
                <TouringModal
                    isVisible={isTouring}
                    translate={this.translate}
                    onRequestClose={this.handleStopTouring}
                    themeTour={this.themeTour}
                    onFindFriends={this.onPressFindFriends}
                    user={user}
                />
                {
                    <BottomSheetPlus
                        sheetRef={(sheetRef: React.RefObject<BottomSheetMethods>) => { this.bottomSheetRef = sheetRef; }}
                        initialIndex={-1}
                        isTransparent={bottomSheetIsTransparent}
                        onClose={this.onBottomSheetClose}
                        themeBottomSheet={this.themeBottomSheet}
                        overrideSnapPoints={bottomSheetSnapPoints}
                    >
                        <MapBottomSheetContent
                            circleCenter={circleCenter}
                            contentType={bottomSheetContentType}
                            createMoment={createMoment}
                            navigation={navigation}
                            nearbySpaces={nearbySpaces}
                            onClose={this.closeBottomSheet}
                            theme={this.theme}
                            user={user}
                            themeBottomSheet={this.themeBottomSheet}
                            themeViewArea={this.themeViewArea}
                            translate={this.translate}
                        />
                    </BottomSheetPlus>
                }
                {
                    isMapReady && isMinLoadTimeComplete && this.isUserAuthenticated() &&
                    !user?.settings?.isNavigationTouring &&
                    isUserNewish &&
                    (!user?.settings?.navigationTourCount || user?.settings?.navigationTourCount < 1) &&
                    <MapTourRenderer
                        getCurrentScreen={this.getCurrentScreen}
                        updateTour={updateTour}
                        user={user}
                    />
                }
                {
                    isMapReady && isMinLoadTimeComplete && this.isUserAuthenticated() &&
                    route.params?.shouldStartNavigationTour &&
                    <MapTourRenderer
                        getCurrentScreen={this.getCurrentScreen}
                        immediate
                        navigation={navigation}
                        updateTour={updateTour}
                        user={user}
                    />
                }
                <MainButtonMenu
                    activeRoute="Map"
                    navigation={navigation}
                    onActionButtonPress={this.toggleMomentBtns}
                    onNearbyPress={this.toggleNearbySheet}
                    translate={this.translate}
                    user={user}
                    themeMenu={this.themeMenu}
                    themeName={this.props.user?.settings?.mobileThemeName}
                />
            </>
        );
    }
}

export default connect(mapStateToProps, mapDispatchToProps)(Map);
