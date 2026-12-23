import React, { Ref } from 'react';
import { Animated, Dimensions, StyleSheet, Text, View } from 'react-native';
import MapView, { PROVIDER_GOOGLE, Circle, Marker, MapPressEvent, MarkerPressEvent } from 'react-native-maps';
import ClusteredMapView from '../../components/ClusteredMapView';
import { connect } from 'react-redux';
import { bindActionCreators } from 'redux';
import { PushNotificationsService } from 'therr-react/services';
import { ITherrMapViewState as ITherrMapViewReduxState, INotificationsState, IReactionsState, IUserState } from 'therr-react/types';
import { MapActions, ReactionActions } from 'therr-react/redux/actions';
import { IAreaType, IContentState } from 'therr-js-utilities/types';
import { Content } from 'therr-js-utilities/constants';
import { getReadableDistance } from 'therr-js-utilities/location';
import { distanceTo, insideCircle, isLatLon } from 'geolocation-utils';
import ReactNativeHapticFeedback from 'react-native-haptic-feedback';
import { ILocationState } from '../../types/redux/location';
import translator from '../../utilities/translator';
import {
    ANIMATE_TO_REGION_DURATION_FAST,
    ANIMATE_TO_REGION_DURATION_VERY_FAST,
    ANIMATE_TO_REGION_DURATION_RAPID,
    INITIAL_LATITUDE_DELTA,
    INITIAL_LONGITUDE_DELTA,
    PRIMARY_LATITUDE_DELTA,
    PRIMARY_LONGITUDE_DELTA,
    DEFAULT_MOMENT_PROXIMITY,
    MIN_ZOOM_LEVEL,
    LOCATION_PROCESSING_THROTTLE_MS,
    SECONDARY_LATITUDE_DELTA,
    SECONDARY_LONGITUDE_DELTA,
    MAX_ANIMATION_LATITUDE_DELTA,
    MAX_ANIMATION_LONGITUDE_DELTA,
    MAX_DISTANCE_TO_NEARBY_SPACE,
    METERS_PER_MILE,
    HAPTIC_FEEDBACK_TYPE,
} from '../../constants';
import { buildStyles } from '../../styles';
import { buildStyles as buildBottomSheetStyles, areaPreviewCardHeight } from '../../styles/bottom-sheet';
import { buildStyles as buildViewAreaStyles } from '../../styles/user-content/areas/viewing';
import mapStyles from '../../styles/map';
import mapCustomStyle from '../../styles/map/googleCustom';
import MarkerIcon from './MarkerIcon';
import { getUserContentUri, isMyContent } from '../../utilities/content';
import { orderAreaPreviewStrip, rankAreaPreviews } from '../../utilities/feedRanking';
import { hasUsableCoords, isUsableCoordinate } from '../../utilities/coordinates';
import AreaDisplayCard from '../../components/UserContent/AreaDisplayCard';
import AreaCreatePromptCard from '../../components/UserContent/AreaCreatePromptCard';
import { isUserAuthenticated } from '../../utilities/authUtils';
import { canShowOwnLocationOnMap } from '../../utilities/requestOSPermissions';

const { width: viewPortWidth } = Dimensions.get('window');

const IS_SMALL_SCREEN = viewPortWidth < 400;
const CARD_HEIGHT = areaPreviewCardHeight;
const CARD_WIDTH = IS_SMALL_SCREEN ? viewPortWidth / 3 : CARD_HEIGHT - 70;
// NOTE: distanceTo() returns meters; getReadableDistance() expects miles. The conversion
// factor is shared via ../../constants so this file and utilities/feedRanking cannot drift.
//
// Height of the strip's title row, above the cards.
const PREVIEW_HEADER_HEIGHT = 22;
// const CARD_WIDTH = viewPortWidth / 4;
// const spaceBubbleWidth = viewPortWidth / 8;
// const MAX_CIRCLE_DIAMETER_SCALE = 2;

const hapticFeedbackOptions = {
    enableVibrateFallback: false,
    ignoreAndroidSystemSettings: false,
};

// Stable-reference marker anchor; inlining `{ x: 0.5, y: 0.5 }` made every
// Marker reconcile its props on every parent re-render.
const MARKER_ANCHOR = Object.freeze({ x: 0.5, y: 0.5 });
const EMPTY_MARKER_VIEW_STYLE = Object.freeze({});

interface IMapAreaMarkerProps {
    // ClusteredMapView identifies which children to cluster by the presence of a
    // top-level `coordinate` prop (see isMarkerElement in ClusteredMapView.tsx).
    // The `area` object already carries `latitude`/`longitude`, so it doubles as
    // the coordinate — passing the stable area reference (rather than a fresh
    // `{ latitude, longitude }` literal) keeps React.memo from reconciling.
    coordinate: { latitude: number; longitude: number };
    area: any;
    areaType: 'events' | 'moments' | 'spaces';
    onPress: (event: MarkerPressEvent) => void;
    theme: any;
}

// Memoized so unrelated parent re-renders (theme reload aside, region change,
// preview sheet toggle) skip reconciling the ~250-400 markers when the area
// reference and its sibling props haven't changed.
const MapAreaMarker = React.memo(function MapAreaMarker({ coordinate, area, areaType, onPress, theme }: IMapAreaMarkerProps) {
    return (
        <Marker
            anchor={MARKER_ANCHOR}
            coordinate={{
                longitude: coordinate.longitude,
                latitude: coordinate.latitude,
            }}
            onPress={onPress}
            stopPropagation={true}
            tracksViewChanges={false}
        >
            <View style={EMPTY_MARKER_VIEW_STYLE}>
                <MarkerIcon area={area} areaType={areaType} theme={theme} />
            </View>
        </Marker>
    );
});


interface ITherrMapViewDispatchProps {
    fetchMedia: Function;
    createOrUpdateMomentReaction: Function;
    createOrUpdateSpaceReaction: Function;
    updateUserCoordinates: Function;
    setSearchDropdownVisibility: Function;
}

interface IStoreProps extends ITherrMapViewDispatchProps {
    content: IContentState;
    location: ILocationState;
    map: ITherrMapViewReduxState;
    notifications: INotificationsState;
    reactions: IReactionsState;
    user: IUserState;
    onRegionChange: any;
    onRegionChangeComplete: any;
}

// Regular component props
export interface ITherrMapViewProps extends IStoreProps {
    animateToWithHelp: (doAnimate: any) => any;
    circleCenter: { longitude: number, latitude: number };
    exchangeRate: number;
    expandBottomSheet: any;
    filteredEvents: any[];
    filteredMoments: any[];
    filteredSpaces: any[];
    hideCreateActions: () => any;
    isQuickReportOpen: boolean;
    closeQuickReport: () => void;
    isScrollEnabled: boolean;
    onPreviewBottomSheetClose: any;
    onPreviewBottomSheetOpen: any;
    onMapLayout: any;
    /** Routed through Map.handleCreate so the prompt card inherits its EULA/GPS/auth gating. */
    onCreatePromptPress: () => any;
    mapRef: any;
    /** Title of the closest space, used to make the create prompt name a real place. */
    nearestSpaceTitle?: string;
    navigation: any;
    route: any;
    showAreaAlert: () => any;
    shouldFollowUserLocation: boolean;
    shouldRenderMapCircles: boolean;
    updateCircleCenter: (center: { longitude: number, latitude: number }) => any;
}

interface ITherrMapViewState {
    activeMoment: any;
    activeMomentDetails: any;
    activeSpace: any;
    activeSpaceDetails: any;
    areasInPreview: any[];
    areaInPreviewIndex: number;
    isMapReady: boolean;
    isPreviewBottomSheetVisible: boolean;
    lastLocationSendForProcessing?: number,
    lastLocationSendForProcessingCoords?: {
        longitude: number,
        latitude: number,
    },
}

const mapStateToProps = (state: any) => ({
    content: state.content,
    location: state.location,
    map: state.map,
    notifications: state.notifications,
    reactions: state.reactions,
    user: state.user,
});

const mapDispatchToProps = (dispatch: any) =>
    bindActionCreators(
        {
            fetchMedia: MapActions.fetchMedia,
            updateUserCoordinates: MapActions.updateUserCoordinates,
            setSearchDropdownVisibility: MapActions.setSearchDropdownVisibility,
            createOrUpdateMomentReaction: ReactionActions.createOrUpdateMomentReaction,
            createOrUpdateSpaceReaction: ReactionActions.createOrUpdateSpaceReaction,
        },
        dispatch
    );

class TherrMapView extends React.PureComponent<ITherrMapViewProps, ITherrMapViewState> {
    // NOTE: This class previously force-closed the preview strip whenever the map action
    // buttons were visible, making the two mutually exclusive. That is no longer correct —
    // the strip is expected to open on load with a create CTA still on screen, and
    // MapActionButtons handles the crowding with its compact mode instead. Closing on
    // navigation blur (see componentDidMount) already covers the case this guarded.

    private localeShort = 'en-US'; // TODO: Derive from user locale
    private mapViewRef: any;
    private scrollViewRef: any;
    private theme = buildStyles();
    private themeBottomSheet = buildBottomSheetStyles();
    private themeViewArea = buildViewAreaStyles();
    private translate: Function;
    private previewAnimation;
    private previewScrollIndex;
    private timeoutIdPreviewRegion;
    private unsubscribeBlurListener;
    private unsubscribeFocusListener;

    constructor(props) {
        super(props);

        this.state = {
            activeMoment: {},
            activeMomentDetails: {},
            activeSpace: {},
            activeSpaceDetails: {},
            areasInPreview: [],
            areaInPreviewIndex: -1,
            isMapReady: false,
            isPreviewBottomSheetVisible: false,
        };

        this.reloadTheme();
        this.translate = (key: string, params: any) =>
            translator(props.user.settings?.locale || 'en-us', key, params);
    }

    componentDidMount = () => {
        const { navigation } = this.props;
        this.previewAnimation = new Animated.Value(0, {
            useNativeDriver: true,
        });
        this.addAnimationListener();

        this.unsubscribeFocusListener = navigation.addListener('focus', () => {});

        this.unsubscribeBlurListener = navigation.addListener('blur', () => {
            // The parent owns the map action buttons and drops them to their compact,
            // lifted-clear-of-the-strip subset while the strip is open. Closing the strip
            // here without telling it stranded that layout: navigating back to the map left
            // two buttons floating above a strip that was no longer there, with no way to
            // get the rest back short of opening and closing the strip again.
            if (this.state.isPreviewBottomSheetVisible) {
                this.props.onPreviewBottomSheetClose();
            }
            this.setState({
                isPreviewBottomSheetVisible: false,
                areaInPreviewIndex: -1,
            });
        });
    };

    componentDidUpdate(prevProps: ITherrMapViewProps) {
        const { user } = this.props;

        if (prevProps.user?.settings?.mobileThemeName !== user?.settings?.mobileThemeName) {
            this.reloadTheme();
        }
    }

    componentWillUnmount() {
        if (this.unsubscribeBlurListener) {
            this.unsubscribeBlurListener();
        }
        if (this.unsubscribeFocusListener) {
            this.unsubscribeFocusListener();
        }
        this.removeAnimation();
        this.setState({
            isMapReady: false,
        });
    }

    reloadTheme = (shouldForceUpdate: boolean = false) => {
        const themeName = this.props.user.settings?.mobileThemeName;
        this.theme = buildStyles(themeName);
        this.themeBottomSheet = buildBottomSheetStyles(themeName);
        this.themeViewArea = buildViewAreaStyles(themeName);

        if (shouldForceUpdate) {
            this.forceUpdate();
        }
    };

    addAnimationListener = () => {
        this.previewAnimation.addListener(({ value }) => {
            const { areasInPreview } = this.state;
            if (areasInPreview.length && value) {
                let index = Math.floor(value / CARD_WIDTH + 0.2); // animate 20% away from landing on the next item
                if (index >= areasInPreview.length) {
                    index = areasInPreview.length - 1;
                }
                if (index <= 0) {
                    index = 0;
                }

                if (this.previewScrollIndex !== index) {
                    this.previewScrollIndex = index;
                    clearTimeout(this.timeoutIdPreviewRegion);
                    this.timeoutIdPreviewRegion = setTimeout(() => {
                        this.setState({
                            areaInPreviewIndex: index,
                        });
                        const { latitude, longitude } = areasInPreview[index] || {};
                        if (isUsableCoordinate(latitude) && isUsableCoordinate(longitude)) {
                            const { map } = this.props;
                            let animationLatitudeDelta = PRIMARY_LATITUDE_DELTA * 2;
                            let animationLongitudeDelta = PRIMARY_LONGITUDE_DELTA * 2;

                            if (map?.latitudeDelta && map?.latitudeDelta <= MAX_ANIMATION_LATITUDE_DELTA) {
                                animationLatitudeDelta = map?.latitudeDelta;
                            }
                            if (map?.longitudeDelta && map?.longitudeDelta <= MAX_ANIMATION_LONGITUDE_DELTA) {
                                animationLongitudeDelta = map?.longitudeDelta;
                            }

                            const loc = {
                                latitude: latitude - (animationLatitudeDelta / 7),
                                longitude,
                                latitudeDelta: animationLatitudeDelta,
                                longitudeDelta: animationLongitudeDelta,
                            };
                            this.props.animateToWithHelp(
                                () => this.mapViewRef && this.mapViewRef.animateToRegion(loc, ANIMATE_TO_REGION_DURATION_VERY_FAST)
                            );
                        }
                    }, 50);
                }
            }
        });
    };

    removeAnimation = () => {
        // Reset value and listeners without replacing the Animated.Value reference,
        // so the onScroll binding in the ScrollView stays valid
        this.previewAnimation.removeAllListeners();
        this.previewAnimation.setValue(0);
        clearTimeout(this.timeoutIdPreviewRegion);
        this.previewScrollIndex = 0;
    };

    getAreaDetails = (area) => new Promise((resolve) => {
        const { user } = this.props;
        const details: any = {
            ...area,
        };

        if (isMyContent(area, user)) {
            details.userDetails = user.details;
        }

        return resolve(details);
    });

    onPoiClick = (e) => {
        if (hasUsableCoords(e?.nativeEvent?.coordinate)) {
            const passThroughEvent: any = {
                nativeEvent: {
                    coordinate: {
                        latitude: e?.nativeEvent?.coordinate?.latitude,
                        longitude: e?.nativeEvent?.coordinate?.longitude,
                    },
                },
            };
            this.handleMapPress(passThroughEvent);
        }
    };

    /**
     * On press handler for any map press. Handles pressing an area, and determines when view or bottom-sheet menu to open
     */
    handleMapPress = (event: MapPressEvent | MarkerPressEvent, shouldToggleOnly = false, restoreScrollIndex = 0) => {
        if (this.props.isQuickReportOpen) {
            this.props.closeQuickReport();
            return;
        }

        const { nativeEvent } = event;
        const {
            circleCenter,
            createOrUpdateMomentReaction,
            createOrUpdateSpaceReaction,
            // filteredEvents, // TODO
            filteredMoments,
            filteredSpaces,
            navigation,
            setSearchDropdownVisibility,
            user,
        } = this.props;

        this.props.hideCreateActions();

        setSearchDropdownVisibility(false);

        if (shouldToggleOnly) {
            // This is a bit of a hack when mapRef.props.onPress is called from Map/index
            return this.openPreviewBottomSheet(nativeEvent.coordinate, restoreScrollIndex);
        }

        const pressedSpaces: any[] = filteredSpaces.filter((space: any) => {
            if (!space.longitude || !space.latitude) {
                return false;
            }
            return insideCircle(nativeEvent.coordinate, {
                lon: space.longitude,
                lat: space.latitude,
            }, space.radius);
        });

        if (pressedSpaces.length) {
            ReactNativeHapticFeedback.trigger(HAPTIC_FEEDBACK_TYPE, hapticFeedbackOptions);

            this.setState({
                activeMoment: {},
                activeMomentDetails: {},
            });

            const selectedSpace = pressedSpaces[0];

            const distToCenter = distanceTo({
                lon: circleCenter.longitude,
                lat: circleCenter.latitude,
            }, {
                lon: selectedSpace.longitude,
                lat: selectedSpace.latitude,
            });
            const isProximitySatisfied = distToCenter - selectedSpace.radius <= selectedSpace.maxProximity;
            if (!isProximitySatisfied
                && !isMyContent(selectedSpace, user)
                && !(this.isAreaActivated('spaces', selectedSpace) && !selectedSpace.doesRequireProximityToView)) {
                // Deny activation
                this.props.showAreaAlert();
            } else {
                // Activate space
                createOrUpdateSpaceReaction(selectedSpace.id, {
                    userViewCount: 1,
                    userHasActivated: true,
                }).then(() => {
                    this.getAreaDetails(selectedSpace)
                        .then((details) => {
                            this.setState({
                                activeSpace: selectedSpace,
                                activeSpaceDetails: details,
                            }, () => {
                                // navigation.navigate('ViewSpace', {
                                //     isMyContent: isMyContent(selectedSpace, user),
                                //     space: selectedSpace,
                                //     spaceDetails: details,
                                // });
                                // Showing a preview is a better experience then jumping right to the space
                                const loc = {
                                    longitude: selectedSpace.longitude,
                                    latitude: selectedSpace.latitude,
                                    latitudeDelta: PRIMARY_LATITUDE_DELTA * 2,
                                    longitudeDelta: PRIMARY_LONGITUDE_DELTA * 2,
                                };
                                this.props.animateToWithHelp(
                                    () => this.mapViewRef && this.mapViewRef.animateToRegion(loc, ANIMATE_TO_REGION_DURATION_RAPID)
                                );
                                this.togglePreviewBottomSheet(nativeEvent.coordinate, selectedSpace.id);
                            });
                        })
                        .catch(() => {
                            // TODO: Add error handling
                            console.log('Failed to get space details!');
                        });
                });
            }
        } else {
            this.setState({
                activeSpace: {},
                activeSpaceDetails: {},
            });

            const pressedMoments: any[] = filteredMoments.filter((moment: any) => {
                if (!moment.longitude || !moment.latitude) {
                    return false;
                }
                return insideCircle(nativeEvent.coordinate, {
                    lon: moment.longitude,
                    lat: moment.latitude,
                }, moment.radius);
            });

            // TODO: Allow viewing public moments?
            if (pressedMoments.length > 1) {
                // Multiple overlapping moments: show preview bottom sheet for user to pick
                ReactNativeHapticFeedback.trigger(HAPTIC_FEEDBACK_TYPE, hapticFeedbackOptions);
                this.setState({
                    activeMoment: {},
                    activeMomentDetails: {},
                });
                this.togglePreviewBottomSheet(nativeEvent.coordinate, undefined, 0, pressedMoments);
            } else if (pressedMoments.length === 1) {
                const selectedMoment = pressedMoments[0];

                // this.props.expandBottomSheet();

                const distToCenter = distanceTo({
                    lon: circleCenter.longitude,
                    lat: circleCenter.latitude,
                }, {
                    lon: selectedMoment.longitude,
                    lat: selectedMoment.latitude,
                });
                const isProximitySatisfied = distToCenter - selectedMoment.radius <= selectedMoment.maxProximity;
                if (!isProximitySatisfied
                    && !isMyContent(selectedMoment, user)
                    && !(this.isAreaActivated('moments', selectedMoment) && !selectedMoment.doesRequireProximityToView)) {
                    // Deny activation
                    this.props.showAreaAlert();
                } else if (isUserAuthenticated(user)) {
                    // Activate moment
                    createOrUpdateMomentReaction(selectedMoment.id, {
                        userViewCount: 1,
                        userHasActivated: true,
                    }, selectedMoment.fromUserId, user.details.userName);
                    this.getAreaDetails(selectedMoment)
                        .then((details) => {
                            this.setState({
                                activeMoment: selectedMoment,
                                activeMomentDetails: details,
                            }, () => {
                                // TODO: Consider requiring location to view an area
                                navigation.navigate('ViewMoment', {
                                    isMyContent: isMyContent(selectedMoment, user),
                                    moment: selectedMoment,
                                    momentDetails: details,
                                });
                            });
                        })
                        .catch(() => {
                            // TODO: Add error handling
                            console.log('Failed to get moment details!');
                        });
                }
            } else {
                this.togglePreviewBottomSheet(nativeEvent.coordinate);
                this.setState({
                    activeMoment: {},
                    activeMomentDetails: {},
                });
            }
        }
    };

    openPreviewBottomSheet = (pressedCoords: { latitude: number, longitude: number }, restoreScrollIndex = 0) => {
        this.setState({
            isPreviewBottomSheetVisible: false,
            areaInPreviewIndex: -1,
        }, () => this.togglePreviewBottomSheet(pressedCoords, undefined, restoreScrollIndex));
    };

    togglePreviewBottomSheet = (
        pressedCoords: { latitude: number, longitude: number },
        pressedAreaId?: any, restoreScrollIndex = 0, overlappingAreas?: any[],
    ) => {
        const { areasInPreview, isPreviewBottomSheetVisible } = this.state;
        // Reset to zero to review marker highlight
        this.removeAnimation();
        this.addAnimationListener();

        if ((isPreviewBottomSheetVisible && pressedAreaId) || !isLatLon({
            lon: pressedCoords.longitude,
            lat: pressedCoords.latitude,
        })) {
            return;
        }

        let modifiedAreasInPreview = [...areasInPreview];
        if (!isPreviewBottomSheetVisible) {
            // TODO: Fetch media
            const { content, filteredEvents, filteredMoments, filteredSpaces, location } = this.props;

            // When overlapping areas are provided (e.g. multiple moments at same location), use them directly.
            // Otherwise moments are included alongside spaces and events: they carry the strongest
            // recency signal on the map, and they are the content type the strip exists to encourage.
            const baseAreas = overlappingAreas?.length
                ? overlappingAreas
                : filteredSpaces.concat(filteredEvents).concat(filteredMoments);

            // Label with user's location if available, but score against distance from pressedCoord
            const areasWithDistance = baseAreas
                .filter((a: any) => hasUsableCoords(a)).map((area: any) => {
                    const milesFromPress = distanceTo({
                        lon: pressedCoords.longitude,
                        lat: pressedCoords.latitude,
                    }, {
                        lon: area.longitude,
                        lat: area.latitude,
                    }) / METERS_PER_MILE;
                    const milesFromUser = !hasUsableCoords(location?.user)
                        ? milesFromPress
                        : distanceTo({
                            lon: location?.user?.longitude,
                            lat: location?.user?.latitude,
                        }, {
                            lon: area.longitude,
                            lat: area.latitude,
                        }) / METERS_PER_MILE;
                    return {
                        ...area,
                        distanceFromUser: milesFromUser,
                        distanceFromPress: milesFromPress,
                    };
                });

            // Proximity blended with recent activity, rather than proximity alone. Spaces
            // draw their recency from moments posted at them, so filteredMoments is passed
            // even when the strip is showing an explicitly-provided overlapping set.
            const sortedAreasWithDistance = rankAreaPreviews(areasWithDistance, filteredMoments);

            const missingMedias: {
                path: string;
                type: string;
            }[] = [];

            modifiedAreasInPreview = orderAreaPreviewStrip(sortedAreasWithDistance, {
                pressedAreaId,
                pressedAreaRadiusMeters: MAX_DISTANCE_TO_NEARBY_SPACE,
                hasExplicitAreas: !!overlappingAreas?.length,
            });

            modifiedAreasInPreview.forEach((area: any) => {
                if (area.medias?.length) {
                    area.medias
                        .forEach((media) => {
                            if (media.type === Content.mediaTypes.USER_IMAGE_PRIVATE && !content?.media[media.path]) {
                                missingMedias.push(media);
                            }
                        });
                }

                area.distance = getReadableDistance(area.distanceFromUser);
            });
            if (missingMedias.length) {
                this.fetchPrivateMedia(missingMedias);
            }
            // Opens even with zero areas. The strip always renders a create-prompt card, so
            // an empty result is now the "be the first to post here" state rather than a
            // silent no-op that left the user staring at a bare map.
            this.props.onPreviewBottomSheetOpen();
        } else {
            this.props.onPreviewBottomSheetClose();
            this.removeAnimation();
        }

        const shouldOpen = !isPreviewBottomSheetVisible;
        this.setState({
            areasInPreview: modifiedAreasInPreview,
            isPreviewBottomSheetVisible: shouldOpen,
        }, () => {
            if (shouldOpen && restoreScrollIndex > 0) {
                const scrollToIndex = Math.min(restoreScrollIndex, modifiedAreasInPreview.length - 1);
                // Wait for the ScrollView to mount/layout before scrolling
                setTimeout(() => {
                    this.scrollViewRef?.scrollTo?.({ x: scrollToIndex * CARD_WIDTH, animated: false });
                    this.previewScrollIndex = scrollToIndex;
                }, 100);
            }
        });
    };

    handleCreatePromptPress = () => {
        const { onCreatePromptPress } = this.props;

        ReactNativeHapticFeedback.trigger(HAPTIC_FEEDBACK_TYPE, hapticFeedbackOptions);
        onCreatePromptPress();
    };

    isAreaActivated = (type: IAreaType, area) => {
        const { reactions, user } = this.props;

        if (isMyContent(area, user)) {
            return true;
        }

        if (type === 'events') {
            return !!reactions.myEventReactions[area.id];
        }

        if (type === 'moments') {
            return !!reactions.myMomentReactions[area.id];
        }

        return !!reactions.mySpaceReactions[area.id];
    };

    onUserLocationChange = (event) => {
        const {
            lastLocationSendForProcessing,
            lastLocationSendForProcessingCoords,
        } = this.state;
        const {
            map,
            shouldFollowUserLocation,
            updateUserCoordinates,
            updateCircleCenter,
            location,
            user,
        } = this.props;
        const coords = {
            latitude: event.nativeEvent.coordinate.latitude,
            longitude: event.nativeEvent.coordinate.longitude,
        };

        if (coords.latitude !== location?.user?.latitude || coords.longitude !== location?.user?.longitude) {
            updateUserCoordinates(coords);
        }

        // TODO: Add throttle
        updateCircleCenter(coords);

        if (shouldFollowUserLocation) {
            const loc = {
                latitude: coords.latitude,
                longitude: coords.longitude,
                latitudeDelta: PRIMARY_LATITUDE_DELTA,
                longitudeDelta: PRIMARY_LONGITUDE_DELTA,
            };
            this.props.animateToWithHelp(() => this.mapViewRef && this.mapViewRef.animateToRegion(loc, ANIMATE_TO_REGION_DURATION_FAST));
        }


        if (!map.hasUserLocationLoaded) {
            return;
        }

        if (lastLocationSendForProcessing) {
            if (Date.now() - lastLocationSendForProcessing <= LOCATION_PROCESSING_THROTTLE_MS) {
                return;
            }

            if (lastLocationSendForProcessingCoords) {
                const timeOfTravel = Date.now() - lastLocationSendForProcessing;
                const distanceTraveledMeters = distanceTo({
                    lon: coords.longitude,
                    lat: coords.latitude,
                }, {
                    lon: lastLocationSendForProcessingCoords.longitude,
                    lat: lastLocationSendForProcessingCoords.latitude,
                });
                const kmPerHour = distanceTraveledMeters / (timeOfTravel * 60 * 60);

                if (distanceTraveledMeters < 5) {
                    return;
                }

                if (kmPerHour > 15) { // Don't send location until user slows down to a walking pace
                    return;
                }
            }
        }

        if (coords.latitude !== location?.user?.latitude || coords.longitude !== location?.user?.longitude) {
            // Send location to backend for processing
            if (isUserAuthenticated(user) && lastLocationSendForProcessing) {
                PushNotificationsService.postLocationChange({
                    longitude: coords.longitude,
                    latitude: coords.latitude,
                    lastLocationSendForProcessing,
                    radiusOfAwareness: map.radiusOfAwareness,
                    radiusOfInfluence: map.radiusOfInfluence,
                });
            }
        }

        this.setState({
            lastLocationSendForProcessing: Date.now(),
            lastLocationSendForProcessingCoords: {
                longitude: coords.longitude,
                latitude: coords.latitude,
            },
        });
    };

    onClusterPress = (/* cluster, markers */) => {
        // if (Platform.OS === 'android') {
        // }
    };

    fetchPrivateMedia = (medias: {
        path: string;
        type: string;
    }[]) => {
        const { fetchMedia, user } = this.props;
        if (medias.length && isUserAuthenticated(user)) {
            return fetchMedia(undefined, medias).catch((err) => {
                console.log(err);
            });
        }
        return Promise.resolve();
    };

    getMomentCircleFillColor = (moment) => {
        const { user } = this.props;
        const { activeMoment } = this.state;

        if (isMyContent(moment, user)) {
            if (moment.id === activeMoment.id) {
                return this.theme.colors.map.myMomentsCircleFillActive;
            }

            return this.theme.colors.map.myMomentsCircleFill;
        }

        if (this.isAreaActivated('moments', moment)) {
            return this.theme.colors.map.momentsCircleFill;
        }

        // Not yet activated/discovered
        return this.theme.colors.map.undiscoveredMomentsCircleFill;
    };

    getSpaceCircleFillColor = (space) => {
        const { user } = this.props;
        const { activeSpace } = this.state;

        if (isMyContent(space, user)) {
            if (space.id === activeSpace.id) {
                return this.theme.colors.map.mySpacesCircleFillActive;
            }

            return this.theme.colors.map.mySpacesCircleFill;
        }

        if (this.isAreaActivated('spaces', space)) {
            return this.theme.colors.map.spacesCircleFill;
        }

        // Not yet activated/discovered
        return this.theme.colors.map.undiscoveredSpacesCircleFill;
    };

    getMomentCircleStrokeColor = (moment) => {
        const { user } = this.props;

        if (isMyContent(moment, user)) {
            return this.theme.colors.map.myMomentsCircleStroke;
        }

        if (this.isAreaActivated('moments', moment)) {
            return this.theme.colors.map.momentsCircleStroke;
        }

        // Not yet activated/discovered
        return this.theme.colors.map.undiscoveredMomentsCircleStroke;
    };

    getSpaceCircleStrokeColor = (space) => {
        const { user } = this.props;

        if (isMyContent(space, user)) {
            return this.theme.colors.map.mySpacesCircleStroke;
        }

        if (this.isAreaActivated('spaces', space)) {
            return this.theme.colors.map.spacesCircleStroke;
        }

        // Not yet activated/discovered
        return this.theme.colors.map.undiscoveredSpacesCircleStroke;
    };

    getLatitudeDelta = () => {
        const { map, route, user } = this.props;
        // `isUsableCoordinate`, not truthiness: a route param of exactly 0 is a real
        // latitude, and dropping it here picks the wrong zoom for the region the
        // caller asked for.
        if (isUsableCoordinate(route.params?.latitude)) {
            return SECONDARY_LATITUDE_DELTA;
        }

        if (isUsableCoordinate(user?.details?.lastKnownLatitude)
            && isUsableCoordinate(user?.details?.lastKnownLongitude)) {
            return MAX_ANIMATION_LATITUDE_DELTA;
        }
        return map.hasUserLocationLoaded ? PRIMARY_LATITUDE_DELTA : INITIAL_LATITUDE_DELTA;
    };

    getLongitudeDelta = () => {
        const { map, route, user } = this.props;
        if (isUsableCoordinate(route.params?.longitude)) {
            return SECONDARY_LONGITUDE_DELTA;
        }

        if (isUsableCoordinate(user?.details?.lastKnownLatitude)
            && isUsableCoordinate(user?.details?.lastKnownLongitude)) {
            return MAX_ANIMATION_LONGITUDE_DELTA;
        }
        return map.hasUserLocationLoaded ? PRIMARY_LONGITUDE_DELTA : INITIAL_LONGITUDE_DELTA;
    };

    goToArea = (area: any) => {
        const { circleCenter, createOrUpdateMomentReaction, navigation, user } = this.props;

        // TODO: Activate spaces on click
        this.getAreaDetails(area)
            .then((details) => {
                const previewScrollIndex = this.previewScrollIndex || 0;
                if (area?.areaType === 'events') {
                    navigation.navigate('ViewEvent', {
                        isMyContent: isMyContent(area, user),
                        previousView: 'Map',
                        previewScrollIndex,
                        event: area,
                        eventDetails: details,
                    });
                } else if (area?.areaType === 'spaces') {
                    navigation.navigate('ViewSpace', {
                        isMyContent: isMyContent(area, user),
                        previousView: 'Map',
                        previewScrollIndex,
                        space: area,
                        spaceDetails: details,
                    });
                } else if (area?.areaType === 'moments') {
                    const distToCenter = distanceTo({
                        lon: circleCenter.longitude,
                        lat: circleCenter.latitude,
                    }, {
                        lon: area.longitude,
                        lat: area.latitude,
                    });
                    const isProximitySatisfied = distToCenter - area.radius <= area.maxProximity;
                    if (!isProximitySatisfied
                        && !isMyContent(area, user)
                        && !(this.isAreaActivated('moments', area) && !area.doesRequireProximityToView)) {
                        this.props.showAreaAlert();
                    } else if (isUserAuthenticated(user)) {
                        createOrUpdateMomentReaction(area.id, {
                            userViewCount: 1,
                            userHasActivated: true,
                        }, area.fromUserId, user.details.userName);
                        this.setState({
                            activeMoment: area,
                            activeMomentDetails: details,
                        }, () => {
                            navigation.navigate('ViewMoment', {
                                isMyContent: isMyContent(area, user),
                                previousView: 'Map',
                                previewScrollIndex,
                                moment: area,
                                momentDetails: details,
                            });
                        });
                    }
                }
            })
            .catch(() => {
                // TODO: Add error handling
                console.log('Failed to get space details!');
            });
    };

    updateOuterMapRef = (ref: Ref<MapView>) => {
        this.props.mapRef(ref);
    };

    onMapLayout = () => {
        this.setState({ isMapReady: true });
        this.props.onMapLayout();
    };

    render() {
        const {
            circleCenter,
            content,
            exchangeRate,
            filteredEvents,
            filteredMoments,
            filteredSpaces,
            isScrollEnabled,
            nearestSpaceTitle,
            shouldFollowUserLocation,
            shouldRenderMapCircles,
            map,
        } = this.props;
        const { areasInPreview, areaInPreviewIndex, isPreviewBottomSheetVisible, isMapReady } = this.state;
        const animatedOverlayHeight = CARD_HEIGHT
            + this.themeBottomSheet.styles.scrollViewOuterContainer.bottom;
        // States what the strip is showing, so the map has a value proposition on load
        // rather than an unexplained row of cards.
        let previewHeaderLabel = this.translate('pages.map.preview.nothingNearby');
        if (areasInPreview.length === 1) {
            previewHeaderLabel = this.translate('pages.map.preview.activeNearbyOne');
        } else if (areasInPreview.length > 1) {
            previewHeaderLabel = this.translate('pages.map.preview.activeNearby', { count: areasInPreview.length });
        }
        // This converts degrees to miles then miles to meters (divided by 10)
        const focusedAreaRadius = Math.abs(((map?.longitudeDelta || 0) * 69 * METERS_PER_MILE) / 12);
        const unfocusedAreaRadius = focusedAreaRadius / 2;

        return (
            <>
                <ClusteredMapView
                    ref={(ref: any) => { this.updateOuterMapRef(ref); this.mapViewRef = ref; }}
                    provider={PROVIDER_GOOGLE}
                    style={mapStyles.mapView}
                    customMapStyle={mapCustomStyle}
                    initialRegion={{
                        latitude: circleCenter.latitude,
                        longitude: circleCenter.longitude,
                        latitudeDelta: this.getLatitudeDelta(),
                        longitudeDelta: this.getLongitudeDelta(),
                    }}
                    onPress={this.handleMapPress}
                    onPoiClick={this.onPoiClick}
                    onRegionChange={this.props.onRegionChange}
                    onRegionChangeComplete={this.props.onRegionChangeComplete}
                    onUserLocationChange={this.onUserLocationChange}
                    showsUserLocation={canShowOwnLocationOnMap(this.props.location?.permissions)}
                    showsBuildings={true}
                    showsMyLocationButton={false}
                    showsCompass={false}
                    followsUserLocation={shouldFollowUserLocation}
                    scrollEnabled={isScrollEnabled}
                    minZoomLevel={MIN_ZOOM_LEVEL}
                    /* clustering */
                    clusterColor={this.theme.colors.brandingBlueGreen}
                    clusterFontFamily={this.theme.styles.headerTitleStyle.fontFamily}
                    clusterTextColor={this.theme.colors.brandingWhite}
                    onClusterPress={this.onClusterPress}
                    onLayout={this.onMapLayout}
                    animationEnabled={false}
                    spiderLineColor="#FF0000"
                >
                    {
                        isMapReady &&
                        <Circle
                            center={circleCenter}
                            radius={DEFAULT_MOMENT_PROXIMITY} /* meters */
                            strokeWidth={1}
                            strokeColor={this.theme.colors.secondary}
                            fillColor={this.theme.colors.map.userCircleFill}
                            zIndex={0}
                        />
                    }
                    {
                        isMapReady && filteredEvents.map((event: any) => (
                            <MapAreaMarker
                                key={event.id}
                                coordinate={event}
                                area={event}
                                areaType="events"
                                onPress={this.handleMapPress}
                                theme={this.theme}
                            />
                        ))
                    }
                    {
                        isMapReady && filteredMoments.map((moment: any) => (
                            <MapAreaMarker
                                key={moment.id}
                                coordinate={moment}
                                area={moment}
                                areaType="moments"
                                onPress={this.handleMapPress}
                                theme={this.theme}
                            />
                        ))
                    }
                    {
                        // (!areasInPreview?.length || Platform.OS === 'android') &&
                        isMapReady && filteredSpaces.map((space: any) => (
                            <MapAreaMarker
                                key={space.id}
                                coordinate={space}
                                area={space}
                                areaType="spaces"
                                onPress={this.handleMapPress}
                                theme={this.theme}
                            />
                        ))
                    }
                    {/* {
                        isMapReady && Platform.OS !== 'android' && areasInPreview.map((space: any, index) => {
                            const inputRange = [
                                (index - 1) * CARD_WIDTH,
                                index * CARD_WIDTH,
                                (index + 1) * CARD_WIDTH,
                            ];
                            const scale = this.previewAnimation.interpolate({
                                inputRange,
                                outputRange: [1, MAX_CIRCLE_DIAMETER_SCALE, 1],
                                extrapolate: 'clamp',
                            });
                            const opacity = this.previewAnimation.interpolate({
                                inputRange,
                                outputRange: [0.35, 1, 0.35],
                                extrapolate: 'clamp',
                            });
                            const scaleStyle = {
                                transform: [
                                    {
                                        scale: scale || 1,
                                    },
                                ],
                            };
                            const opacityStyle = {
                                opacity: opacity || 0.35,
                            };

                            return (
                                <Marker
                                    anchor={{
                                        x: 0.5,
                                        y: 0.5,
                                    }}
                                    key={space.id}
                                    coordinate={{
                                        longitude: space.longitude,
                                        latitude: space.latitude,
                                    }}
                                    onPress={this.handleMapPress}
                                    stopPropagation={true}
                                    // Note: Supposedly affects performance but not sure the implications. Causes Android flicker
                                    tracksViewChanges={(Platform.OS !== 'android')}
                                    zIndex={(index + 1) * 2}
                                >
                                    <Animated.View style={[{
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                        width: (spaceBubbleWidth * MAX_CIRCLE_DIAMETER_SCALE),
                                        height: (spaceBubbleWidth * MAX_CIRCLE_DIAMETER_SCALE),
                                        zIndex: index + 1,
                                    }, opacityStyle]}>
                                        <Animated.View style={[{
                                            width: spaceBubbleWidth,
                                            height: spaceBubbleWidth,
                                            borderRadius: spaceBubbleWidth / 2,
                                            backgroundColor: 'rgba(170,10,170, 0.3)',
                                            position: 'absolute',
                                            borderWidth: 1,
                                            borderColor: 'rgba(170,10,170, 0.5)',
                                        }, scaleStyle]} />
                                        <MarkerIcon area={space} areaType="spaces" theme={this.theme} />
                                    </Animated.View>
                                </Marker>
                            );
                        })
                    } */}
                    {
                        isMapReady
                            // && Platform.OS === 'android'
                            && areasInPreview.map((space: any, idx) => {
                                return (
                                    <Circle
                                        key={space.id}
                                        center={{
                                            longitude: space.longitude,
                                            latitude: space.latitude,
                                        }}
                                        radius={idx === areaInPreviewIndex ? focusedAreaRadius : unfocusedAreaRadius} /* meters */
                                        strokeWidth={idx === areaInPreviewIndex ? 2 : 1}
                                        strokeColor={idx === areaInPreviewIndex ? 'rgba(170,10,170, 0.5)' : 'rgba(170,10,170, 0.12)'}
                                        fillColor={idx === areaInPreviewIndex ? 'rgba(170,10,170, 0.35)' : 'rgba(170,10,170, 0.08)'}
                                        zIndex={1}
                                    />
                                );
                            })
                    }
                    {
                        isMapReady && shouldRenderMapCircles && filteredMoments.map((moment: any) => {
                            return (
                                <Circle
                                    key={moment.id}
                                    center={{
                                        longitude: moment.longitude,
                                        latitude: moment.latitude,
                                    }}
                                    radius={moment.radius} /* meters */
                                    strokeWidth={0}
                                    strokeColor={this.getMomentCircleStrokeColor(moment)}
                                    fillColor={this.getMomentCircleFillColor(moment)}
                                    zIndex={1}
                                />
                            );
                        })
                    }
                    {
                        isMapReady && shouldRenderMapCircles && filteredSpaces.map((space: any) => {
                            return (
                                <Circle
                                    key={space.id}
                                    center={{
                                        longitude: space.longitude,
                                        latitude: space.latitude,
                                    }}
                                    radius={space.radius} /* meters */
                                    strokeWidth={0}
                                    strokeColor={this.getSpaceCircleStrokeColor(space)}
                                    fillColor={this.getSpaceCircleFillColor(space)}
                                    zIndex={1}
                                />
                            );
                        })
                    }
                </ClusteredMapView>
                {
                    isPreviewBottomSheetVisible &&
                    <View style={[this.themeBottomSheet.styles.scrollViewOuterContainer, {
                        height: animatedOverlayHeight + PREVIEW_HEADER_HEIGHT + 3, // Add for box shadow
                    }]}>
                        <View style={localStyles.previewHeader}>
                            <Text style={[localStyles.previewHeaderText, { color: this.theme.colors.brandingWhite }]}>
                                {previewHeaderLabel}
                            </Text>
                        </View>
                        <Animated.ScrollView
                            ref={(ref) => { this.scrollViewRef = ref; }}
                            horizontal
                            removeClippedSubviews={false}
                            scrollEventThrottle={16}
                            showsHorizontalScrollIndicator={false}
                            snapToInterval={CARD_WIDTH}
                            onScroll={Animated.event(
                                [
                                    {
                                        nativeEvent: {
                                            contentOffset: {
                                                x: this.previewAnimation,
                                            },
                                        },
                                    },
                                ],
                                {
                                    useNativeDriver: true,
                                }
                            )}
                            style={[
                                this.themeBottomSheet.styles.scrollView,
                                {
                                    backgroundColor: 'transparent',
                                },
                            ]}
                            contentContainerStyle={[this.themeBottomSheet.styles.scrollViewContainer, {
                                paddingRight: viewPortWidth - CARD_WIDTH,
                                height: animatedOverlayHeight,
                            }]}
                        // snapToAlignment="start"
                        >
                            {
                                areasInPreview.map((area, idx) => {
                                    // Use the cacheable api-gateway media endpoint when image is public otherwise fallback to signed url
                                    const mediaPath = area.medias?.[0]?.path;
                                    const mediaType = area.medias?.[0]?.type;
                                    const areaMedia = mediaPath && mediaType === Content.mediaTypes.USER_IMAGE_PUBLIC
                                        ? getUserContentUri(area.medias[0], CARD_HEIGHT,  CARD_WIDTH)
                                        : content?.media[mediaPath];
                                    return (
                                        <AreaDisplayCard
                                            area={area}
                                            areaMedia={areaMedia}
                                            cardWidth={CARD_WIDTH}
                                            cardHeight={CARD_HEIGHT}
                                            isDarkMode={false}
                                            key={area.id}
                                            isFocused={areaInPreviewIndex === idx}
                                            onPress={this.goToArea}
                                            theme={this.theme}
                                            themeViewArea={this.themeViewArea}
                                            translate={this.translate}
                                            exchangeRate={exchangeRate}
                                        />
                                    );
                                })
                            }
                            <AreaCreatePromptCard
                                cardWidth={CARD_WIDTH}
                                cardHeight={CARD_HEIGHT}
                                nearestSpaceTitle={nearestSpaceTitle}
                                onPress={this.handleCreatePromptPress}
                                theme={this.theme}
                                themeViewArea={this.themeViewArea}
                                translate={this.translate}
                            />
                        </Animated.ScrollView>
                    </View>
                }
            </>
        );
    }
}

const localStyles = StyleSheet.create({
    previewHeader: {
        height: PREVIEW_HEADER_HEIGHT,
        justifyContent: 'center',
        paddingHorizontal: 14,
    },
    previewHeaderText: {
        fontSize: 13,
        fontWeight: '700',
        // The strip floats over the map, so the label needs its own contrast.
        textShadowColor: 'rgba(0, 0, 0, 0.75)',
        textShadowOffset: { width: 0, height: 1 },
        textShadowRadius: 3,
    },
});

export default connect(mapStateToProps, mapDispatchToProps)(TherrMapView);
