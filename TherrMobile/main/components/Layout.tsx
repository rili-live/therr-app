import React from 'react';
import axios from 'axios';
import qs from 'qs';
import {
    AppState,
    AppStateStatus,
    Image,
    Linking,
    NativeModules,
    NativeEventSubscription,
    PermissionsAndroid,
    Platform,
    Alert,
} from 'react-native';
import { checkMultiple, PERMISSIONS } from 'react-native-permissions';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import { appleAuth } from '@invertase/react-native-apple-authentication';
import { getAnalytics, logEvent, logScreenView } from '@react-native-firebase/analytics';
import { getCrashlytics, log as crashlyticsLog, recordError, setUserId as setCrashlyticsUserId } from '@react-native-firebase/crashlytics';
import {
    getInitialNotification,
    getMessaging,
    getToken,
    hasPermission,
    onMessage,
    onNotificationOpenedApp,
    registerDeviceForRemoteMessages,
    AuthorizationStatus,
} from '@react-native-firebase/messaging';
import SplashScreen from 'react-native-bootsplash';
import notifee, { Event, EventType } from '@notifee/react-native';
import DeviceInfo from 'react-native-device-info';
import { MessagesService, UsersService } from 'therr-react/services';
import { AccessCheckType, IContentState, IForumsState, INotificationsState, IUserState } from 'therr-react/types';
import { ContentActions, ForumActions, NotificationActions, SocketActions, UserConnectionsActions } from 'therr-react/redux/actions';
import subscribeToSocketReconnect from 'therr-react/utilities/subscribeToSocketReconnect';
import { AccessLevels, BrandVariations, FeatureFlags, GroupMemberRoles, PushNotifications, UserConnectionTypes } from 'therr-js-utilities/constants';
import { CURRENT_BRAND_VARIATION } from '../config/brandConfig';
import REQUEST_PLATFORM from '../constants/requestPlatform';
import { SheetManager, Sheets } from 'react-native-actions-sheet';
import { NavigationContainer, type ParamListBase } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { Text, View } from 'react-native';
import 'react-native-gesture-handler';
import { showToast } from '../utilities/toasts';
import { getJoinGroupErrorToast } from '../utilities/joinGroupErrors';
import BackgroundGeolocation, {
    Config,
    Subscription,
} from 'react-native-background-geolocation';
import getConfig from '../utilities/getConfig';
import { sendForegroundNotification, wrapOnMessageReceived } from '../utilities/pushNotifications';
import routes from '../routes';
import { buildNavTheme, getHeaderTopInset } from '../styles';
import { connect } from 'react-redux';
import { bindActionCreators } from 'redux';
import HeaderMenuRight from './HeaderMenuRight';
import LocationActions from '../redux/actions/LocationActions';
import UsersActions from '../redux/actions/UsersActions';
import UIActions from '../redux/actions/UIActions';
import { ILocationState } from '../types/redux/location';
import HeaderMenuLeft from './HeaderMenuLeft';
import translator from '../utilities/translator';
import { buildStyles } from '../styles';
import { buildStyles as buildBottomSheetStyles } from '../styles/bottom-sheet';
import { buildStyles as buildButtonStyles } from '../styles/buttons';
import { buildStyles as buildFormStyles } from '../styles/forms';
import { buildStyles as buildModalStyles } from '../styles/modal';
import { buildStyles as buildConfirmModalStyles } from '../styles/modal/confirmModal';
import { buildStyles as buildInfoModalStyles } from '../styles/modal/infoModal';
import { buildStyles as buildMenuStyles } from '../styles/modal/headerMenuModal';
import { buildStyles as buildDisclosureStyles } from '../styles/modal/locationDisclosure';
import permissions, { PermType } from '../utilities/permissionsOrchestrator';
import AsyncStorage from '@react-native-async-storage/async-storage';
import BackgroundLocationDisclosureModal from './Modals/BackgroundLocationDisclosureModal';
import PermissionPrimerModal from './Modals/PermissionPrimerModal';
import AppReviewPromptModal, { AppReviewPromptOutcome } from './Modals/AppReviewPromptModal';
import EulaPromptModal from './Modals/EulaPromptModal';
import AppUpdatePromptModal, { AppUpdatePromptOutcome } from './Modals/AppUpdatePromptModal';
import {
    markReviewPromptCompleted,
    markReviewPromptDeclined,
    markReviewPromptShown,
    shouldShowReviewPrompt,
} from '../utilities/appReviewPrompt';
import { openStoreListingPage, openStoreReviewPage } from '../utilities/appStoreReviewLink';
import {
    APP_UPDATE_CHECK_INTERVAL_MS,
    AppUpdatePromptType,
    checkAppUpdatePrompt,
    markRecommendedUpdateDismissed,
} from '../utilities/appUpdatePrompt';
import { openSupportEmail } from '../utilities/supportContact';
import { createBackgroundLocationAuth } from '../utilities/backgroundLocationAuth';
import { refreshSession } from '../interceptors';
import { reportPushOpen } from '../utilities/pushOpenTracking';
import { identifySessionUser } from '../utilities/sessionRecording';
import { getIntentNavigation } from '../utilities/intentNavigation';
import { parseLocationsLink } from '../utilities/locationsLink';
import { navigationRef, RootNavigation } from './RootNavigation';
import PlatformNativeEventEmitter from '../PlatformNativeEventEmitter';
import HeaderTherrLogo from './HeaderTherrLogo';
import SplashLogoSpinner from './SplashLogoSpinner';
import HeaderSearchInput from './Input/HeaderSearchInput';
import HeaderLinkRight from './HeaderLinkRight';
import { AndroidChannelIds, GROUPS_CAROUSEL_TABS, GROUP_CAROUSEL_TABS, getAndroidChannel } from '../constants';
import { socketIO, updateSocketToken } from '../socket-io-middleware';
import HeaderSearchUsersInput from './Input/HeaderSearchUsersInput';
import { DEFAULT_PAGE_SIZE } from '../routes/Connect';
import background1 from '../assets/dinner-burgers.webp';
import background2 from '../assets/dinner-overhead.webp';
import background3 from '../assets/dinner-overhead-2.webp';
import { isUserAuthenticated, isUserEmailVerified } from '../utilities/authUtils';
import { isEulaAgreementNeeded } from '../utilities/eulaAgreement';
import Clipboard from '@react-native-clipboard/clipboard';
import { buildGroupUrl } from '../utilities/shareUrls';
import getDeviceTimeZone from '../utilities/deviceTimeZone';
import { recheckBlockedAndroidLocation } from '../utilities/requestOSPermissions';

const preLoadImageList = [background1, background2, background3];

// Android app-shortcut intent-action suffixes (long-press launcher icon).
// Matched by suffix so the same JS handles every brand binary regardless of
// its package prefix (app.therrmobile.* / com.therr.mobile.* / ...). See
// android/app/src/main/res/xml/shortcuts.xml.
const QUICK_ACTION_SUFFIXES = {
    CREATE_MOMENT: '.QUICK_CREATE_MOMENT',
    CREATE_THOUGHT: '.QUICK_CREATE_THOUGHT',
};

const Stack = createNativeStackNavigator<ParamListBase, undefined>();

const getRequestHeaders = (user) => ({
    'x-userid': user?.details?.id,
    'x-localecode':  user?.settings?.locale || 'en-us',
    'x-platform': REQUEST_PLATFORM,
    'x-brand-variation': CURRENT_BRAND_VARIATION,
});

const getBackgroundLocationHeaders = (user) => ({
    ...getRequestHeaders(user),
    authorization: `Bearer ${user?.details?.idToken}`,
});

const isLocationServicesEnabled = () => getConfig()?.featureFlags?.[FeatureFlags.ENABLE_LOCATION_SERVICES] !== false;

interface ILayoutDispatchProps {
    createUserGroup: Function;
    deleteUserGroup: Function;
    getMyAchievements: Function;
    getUserGroups: Function;
    logout: Function;
    addNotification: Function;
    searchActiveMomentsByIds: Function;
    searchActiveSpacesByIds: Function;
    searchCategories: Function;
    archiveForum: Function;
    reportForum: Function;
    searchNotifications: Function;
    searchUsers: Function;
    updateActiveMomentsStream: Function;
    updateActiveThoughtsStream: Function;
    updateActiveEventsStream: Function;
    updateGpsStatus: Function;
    updateLocationPermissions: Function;
    updateTour: Function;
    updateUser: Function;
    updateUserConnection: Function;
    updateUserConnectionType: Function;
    refreshConnection: Function;
    // Prefetch
    beginPrefetchRequest: Function;
    completePrefetchRequest: Function;
}

interface IStoreProps extends ILayoutDispatchProps {
    content: IContentState;
    forums: IForumsState;
    location: ILocationState;
    notifications: INotificationsState;
    user: IUserState;
}

// Regular component props
export interface ILayoutProps extends IStoreProps {
    startNavigationTour: () => void;
    stopNavigationTour: () => void;
}

interface ILayoutState {
    targetRouteView: string;
    targetRouteParams: any;
    isBackgroundLocationDisclosureVisible: boolean;
    permissionPrimerType: PermType | null;
    shouldSpinSplashLogo: boolean;
    isSplashSpinnerVisible: boolean;
    isAppReviewPromptVisible: boolean;
    appUpdatePromptType: AppUpdatePromptType | null;
}

const BG_LOCATION_DISCLOSURE_KEY = 'bgLocationDisclosureShown';

/**
 * Delay before the review prompt is considered on a cold start, measured from the splash
 * handoff. Long enough that the first screen has settled and the user is looking at their
 * own content rather than at a loading state.
 */
const APP_REVIEW_PROMPT_COLD_START_DELAY_MS = 8000;
/** Same idea on a warm return, where there is no splash and no first fetch to wait on. */
const APP_REVIEW_PROMPT_FOREGROUND_DELAY_MS = 3000;
/** How long the app must have been away for a return to count as the user coming back to it. */
const APP_REVIEW_PROMPT_MIN_AWAY_MS = 60000;
// A return from the background counts as an app open (leaderboard XP) only after this long
// away, so the camera, the share sheet or an OS permission dialog doesn't count as one.
const APP_OPEN_MIN_AWAY_MS = 60000;

const mapStateToProps = (state: any) => ({
    content: state.content,
    forums: state.forums,
    location: state.location,
    notifications: state.notifications,
    user: state.user,
});

const mapDispatchToProps = (dispatch: any) =>
    bindActionCreators(
        {
            createUserGroup: UsersActions.createUserGroup,
            deleteUserGroup: UsersActions.deleteUserGroup,
            getMyAchievements: UsersActions.getMyAchievements,
            getUserGroups: UsersActions.getUserGroups,
            logout: UsersActions.logout,
            addNotification: NotificationActions.add,
            searchNotifications: NotificationActions.search,
            searchUsers: UsersActions.search,
            searchActiveMomentsByIds: ContentActions.searchActiveMomentsByIds,
            searchActiveSpacesByIds: ContentActions.searchActiveSpacesByIds,
            searchCategories: ForumActions.searchCategories,
            archiveForum: ForumActions.archiveForum,
            reportForum: ForumActions.reportForum,
            updateActiveMomentsStream: ContentActions.updateActiveMomentsStream,
            updateActiveThoughtsStream: ContentActions.updateActiveThoughtsStream,
            updateActiveEventsStream: ContentActions.updateActiveEventsStream,
            updateGpsStatus: LocationActions.updateGpsStatus,
            updateLocationPermissions: LocationActions.updateLocationPermissions,
            updateTour: UsersActions.updateTour,
            updateUser: UsersActions.update,
            updateUserConnection: UserConnectionsActions.update,
            updateUserConnectionType: UserConnectionsActions.updateType,
            refreshConnection: SocketActions.refreshConnection,
            // Prefetch
            beginPrefetchRequest: UIActions.beginPrefetchRequest,
            completePrefetchRequest: UIActions.completePrefetchRequest,
        },
        dispatch
    );

class Layout extends React.Component<ILayoutProps, ILayoutState> {
    private authCredentialListener;
    private fcmOpenedUnsubscribe;
    private nativeEventListener;
    private translate;
    private unsubscribeFromReconnect?: () => void;
    private unsubscribePushNotifications;
    private urlEventListener;
    private routeNameRef: any = {};
    // Latest navigation state, mirrored on every state change so it survives the
    // locale-keyed remount of the NavigationContainer (see `render`).
    private lastNavigationState: any = undefined;
    private theme = buildStyles();
    private themeBottomSheet = buildBottomSheetStyles();
    private themeButtons = buildButtonStyles();
    private themeForms = buildFormStyles();
    private themeInfoModal = buildInfoModalStyles();
    private themeModal = buildModalStyles();
    private themeConfirmModal = buildConfirmModalStyles();
    private themeMenu = buildMenuStyles();
    private themeDisclosure = buildDisclosureStyles();
    private permissionPrimerResolve: ((allowed: boolean) => void) | null = null;
    private unsubscribeNotificationsGranted: (() => void) | null = null;
    private fcmRegistrationStarted = false;
    private appStateListener: NativeEventSubscription | null = null;
    private lastBackgroundedAt: number | null = null;
    private appReviewPromptTimeout: ReturnType<typeof setTimeout> | null = null;
    private lastAppUpdateCheckAt = 0;

    // The native tracker uploads by itself, with the headers it was last given (see the utility)
    private backgroundLocationAuth = createBackgroundLocationAuth({
        applyToken: () => BackgroundGeolocation.setConfig({
            headers: getBackgroundLocationHeaders(this.props.user),
        }).then(() => BackgroundGeolocation.sync()),
        refreshSession,
    });
    private appUpdateRecommendedVersion: string | null = null;
    subscriptions: Subscription[] = [];

    constructor(props) {
        super(props);

        this.state = {
            targetRouteView: '',
            targetRouteParams: {},
            isBackgroundLocationDisclosureVisible: false,
            permissionPrimerType: null,
            shouldSpinSplashLogo: false,
            isSplashSpinnerVisible: true,
            isAppReviewPromptVisible: false,
            appUpdatePromptType: null,
        };

        this.reloadTheme();
        this.translate = (key: string, params?: any) =>
            translator(props?.user?.settings?.locale || 'en-us', key, params);
    }

    componentDidMount() {
        // (Notifee) Push Notification Click Handlers
        this.handleNotifeeBackgroundNotificationEvent();
        this.handleNotifeeForegroundNotificationEvent();

        // The link that started the app, if one did. 'url' events only cover an app already running.
        Linking.getInitialURL().then(this.handleAppUniversalLinkURL);

        if (Platform.OS === 'android') {
            // App-shortcut cold-start: a shortcut tapped while the app is killed
            // launches via onCreate (not onNewIntent), so read the launch intent's
            // action once and route it through the same handler as the warm path.
            NativeModules.InitialIntent?.getInitialAction?.()
                .then((action: string | null) => {
                    if (action) {
                        this.handleFirebasePushNotificationEvent({ action });
                    }
                })
                .catch((err) => console.log('INITIAL_INTENT_ACTION_ERROR', err));
        }
        // (Firebase) Push Notifications Click Handler (Android intent-filter path)
        this.nativeEventListener = PlatformNativeEventEmitter?.addListener('new-intent-action', this.handleFirebasePushNotificationEvent);

        // (Firebase) iOS APNS-alert path: tap on a backgrounded-state notification
        this.fcmOpenedUnsubscribe = onNotificationOpenedApp(getMessaging(), (remoteMessage) => {
            this.handleRemoteMessageTap(remoteMessage);
        });
        // (Firebase) iOS APNS-alert path: tap on a killed-state notification that launched the app
        getInitialNotification(getMessaging())
            .then((remoteMessage) => {
                if (remoteMessage) {
                    this.handleRemoteMessageTap(remoteMessage);
                }
            })
            .catch((err) => console.log('FCM_INITIAL_NOTIFICATION_ERROR', err));
        // Universal links handler
        this.urlEventListener = Linking.addEventListener('url', this.handleUrlEvent);

        // Returning to the app is the calmest moment we get: nothing is mid-flow and no
        // other modal is being opened, which is where the review prompt belongs.
        this.appStateListener = AppState.addEventListener('change', this.handleAppStateChange);
        this.checkAppUpdate();

        if (appleAuth.isSupported) {
            this.authCredentialListener = appleAuth.onCredentialRevoked(async () => {
                console.warn('Apple credential revoked');
                this.logout(this.props?.user?.details);
            });
        }

        // Socket reconnection handlers (ensure token is refreshed on reconnect).
        // Store references so we can detach them in componentWillUnmount; otherwise
        // each Layout remount (login/logout cycle) accumulates duplicate handlers.
        this.unsubscribeFromReconnect = subscribeToSocketReconnect(socketIO, {
            onAttempt: this.handleSocketReconnectAttempt,
            onReconnect: this.handleSocketReconnect,
        });

        // Gate every BackgroundGeolocation method behind the feature flag, not just
        // .ready()/.start(). Subscribing to .onLocation / .onProviderChange instantiates
        // the native TSLocationManager, which fires transistorsoft's license validator;
        // on niches whose applicationId is not on the license (e.g. HABITS / com.therr.habits)
        // that produces a runtime license-error log even when the listeners are no-ops.
        if (isLocationServicesEnabled()) {
            this.subscriptions.push(BackgroundGeolocation.onLocation((/* location */) => {
                logEvent(getAnalytics(),'background_location_on_location', {
                    userId: this.props.user?.details?.id,
                }).catch((err) => console.log(err));
            }, (error) => {
                logEvent(getAnalytics(),'background_location_error', {
                    userId: this.props.user?.details?.id,
                }).catch((err) => console.log(err));
                console.log('BackgroundGeolocation-[onLocation] ERROR:', error);
            }));
            this.subscriptions.push(BackgroundGeolocation.onHttp(({ status }) => {
                if (this.props.user?.isAuthenticated) {
                    this.backgroundLocationAuth.onUploadStatus(status);
                }
            }));
            this.subscriptions.push(BackgroundGeolocation.onProviderChange((event) => {
                // Replaces the legacy DeviceEventEmitter.locationProviderStatusChange
                // listener (emitted by react-native-android-location-services-dialog-box,
                // which was removed in the New Architecture migration). Fires on
                // LocationManager.PROVIDERS_CHANGED_ACTION (Android) and authorization
                // changes (iOS). Reducer checks status === 'enabled'.
                this.props.updateGpsStatus(event.enabled ? 'enabled' : 'disabled');
                // `enabled` only means location is on for the phone. It also fires at launch, when an
                // already signed-in user's own answer has not been read yet (#3409).
                this.refreshIOSLocationPermissions();
            }));
        }

        this.checkAndShowBackgroundLocationDisclosure();
        this.prefetchContent();

        // Wire the permissions orchestrator: a single primer modal lives at the
        // root, opened by any call site that goes through `permissions.request`.
        permissions.registerPrimerListener(({ type, resolve }) => {
            this.permissionPrimerResolve = resolve;
            this.setState({ permissionPrimerType: type });
        });
        // Whenever notifications are granted (login already-granted path or
        // post-primer OS approval), register the FCM device token and the
        // foreground message handler. Replaces the unconditional chain that
        // used to run on auth state change.
        this.unsubscribeNotificationsGranted = permissions.onGranted('notifications', () => {
            this.registerDeviceForFCM();
        });

        // If the user is already authenticated at app launch, this is a returning
        // session. Try the silent FCM registration (no-op if not authorized) and
        // give the soft-ask a chance via the second-session fallback.
        if (this.props.user?.isAuthenticated) {
            this.tryRegisterDeviceTokenIfAuthorized();
            permissions.requestIfAppropriate('notifications', { trigger: 'secondSession' });
            this.recordAppOpen();
        }
    }

    componentDidUpdate(prevProps: ILayoutProps) {
        const { targetRouteView, targetRouteParams } = this.state;
        const {
            forums,
            searchCategories,
            updateLocationPermissions,
            user,
        } = this.props;

        if (prevProps.user?.settings?.mobileThemeName !== user?.settings?.mobileThemeName) {
            this.reloadTheme(true);
        }

        if (user?.isAuthenticated && user.details?.idToken !== prevProps.user?.details?.idToken) {
            this.backgroundLocationAuth.onTokenChange(user.details?.idToken);
        }

        if (user?.isAuthenticated !== prevProps.user?.isAuthenticated) {
            if (user.isAuthenticated) { // Happens after login
                const token = user?.details?.idToken;
                if (token) {
                    this.checkAndShowBackgroundLocationDisclosure();
                }

                if (user.details?.id) {
                    setCrashlyticsUserId(getCrashlytics(), user.details?.id?.toString());
                    identifySessionUser(user.details);
                }

                if (targetRouteView) {
                    RootNavigation.reset({
                        index: 0,
                        routes: [
                            { name: 'Areas' },
                            { name: targetRouteView, params: targetRouteParams },
                        ],
                    });
                }

                this.prefetchContent();

                if (!forums?.forumCategories || !forums.forumCategories.length) {
                    searchCategories({
                        itemsPerPage: 100,
                        pageNumber: 1,
                        order: 'desc',
                    }, {});
                }

                if (Platform.OS !== 'ios') {
                    if (isLocationServicesEnabled()) {
                        PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION)
                            .then((grantStatus) => {
                                updateLocationPermissions({
                                    [PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION]: grantStatus,
                                });
                            });
                        PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.ACCESS_BACKGROUND_LOCATION)
                            .then((grantStatus) => {
                                updateLocationPermissions({
                                    [PermissionsAndroid.PERMISSIONS.ACCESS_BACKGROUND_LOCATION]: grantStatus,
                                });
                            });
                    }
                    PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.CAMERA)
                        .then((grantStatus) => {
                            updateLocationPermissions({
                                [PermissionsAndroid.PERMISSIONS.CAMERA]: grantStatus,
                            });
                        });
                } else {
                    this.refreshIOSLocationPermissions();
                }

                // Silent token registration only — no OS prompt fires here.
                // Notification permission asks are anchored to engagement triggers
                // and a second-session fallback via permissionsOrchestrator.
                this.tryRegisterDeviceTokenIfAuthorized();
                this.recordAppOpen();
            } else {
                this.backgroundLocationAuth.onTrackerStopped();
                this.stopBackgroundLocation();
                // Tear down the FCM subscription so a subsequent login re-registers
                // (refreshes the device token and re-attaches axios headers).
                if (this.unsubscribePushNotifications) {
                    this.unsubscribePushNotifications();
                    this.unsubscribePushNotifications = undefined;
                }
                this.fcmRegistrationStarted = false;
            }
        }
    }

    componentWillUnmount() {
        this.nativeEventListener?.remove();
        this.urlEventListener?.remove();
        this.appStateListener?.remove();

        if (this.appReviewPromptTimeout) {
            clearTimeout(this.appReviewPromptTimeout);
            this.appReviewPromptTimeout = null;
        }

        if (this.authCredentialListener) {
            this.authCredentialListener();
        }

        this.unsubscribeFromReconnect?.();

        this.unsubscribePushNotifications && this.unsubscribePushNotifications();
        this.fcmOpenedUnsubscribe && this.fcmOpenedUnsubscribe();
        this.subscriptions.forEach((subscription) => subscription.remove());
        this.unsubscribeNotificationsGranted?.();
        this.unsubscribeNotificationsGranted = null;
        permissions.registerPrimerListener(null);
    }

    handleSocketReconnectAttempt = () => {
        updateSocketToken(this.props.user);
    };

    handleSocketReconnect = () => {
        if (this.props.user && this.props.user.isAuthenticated) {
            this.props.refreshConnection(this.props.user);
        }
    };

    refreshIOSLocationPermissions = () => {
        if (Platform.OS !== 'ios' || !isLocationServicesEnabled()) {
            return;
        }
        checkMultiple([PERMISSIONS.IOS.LOCATION_ALWAYS, PERMISSIONS.IOS.LOCATION_WHEN_IN_USE])
            .then((statuses) => this.props.updateLocationPermissions(statuses))
            .catch((err) => console.log(err));
    };

    checkAndShowBackgroundLocationDisclosure = () => {
        if (!isLocationServicesEnabled()) {
            return;
        }
        if (!this.props.user?.isAuthenticated || !this.props.user?.settings?.settingsPushBackground) {
            return;
        }
        AsyncStorage.getItem(BG_LOCATION_DISCLOSURE_KEY).then((value) => {
            if (value === 'true') {
                this.readyAndStartBackgroundGeolocation();
            } else {
                this.setState({ isBackgroundLocationDisclosureVisible: true });
            }
        }).catch(() => {
            this.readyAndStartBackgroundGeolocation();
        });
    };

    handleBackgroundLocationDisclosureAccept = () => {
        this.setState({ isBackgroundLocationDisclosureVisible: false });
        AsyncStorage.setItem(BG_LOCATION_DISCLOSURE_KEY, 'true').catch(() => {});
        this.readyAndStartBackgroundGeolocation();
    };

    handleBackgroundLocationDisclosureDecline = () => {
        this.setState({ isBackgroundLocationDisclosureVisible: false });
        AsyncStorage.setItem(BG_LOCATION_DISCLOSURE_KEY, 'true').catch(() => {});
    };

    handleAppStateChange = (nextAppState: AppStateStatus) => {
        if (nextAppState !== 'active') {
            // Keep the *first* transition away: iOS reports 'inactive' before 'background',
            // and overwriting would read as a much shorter absence than it was.
            if (this.lastBackgroundedAt === null) {
                this.lastBackgroundedAt = Date.now();
            }

            return;
        }

        const backgroundedAt = this.lastBackgroundedAt;
        this.lastBackgroundedAt = null;

        this.checkAppUpdate();
        recheckBlockedAndroidLocation(this.props.location?.permissions, this.props.updateLocationPermissions)
            .catch((err) => console.log(err));

        if (backgroundedAt !== null && Date.now() - backgroundedAt >= APP_OPEN_MIN_AWAY_MS) {
            this.recordAppOpen();
        }

        // Only a deliberate return counts. The app also goes inactive for an OS permission
        // dialog, the camera, and the share sheet — all of which are the middle of a flow the
        // user started, and the worst possible moment to interrupt with a review prompt.
        if (backgroundedAt !== null && Date.now() - backgroundedAt >= APP_REVIEW_PROMPT_MIN_AWAY_MS) {
            this.scheduleAppReviewPromptCheck(APP_REVIEW_PROMPT_FOREGROUND_DELAY_MS);
        }
    };

    /**
     * Reports an app open (launch, login, or return from the background). The server pays a
     * point of leaderboard XP for the first few each day and decides which; fire-and-forget,
     * since a missed point is never worth an error the user sees.
     */
    recordAppOpen = () => {
        if (!this.isUserAuthenticated()) {
            return;
        }
        UsersService.recordAppOpen().catch((err) => console.log('RECORD_APP_OPEN_ERROR', err?.message));
    };

    /**
     * Whether this is a moment the prompt may interrupt. Everything here is a
     * "the user is busy with something else" check — eligibility itself (how engaged the
     * user is, how recently they were last asked) lives in `utilities/appReviewPrompt`.
     */
    isAppReviewPromptInterruptible = (): boolean => {
        const {
            appUpdatePromptType,
            isAppReviewPromptVisible,
            isBackgroundLocationDisclosureVisible,
            isSplashSpinnerVisible,
            permissionPrimerType,
        } = this.state;

        return this.isUserAuthenticated()
            && !isAppReviewPromptVisible
            && !appUpdatePromptType
            && !isBackgroundLocationDisclosureVisible
            && !isSplashSpinnerVisible
            && !permissionPrimerType
            && !isEulaAgreementNeeded(this.props.user)
            && !this.props.user?.settings?.isTouring;
    };

    scheduleAppReviewPromptCheck = (delayMs: number) => {
        // A single pending check at a time. Foregrounding twice in quick succession (a
        // permission dialog, a share sheet) should not queue up two prompts.
        if (this.appReviewPromptTimeout) {
            return;
        }

        this.appReviewPromptTimeout = setTimeout(() => {
            this.appReviewPromptTimeout = null;
            this.checkAppReviewPrompt();
        }, delayMs);
    };

    checkAppReviewPrompt = () => {
        if (!this.isAppReviewPromptInterruptible()) {
            return;
        }

        shouldShowReviewPrompt().then((shouldShow) => {
            // Re-check: the read is async, and a permission primer or the tour may have
            // opened while it was in flight.
            if (!shouldShow || !this.isAppReviewPromptInterruptible()) {
                return;
            }

            // Stamped on display rather than on an answer, so a prompt the user swipes away
            // still starts the quiet period.
            markReviewPromptShown();
            this.setState({ isAppReviewPromptVisible: true });
            logEvent(getAnalytics(), 'app_review_prompt_shown', {
                userId: this.props.user?.details?.id,
            }).catch((err) => console.log(err));
        }).catch((err) => console.log('APP_REVIEW_PROMPT_CHECK_ERROR', err));
    };

    handleAppReviewPromptClose = (outcome: AppReviewPromptOutcome) => {
        this.setState({ isAppReviewPromptVisible: false });

        logEvent(getAnalytics(), 'app_review_prompt_closed', {
            userId: this.props.user?.details?.id,
            outcome,
        }).catch((err) => console.log(err));

        if (outcome === 'reviewRequested') {
            openStoreReviewPage().then((didOpen) => {
                // Only terminal if the store actually opened. If nothing could handle the
                // link the user never got the chance to review, so leave them askable.
                if (didOpen) {
                    markReviewPromptCompleted();
                }
            }).catch((err) => console.log('APP_REVIEW_STORE_LINK_ERROR', err));

            return;
        }

        if (outcome === 'feedbackRequested') {
            markReviewPromptDeclined();
            openSupportEmail(this.translate('modals.appReviewPrompt.emailSubject'))
                .catch((err) => console.log('APP_REVIEW_SUPPORT_LINK_ERROR', err));

            return;
        }

        if (outcome === 'declined') {
            markReviewPromptDeclined();
        }

        // 'dismissed' leaves the user eligible for a later prompt; the shown-stamp above
        // already started the quiet period.
    };

    /**
     * Asks the server whether this build is behind (see `utilities/appUpdatePrompt`). Runs on
     * launch and on every return to the foreground, throttled — except while a required update
     * is showing, where each return re-asks so that lowering the minimum releases the block.
     * Signed-out users are checked too: a build too old to work should say so before login.
     */
    checkAppUpdate = () => {
        const isBlocked = this.state.appUpdatePromptType === 'required';

        if (!isBlocked && Date.now() - this.lastAppUpdateCheckAt < APP_UPDATE_CHECK_INTERVAL_MS) {
            return;
        }
        this.lastAppUpdateCheckAt = Date.now();

        checkAppUpdatePrompt().then((prompt) => {
            if (!prompt) {
                if (this.state.appUpdatePromptType === 'required') {
                    this.setState({ appUpdatePromptType: null });
                }

                return;
            }

            if (prompt.type === this.state.appUpdatePromptType) {
                return;
            }

            this.appUpdateRecommendedVersion = prompt.recommendedVersion;
            this.setState({ appUpdatePromptType: prompt.type });
            logEvent(getAnalytics(), 'app_update_prompt_shown', {
                promptType: prompt.type,
            }).catch((err) => console.log(err));
        }).catch((err) => console.log('APP_UPDATE_CHECK_ERROR', err));
    };

    handleAppUpdatePromptClose = (outcome: AppUpdatePromptOutcome) => {
        const { appUpdatePromptType } = this.state;

        logEvent(getAnalytics(), 'app_update_prompt_closed', {
            promptType: appUpdatePromptType,
            outcome,
        }).catch((err) => console.log(err));

        if (outcome === 'update') {
            openStoreListingPage().catch((err) => console.log('APP_UPDATE_STORE_LINK_ERROR', err));
        }

        // A required update stays on screen until the server says otherwise; the store link
        // is the only way forward. Coming back without updating finds it still there.
        if (appUpdatePromptType === 'required') {
            return;
        }

        // Either answer settles this version: a user who went to the store and backed out
        // has seen the nudge, and is asked again only when a newer version is recommended.
        markRecommendedUpdateDismissed(this.appUpdateRecommendedVersion);
        this.setState({ appUpdatePromptType: null });
    };

    // IMPORTANT: This should only be called once per session
    readyAndStartBackgroundGeolocation = () => {
        if (!isLocationServicesEnabled()) {
            return;
        }
        const userToken = this.props?.user?.details?.idToken;
        if (this.props.user?.isAuthenticated && userToken
            && this.props.user?.settings?.settingsPushBackground) {
            const backgroundConfig: Config = {
                // Geolocation Config
                desiredAccuracy: BackgroundGeolocation.DESIRED_ACCURACY_MEDIUM,
                distanceFilter: 15,
                // Activity Recognition
                stopTimeout: 5,
                // Application config
                // debug: true, // <-- enable this hear sounds for background-geolocation life-cycle.
                logLevel: BackgroundGeolocation.LOG_LEVEL_ERROR,
                stopOnTerminate: false,   // <-- Allow the background-service to continue tracking when user closes the app.
                startOnBoot: true,        // <-- Auto start tracking when device is powered-up.
                triggerActivities: 'on_foot, walking, running',
                notification: {
                    color: this.theme.colors.primary3,
                    smallIcon: 'drawable/ic_notification_icon',
                    text: this.translate('alertTitles.backgroundLocationNotification'),
                    channelName: this.translate('alertTitles.backgroundLocationNotificationChannel'),
                    // channelId: AndroidChannelIds.rewardsFinder,
                    priority: BackgroundGeolocation.NOTIFICATION_PRIORITY_MIN,
                },
                backgroundPermissionRationale: {
                    title: this.translate('alertTitles.backgroundLocation'),
                    message: this.translate('alertMessages.backgroundLocation'),
                    positiveAction: this.translate('alertActions.acceptBackgroundLocation'),
                },
                disableLocationAuthorizationAlert: true,
                // locationAuthorizationAlert
                locationUpdateInterval: 1000 * 60,
                // HTTP / SQLite config
                url: `${getConfig().baseApiGatewayRoute}/push-notifications-service/location/process-user-background-location`,
                batchSync: false,       // <-- [Default: false] Set true to sync locations to server in a single HTTP request.
                autoSync: true,         // <-- [Default: true] Set true to sync each location to server as it arrives.
                headers: getBackgroundLocationHeaders(this.props.user),
                params: {               // <-- Optional HTTP params
                    // 'auth_token': 'maybe_your_server_authenticates_via_token_YES?',
                    userId: this.props?.user?.details?.id,
                    platformOS: Platform.OS,
                    deviceModel: DeviceInfo.getModel(),
                    isDeviceTablet: DeviceInfo.isTablet(),
                },
            };

            /// 2. ready the plugin.
            BackgroundGeolocation.ready(backgroundConfig).then((state) => {
                this.backgroundLocationAuth.onTrackerReady(userToken, this.props.user?.details?.idToken);
                logEvent(getAnalytics(),'background_location_ready', {
                    isEnabled: state.enabled,
                    userId: this.props.user?.details?.id,
                }).catch((err) => console.log(err));

                // Start background location
                if (this.props.user?.isAuthenticated && userToken) {
                    BackgroundGeolocation.start();
                }
            });
        }
    };

    reloadTheme = (shouldForceUpdate: boolean = false) => {
        const themeName = this.props?.user?.settings?.mobileThemeName;
        this.theme = buildStyles(themeName);
        this.themeBottomSheet = buildBottomSheetStyles(themeName);
        this.themeButtons = buildButtonStyles(themeName);
        this.themeForms = buildFormStyles(themeName);
        this.themeMenu = buildMenuStyles(themeName);
        this.themeInfoModal = buildInfoModalStyles(themeName);
        this.themeModal = buildModalStyles(themeName);
        this.themeConfirmModal = buildConfirmModalStyles(themeName);
        this.themeDisclosure = buildDisclosureStyles(themeName);
        if (shouldForceUpdate) {
            this.forceUpdate();
        }
    };

    prefetchContent = () => {
        const {
            content,
            getMyAchievements,
            getUserGroups,
            searchNotifications,
            searchUsers,
            user,
            updateActiveMomentsStream,
            updateActiveThoughtsStream,
            updateActiveEventsStream,
            beginPrefetchRequest,
            completePrefetchRequest,
        } = this.props;
        if (user.isAuthenticated) {
            // Pre-load activated content
            if (!content?.activeMoments?.length) {
                beginPrefetchRequest({
                    isLoadingActiveMoments: true,
                });
                updateActiveMomentsStream({
                    withMedia: true,
                    withUser: true,
                    offset: 0,
                    ...content.activeAreasFilters,
                    blockedUsers: user.details.blockedUsers,
                    shouldHideMatureContent: user.details.shouldHideMatureContent,
                }).catch((err) => {
                    console.log(err);
                }).finally(() => {
                    completePrefetchRequest({
                        isLoadingActiveMoments: false,
                    });
                });
            }
            if (!content?.activeThoughts?.length) {
                beginPrefetchRequest({
                    isLoadingActiveThoughts: true,
                });
                updateActiveThoughtsStream({
                    withUser: true,
                    withReplies: true,
                    offset: 0,
                    // ...content.activeAreasFilters,
                    blockedUsers: user.details.blockedUsers,
                    shouldHideMatureContent: user.details.shouldHideMatureContent,
                }).catch((err) => {
                    console.log(err);
                }).finally(() => {
                    completePrefetchRequest({
                        isLoadingActiveThoughts: false,
                    });
                });
            }
            if (!content?.activeEvents?.length) {
                beginPrefetchRequest({
                    isLoadingActiveEvents: true,
                });
                updateActiveEventsStream({
                    withMedia: true,
                    withUser: true,
                    offset: 0,
                    ...content.activeAreasFilters,
                    blockedUsers: user.details.blockedUsers,
                    shouldHideMatureContent: user.details.shouldHideMatureContent,
                }).catch((err) => {
                    console.log(err);
                }).finally(() => {
                    completePrefetchRequest({
                        isLoadingActiveEvents: false,
                    });
                });
            }

            // Pre-load notifications
            beginPrefetchRequest({
                isLoadingAchievements: true,
                isLoadingUsers: true,
                isLoadingGroups: true,
                isLoadingNotifications: true,
            });
            searchNotifications({
                filterBy: 'userId',
                query: user.details.id,
                itemsPerPage: 20,
                pageNumber: 1,
                order: 'desc',
            }).catch((err) => {
                console.log(err);
            }).finally(() => {
                completePrefetchRequest({
                    isLoadingNotifications: false,
                });
            });

            // Pre-load achievements
            getMyAchievements().catch((err) => {
                console.log(err);
            }).finally(() => {
                completePrefetchRequest({
                    isLoadingAchievements: false,
                });
            });

            searchUsers(
                {
                    query: '',
                    limit: DEFAULT_PAGE_SIZE,
                    offset: 0,
                    withMedia: true,
                },
            ).catch((err) => {
                console.log(err);
            }).finally(() => {
                completePrefetchRequest({
                    isLoadingUsers: false,
                });
            });

            getUserGroups().catch((err) => {
                console.log(err);
            }).finally(() => {
                completePrefetchRequest({
                    isLoadingGroups: false,
                });
            });
        }
    };

    // `options` is optional to match the `showActionSheet` prop type it is passed as. A group sheet
    // without a group has nothing to act on, so it is not shown.
    actionSheetShow = (sheetId: 'group-sheet' | 'user-sheet', options?: {
        payload: Partial<Sheets[typeof sheetId]['payload']>;
        // onClose?: (data: Sheets[typeof sheetId]['returnValue'] | undefined) => void;
        context?: string;
    }) => {
        if (sheetId === 'group-sheet') {
            const payload = (options?.payload || {}) as Partial<Sheets['group-sheet']['payload']>;
            if (!payload.group?.id) {
                return Promise.resolve(undefined);
            }
            const { user } = this.props;
            const canJoinGroup = !user?.myUserGroups[payload.group.id]?.role;
            const hasGroupEditAccess = user?.myUserGroups[payload.group.id]?.role === GroupMemberRoles.ADMIN
                || user?.details?.id === payload.group?.authorId;
            const isGroupMember = user?.myUserGroups[payload.group.id]?.role && user?.myUserGroups[payload.group.id]?.role !== GroupMemberRoles.ADMIN;
            const hasGroupArchiveAccess = user?.details?.id === payload.group.authorId;
            // The server refuses a report from the group's creator too; this only hides the option
            // when the route params carry the author (they do when opened from a group list).
            const canReportGroup = !payload.group?.authorId || user?.details?.id !== payload.group.authorId;
            return SheetManager.show<typeof sheetId>(sheetId, {
                payload: {
                    group: payload.group,
                    themeForms: this.themeForms,
                    translate: this.translate,
                    canJoinGroup,
                    hasGroupArchiveAccess,
                    hasGroupEditAccess,
                    isGroupMember,
                    canReportGroup,
                    onPressArchiveGroup: this.onPressArchiveGroup,
                    onPressReportGroup: this.onPressReportGroup,
                    onPressEditGroup: this.onPressEditGroup,
                    onPressJoinGroup: this.onPressJoinGroup,
                    onPressLeaveGroup: this.onPressLeaveGroup,
                    onPressShareGroup: this.onPressShareGroup,
                },
            });
        } else if (sheetId === 'user-sheet') {
            // const payload = options.payload as  Partial<Sheets['user-sheet']['payload']>;
            const { user } = this.props;
            return SheetManager.show<typeof sheetId>(sheetId, {
                payload: {
                    userInView: user?.userInView,
                    themeForms: this.themeForms,
                    translate: this.translate,
                    onPressUpdatedConnectionType: this.onPressUpdatedConnectionType,
                },
            });
        }

        return Promise.resolve(undefined);
    };

    onPressArchiveGroup = (group: any) => {
        const route = RootNavigation.getCurrentRoute();
        if (route?.name === 'ViewGroup') {
            this.props.archiveForum(group.id).then(() => {
                showToast.info({
                    text1: this.translate('forms.editGroup.archiveSuccess'),
                });
                RootNavigation.navigate('Groups', {
                    activeTab: GROUPS_CAROUSEL_TABS.GROUPS,
                });
            }).catch(() =>{
                showToast.error({
                    text1: this.translate('forms.editGroup.backendErrorMessage'),
                });
            });
        }

        SheetManager.hide('group-sheet');
    };

    onPressReportGroup = (group: any) => {
        SheetManager.hide('group-sheet');

        const submitReport = (reason: 'spam' | 'offensive') => {
            this.props.reportForum(group.id, { reason }).then(() => {
                showToast.success({
                    text1: this.translate('actionSheets.group.report.success'),
                });
                RootNavigation.navigate('Groups', {
                    activeTab: GROUPS_CAROUSEL_TABS.DISCOVER,
                });
            }).catch(() => {
                showToast.error({
                    text1: this.translate('actionSheets.group.report.error'),
                });
            });
        };

        // Android shows at most three dialog buttons, so the reasons are the two that matter for
        // moderation plus Cancel. The server also accepts 'scam' and 'other' for future clients.
        Alert.alert(
            this.translate('actionSheets.group.report.title'),
            this.translate('actionSheets.group.report.message'),
            [
                { text: this.translate('actionSheets.group.report.cancel'), style: 'cancel' },
                { text: this.translate('actionSheets.group.report.offensive'), onPress: () => submitReport('offensive') },
                { text: this.translate('actionSheets.group.report.spam'), style: 'destructive', onPress: () => submitReport('spam') },
            ],
        );
    };

    onPressEditGroup = (group: any) => {
        const route = RootNavigation.getCurrentRoute();
        if (route?.name === 'ViewGroup') {
            RootNavigation.navigate('EditGroup', {
                group,
            });
        }

        SheetManager.hide('group-sheet');
    };

    onPressLeaveGroup = (group: any) => {
        const { deleteUserGroup } = this.props;
        const route = RootNavigation.getCurrentRoute();
        if (route?.name === 'ViewGroup') {
            deleteUserGroup(group.id).then(() => {
                showToast.success({
                    text1: this.translate('alertTitles.exitedGroup'),
                });
            }).catch(() => {
                showToast.error({
                    text1: this.translate('forms.editGroup.backendErrorMessage'),
                });
            });
            RootNavigation.navigate('Groups', {
                activeTab: GROUPS_CAROUSEL_TABS.GROUPS,
            });
        }

        SheetManager.hide('group-sheet');
    };

    onPressJoinGroup = (group: any) => {
        const { createUserGroup } = this.props;
        const route = RootNavigation.getCurrentRoute();
        if (route?.name === 'ViewGroup') {
            createUserGroup({
                groupId: group.id,
            }).then(() => {
                showToast.success({
                    text1: this.translate('alertTitles.joinedGroup'),
                });
            }).catch((error) => {
                showToast.error(getJoinGroupErrorToast(error, this.translate));
            });
            RootNavigation.navigate('Groups', {
                activeTab: GROUPS_CAROUSEL_TABS.GROUPS,
            });
        }

        SheetManager.hide('group-sheet');
    };

    onPressShareGroup = (group: any) => {
        const route = RootNavigation.getCurrentRoute();
        if (route?.name === 'ViewGroup') {
            const locale = this.props.user?.settings?.locale || 'en-us';
            Clipboard.setString(buildGroupUrl(locale, group.id));

        }

        SheetManager.hide('group-sheet');
    };

    onPressUpdatedConnectionType = (userId: string, type: 1 | 2 | 3 | 4 | 5) => {
        const { updateUserConnectionType } = this.props;
        const route = RootNavigation.getCurrentRoute();
        if (route?.name === 'ViewUser') {
            updateUserConnectionType(userId, type).then(() => {
                showToast.success({
                    text1: this.translate('alertTitles.updated'),
                });
            }).catch(() => {
                showToast.error({
                    text1: this.translate('alertTitles.backendErrorMessage'),
                });
            });
        }

        SheetManager.hide('user-sheet');
    };

    handleFirebasePushNotificationEvent = (data: false | { action: string }) => {
        const { user } = this.props;
        const isNotAuthorized = UsersService.isAuthorized(
            {
                type: AccessCheckType.NONE,
                levels: [AccessLevels.DEFAULT, AccessLevels.EMAIL_VERIFIED, AccessLevels.EMAIL_VERIFIED_MISSING_PROPERTIES],
                isPublic: true,
            },
            user
        );

        let targetRouteView = '';
        let targetRouteParams: any = {};
        if (data && !Array.isArray(data) && typeof (data) === 'object') {
            // Each native build only declares its own brand's intent filters,
            // so the action string we receive will already be brand-scoped.
            // Pick the matching enum so Teem/Habits taps route correctly when
            // running on those brand binaries.
            const brandIntents = CURRENT_BRAND_VARIATION === BrandVariations.HABITS
                ? PushNotifications.AndroidIntentActions.Habits
                : CURRENT_BRAND_VARIATION === BrandVariations.TEEM
                    ? PushNotifications.AndroidIntentActions.Teem
                    : PushNotifications.AndroidIntentActions.Therr;

            if (data.action === brandIntents.ACHIEVEMENT_COMPLETED
                || data.action === brandIntents.UNCLAIMED_ACHIEVEMENTS_REMINDER) {
                targetRouteView = 'Achievements';
            } else if (data.action === brandIntents.CREATE_A_MOMENT_REMINDER) {
                targetRouteView = 'Map';
            } else if (data.action === brandIntents.CREATE_YOUR_PROFILE_REMINDER) {
                targetRouteView = 'ManageAccount';
            } else if (data.action === brandIntents.COMPLETE_DRAFT_REMINDER) {
                targetRouteView = 'MyDrafts';
            } else if (data.action === brandIntents.LATEST_POST_LIKES_STATS
                || data.action === brandIntents.LATEST_POST_VIEWCOUNT_STATS) {
                // Author's own post stats — open their profile so they can
                // see the affected post in the user's content carousel.
                targetRouteView = 'ViewUser';
                if (user?.details?.id) {
                    targetRouteParams = { userInView: { id: user.details.id } };
                }
            } else if (data.action === brandIntents.UNREAD_NOTIFICATIONS_REMINDER) {
                targetRouteView = 'Notifications';
            } else if (data.action === brandIntents.INVITE_FRIENDS_REMINDER) {
                targetRouteView = 'Invite';
            } else if (data.action === brandIntents.NEW_AREAS_ACTIVATED) {
                targetRouteView = 'Areas';
            } else if (data.action === brandIntents.NEW_GROUP_INVITE
                || data.action === brandIntents.NEW_GROUP_MEMBERS) {
                targetRouteView = 'Groups';
                targetRouteParams = {
                    activeTab: GROUPS_CAROUSEL_TABS.GROUPS,
                };
            } else if (data.action === brandIntents.NEW_GROUP_MESSAGE) {
                targetRouteView = 'Groups';
                targetRouteParams = {
                    activeTab: GROUPS_CAROUSEL_TABS.GROUPS,
                };
            } else if (data.action === brandIntents.NEW_DIRECT_MESSAGE) {
                // Without the conversation's other-user-id we can only land
                // on the messaging hub; the per-thread navigation happens via
                // the data-only path on Notifee/handleRemoteMessageTap.
                targetRouteView = 'Notifications';
            } else if (data.action === brandIntents.NEW_CONNECTION
                || data.action === brandIntents.NEW_CONNECTION_REQUEST) {
                targetRouteView = 'Connect';
            } else if (data.action === brandIntents.NEW_LIKE_RECEIVED
                || data.action === brandIntents.NEW_SUPER_LIKE_RECEIVED
                || data.action === brandIntents.NEW_THOUGHT_REPLY_RECEIVED
                || data.action === brandIntents.NEW_THOUGHT_REPOST_RECEIVED) {
                targetRouteView = 'Notifications';
            } else if (data.action === brandIntents.DROP_RECEIVED
                || data.action === brandIntents.DROP_OPENED) {
                // Drops (docs/DROPS.md). The intent carries no extras we can rely on here, so
                // land on the inbox; the data-only tap path opens the drop itself.
                targetRouteView = 'Drops';
                targetRouteParams = {
                    activeTab: data.action === brandIntents.DROP_OPENED ? 'sent' : 'received',
                };
            } else if (data.action === brandIntents.NUDGE_SPACE_ENGAGEMENT) {
                targetRouteView = 'Areas';
            } else if (data.action === brandIntents.POST_VISIT_REVIEW_REMINDER) {
                targetRouteView = 'BookMarked';
            } else if (data.action === brandIntents.REPORT_CONFIRMED) {
                targetRouteView = 'Notifications';
            } else if (data.action?.endsWith(QUICK_ACTION_SUFFIXES.CREATE_MOMENT)) {
                // App-shortcut: jump straight into moment creation. EditMoment
                // destructures route.params (and calls nearbySpaces.find), so we
                // must pass a non-empty param object. Seed the location from the
                // user's last-known coords, matching the in-app create button.
                targetRouteView = 'EditMoment';
                targetRouteParams = {
                    imageDetails: {},
                    nearbySpaces: [],
                    latitude: user?.details?.lastKnownLatitude,
                    longitude: user?.details?.lastKnownLongitude,
                };
            } else if (data.action?.endsWith(QUICK_ACTION_SUFFIXES.CREATE_THOUGHT)) {
                // App-shortcut: jump straight into thought creation (no location).
                targetRouteView = 'EditThought';
            }
        }

        // The launch intent (android.intent.action.MAIN) also arrives here and routes nowhere;
        // see getIntentNavigation for why that must not push a signed-out user onto Login.
        const intentNavigation = getIntentNavigation(isNotAuthorized, targetRouteView);
        if (intentNavigation === 'login') {
            this.setState({
                targetRouteView,
                targetRouteParams,
            });
            RootNavigation.navigate('Login');
        } else if (intentNavigation === 'target') {
            RootNavigation.navigate(targetRouteView, targetRouteParams);
        }
    };

    /**
     * Maps a PushNotifications.Types value (carried in `data.type` on every
     * FCM payload — see push-notifications-service createMessage) to a route.
     *
     * Used as the universal fallback in handleNotifeeNotificationEvent so
     * notifications that lack a notificationPressActionId still land on a
     * sensible screen instead of dropping the user on the launch view. This
     * matters most for:
     *  - iOS APNs alert taps (createNotificationMessage payloads have no
     *    notificationPressActionId, so handleRemoteMessageTap synthesizes
     *    `default` and falls through every press-action branch).
     *  - Android FCM-rendered notifications with no clickAction / unmatched
     *    intent action.
     *  - Brand variants whose intent strings don't match the legacy
     *    handleFirebasePushNotificationEvent checks.
     */
    getRouteFromNotificationType = (
        notificationType: string | undefined,
        data: { [key: string]: any } | undefined,
    ): { targetRouteView: string; targetRouteParams: any } | null => {
        if (!notificationType) {
            return null;
        }

        const { user } = this.props;
        const currentUserId = user?.details?.id;

        // Object payloads are JSON-stringified by the backend
        // (push-notifications-service firebaseAdmin.ts createMessage), so
        // parse here defensively rather than assuming a type.
        const parseObject = (key: string): any => {
            const value = data?.[key];
            if (typeof value === 'string') {
                try {
                    return JSON.parse(value);
                } catch {
                    return null;
                }
            }
            if (typeof value === 'object' && value !== null) {
                return value;
            }
            return null;
        };

        const area = parseObject('area');
        const fromUser = parseObject('fromUser');
        const thought = parseObject('thought');
        const drop = parseObject('drop');
        const groupId = typeof data?.groupId === 'string' ? data.groupId : undefined;
        const postType = typeof data?.postType === 'string' ? data.postType : undefined;

        const buildMomentRoute = (m: any) => ({
            targetRouteView: 'ViewMoment',
            targetRouteParams: {
                isMyContent: m?.fromUserId === currentUserId,
                previousView: 'Map',
                moment: { id: m.id },
                momentDetails: m,
            },
        });
        const buildSpaceRoute = (s: any) => ({
            targetRouteView: 'ViewSpace',
            targetRouteParams: {
                isMyContent: s?.fromUserId === currentUserId,
                previousView: 'Map',
                space: { id: s.id },
                spaceDetails: s,
            },
        });
        const buildThoughtRoute = (t: any) => ({
            targetRouteView: 'ViewThought',
            targetRouteParams: {
                isMyContent: t?.fromUserId === currentUserId,
                previousView: 'Map',
                thought: { id: t.id },
                thoughtDetails: t,
            },
        });

        switch (notificationType) {
            // Automation reminders
            case PushNotifications.Types.createYourProfileReminder:
                return { targetRouteView: 'ManageAccount', targetRouteParams: {} };
            case PushNotifications.Types.createAMomentReminder:
                return { targetRouteView: 'Map', targetRouteParams: {} };
            case PushNotifications.Types.completeDraftReminder:
                return { targetRouteView: 'MyDrafts', targetRouteParams: {} };
            case PushNotifications.Types.latestPostLikesStats:
                if (currentUserId) {
                    return { targetRouteView: 'ViewUser', targetRouteParams: { userInView: { id: currentUserId } } };
                }
                return { targetRouteView: 'Notifications', targetRouteParams: {} };
            case PushNotifications.Types.latestPostViewcountStats:
                if (area?.id) return buildMomentRoute(area);
                if (currentUserId) {
                    return { targetRouteView: 'ViewUser', targetRouteParams: { userInView: { id: currentUserId } } };
                }
                return { targetRouteView: 'Notifications', targetRouteParams: {} };
            case PushNotifications.Types.unreadNotificationsReminder:
                return { targetRouteView: 'Notifications', targetRouteParams: {} };
            case PushNotifications.Types.unclaimedAchievementsReminder:
                return { targetRouteView: 'Achievements', targetRouteParams: {} };
            case PushNotifications.Types.inviteFriendsReminder:
                return { targetRouteView: 'Invite', targetRouteParams: {} };

            // Event-driven
            case PushNotifications.Types.achievementCompleted:
                return { targetRouteView: 'Achievements', targetRouteParams: {} };
            case PushNotifications.Types.connectionRequestAccepted:
            case PushNotifications.Types.newConnectionRequest:
                if (fromUser?.id) {
                    return { targetRouteView: 'ViewUser', targetRouteParams: { userInView: { id: fromUser.id } } };
                }
                return { targetRouteView: 'Connect', targetRouteParams: {} };
            case PushNotifications.Types.newDirectMessage:
                if (fromUser?.id) {
                    return {
                        targetRouteView: 'DirectMessage',
                        targetRouteParams: {
                            connectionDetails: { id: fromUser.id, userName: fromUser.userName },
                        },
                    };
                }
                return { targetRouteView: 'Notifications', targetRouteParams: {} };
            case PushNotifications.Types.newGroupInvite:
            case PushNotifications.Types.newGroupMembers:
                return {
                    targetRouteView: 'Groups',
                    targetRouteParams: { activeTab: GROUPS_CAROUSEL_TABS.GROUPS },
                };
            case PushNotifications.Types.newGroupMessage:
                if (groupId) {
                    return {
                        targetRouteView: 'ViewGroup',
                        targetRouteParams: { activeTab: GROUP_CAROUSEL_TABS.CHAT, id: groupId },
                    };
                }
                return {
                    targetRouteView: 'Groups',
                    targetRouteParams: { activeTab: GROUPS_CAROUSEL_TABS.GROUPS },
                };
            case PushNotifications.Types.newLikeReceived:
            case PushNotifications.Types.newSuperLikeReceived:
                if (postType === 'thoughts' && thought?.id) return buildThoughtRoute(thought);
                if (area?.id) {
                    if (postType === 'moments') return buildMomentRoute(area);
                    return buildSpaceRoute(area);
                }
                return { targetRouteView: 'Notifications', targetRouteParams: {} };
            case PushNotifications.Types.newAreasActivated:
                return { targetRouteView: 'Areas', targetRouteParams: {} };
            case PushNotifications.Types.nudgeSpaceEngagement:
                if (area?.id) return buildSpaceRoute(area);
                return { targetRouteView: 'Areas', targetRouteParams: {} };
            case PushNotifications.Types.proximityRequiredMoment:
                if (area?.id) return buildMomentRoute(area);
                return { targetRouteView: 'Map', targetRouteParams: {} };
            case PushNotifications.Types.proximityRequiredSpace:
                if (area?.id) return buildSpaceRoute(area);
                return { targetRouteView: 'Map', targetRouteParams: {} };
            case PushNotifications.Types.newThoughtReplyReceived:
            case PushNotifications.Types.newThoughtRepostReceived:
            case PushNotifications.Types.newThoughtMention:
                if (thought?.id) return buildThoughtRoute(thought);
                return { targetRouteView: 'Notifications', targetRouteParams: {} };
            case PushNotifications.Types.dropReceived:
            case PushNotifications.Types.dropOpened:
                if (drop?.id) return { targetRouteView: 'ViewDrop', targetRouteParams: { dropId: drop.id } };
                return {
                    targetRouteView: 'Drops',
                    targetRouteParams: {
                        activeTab: notificationType === PushNotifications.Types.dropOpened ? 'sent' : 'received',
                    },
                };
            case PushNotifications.Types.postVisitReviewReminder:
                if (area?.id) return buildSpaceRoute(area);
                return { targetRouteView: 'BookMarked', targetRouteParams: {} };
            case PushNotifications.Types.reportConfirmed:
                return { targetRouteView: 'Notifications', targetRouteParams: {} };

            // HABITS pact / streak / partner / habit-reminder notifications.
            // The matching screens (Pact view, Streak view, etc.) don't yet
            // exist in TherrMobile; route to the in-app notifications list as
            // a sensible default until those routes ship. Once the screens
            // land, swap these branches for direct deep links.
            case PushNotifications.Types.pactInvitation:
            case PushNotifications.Types.pactAccepted:
            case PushNotifications.Types.pactDeclined:
            case PushNotifications.Types.pactCompleted:
            case PushNotifications.Types.pactExpiring:
            case PushNotifications.Types.pactEnded:
            case PushNotifications.Types.partnerCheckedIn:
            case PushNotifications.Types.partnerMissedDay:
            case PushNotifications.Types.partnerCelebrated:
            case PushNotifications.Types.streakMilestone:
            case PushNotifications.Types.streakAtRisk:
            case PushNotifications.Types.streakBroken:
            case PushNotifications.Types.newPersonalRecord:
            case PushNotifications.Types.dailyHabitReminder:
            case PushNotifications.Types.morningMotivation:
            case PushNotifications.Types.eveningCheckIn:
            // Habit lifecycle milestones and check-ins
            // (docs/HABIT_LIFECYCLE_MESSAGING.md). Listed here rather than left
            // to `default` because that returns null — the notification would
            // render, be tappable, and open nothing.
            case PushNotifications.Types.habitEstablished:
            case PushNotifications.Types.habitAutomaticity:
            case PushNotifications.Types.habitMaintenanceCheckIn:
            case PushNotifications.Types.habitComeback:
                return { targetRouteView: 'Notifications', targetRouteParams: {} };

            default:
                return null;
        }
    };

    /**
     * Abstract handler for all/most notifee push notification interactions
     */
    handleNotifeeNotificationEvent = (event: Event, isInForeground: boolean, didCauseAppOpen = false): Promise<any> => {
        const { type, detail } = event;
        const { notification, pressAction } = detail;

        if (type === EventType.ACTION_PRESS || type === EventType.PRESS) {
            if (notification?.id && pressAction?.id === PushNotifications.PressActionIds.markAsRead) {
                // Remove the notification
                return notifee.cancelNotification(notification?.id);
            }

            // After the dismiss branch on purpose: "mark as read" clears the tray, it is not an
            // open. Every other press — the body or any action button — counts.
            reportPushOpen(notification?.data, pressAction?.id);

            const { user } = this.props;
            const isUserAuthorized = UsersService.isAuthorized(
                {
                    type: AccessCheckType.ALL,
                    levels: [AccessLevels.EMAIL_VERIFIED],
                },
                user
            );

            // NOTE: Consider only showing notifications if `isInForeground` is false. Otherwise, notifications
            // only appear after the user clicks the app when is was minimized

            // DEBUG logging only
            if (user?.details?.id === 'a730f85b-bc3a-46ab-97e9-48b8e5875f83') {
                MessagesService.sendAppLog({
                    'notification.id': notification?.id || '',
                    'notification.pressAction.id': pressAction?.id || '',
                    'notification.isInForeground': String(isInForeground),
                    'notification.eventType': String(type),
                    'notification.didCauseAppOpen': String(didCauseAppOpen),
                    'notification.isUserAuthorized': String(isUserAuthorized),
                    platformOS: Platform.OS,
                }, 'info');
            }

            if (notification?.id && pressAction?.id === PushNotifications.PressActionIds.exchange) {
                if (isUserAuthorized) {
                    RootNavigation.navigate('ExchangePointsDisclaimer');
                }
                return Promise.resolve();
            }

            if (notification?.id && pressAction?.id === PushNotifications.PressActionIds.drafts) {
                if (isUserAuthorized) {
                    RootNavigation.navigate('MyDrafts');
                }
                return Promise.resolve();
            }

            if (notification?.id && pressAction?.id === PushNotifications.PressActionIds.discovered) {
                if (isUserAuthorized) {
                    const parseIds = (raw: unknown): string[] => {
                        if (Array.isArray(raw)) {
                            return raw as string[];
                        }
                        if (typeof raw === 'string' && raw.length) {
                            try {
                                const parsed = JSON.parse(raw);
                                return Array.isArray(parsed) ? parsed : [];
                            } catch {
                                return [];
                            }
                        }
                        return [];
                    };
                    const activatedMomentIds = parseIds(notification?.data?.activatedMomentIds);
                    const activatedSpaceIds = parseIds(notification?.data?.activatedSpaceIds);
                    if (activatedMomentIds.length || activatedSpaceIds.length) {
                        RootNavigation.navigate('ActivatedAreas', {
                            activatedMomentIds,
                            activatedSpaceIds,
                        });
                    } else {
                        RootNavigation.navigate('Nearby');
                    }
                }
                return Promise.resolve();
            }

            if (notification?.id && pressAction?.id === PushNotifications.PressActionIds.momentView) {
                let area: any = {};
                if (typeof notification?.data?.area === 'string') {
                    area = JSON.parse(notification?.data?.area as string || '{}');
                } else if (typeof notification?.data?.area === 'object') {
                    area = notification?.data?.area;
                }

                if (area?.id) {
                    RootNavigation.navigate('ViewMoment', {
                        isMyContent: area?.fromUserId === user?.details?.id,
                        previousView: 'Map',
                        moment: {
                            id: area?.id,
                        },
                        momentDetails: area,
                    });
                }
                return Promise.resolve();
            }

            if (notification?.id && pressAction?.id === PushNotifications.PressActionIds.spaceView) {
                let area: any = {};
                if (typeof notification?.data?.area === 'string') {
                    area = JSON.parse(notification?.data?.area as string || '{}');
                } else if (typeof notification?.data?.area === 'object') {
                    area = notification?.data?.area;
                }

                if (area?.id) {
                    RootNavigation.navigate('ViewSpace', {
                        isMyContent: area?.fromUserId === user?.details?.id,
                        previousView: 'Map',
                        space: {
                            id: area?.id,
                        },
                        spaceDetails: area,
                    });
                }
                return Promise.resolve();
            }

            if (notification?.id && pressAction?.id === PushNotifications.PressActionIds.thoughtView) {
                let thought: any = {};
                if (typeof notification?.data?.thought === 'string') {
                    thought = JSON.parse(notification?.data?.thought as string || '{}');
                } else if (typeof notification?.data?.thought === 'object') {
                    thought = notification?.data?.thought;
                }

                if (thought?.id) {
                    RootNavigation.navigate('ViewThought', {
                        isMyContent: thought?.fromUserId === user?.details?.id,
                        previousView: 'Map',
                        thought: {
                            id: thought?.id,
                        },
                        thoughtDetails: thought,
                    });
                }
                return Promise.resolve();
            }

            if (notification?.id && pressAction?.id === PushNotifications.PressActionIds.dropView) {
                let drop: any = {};
                try {
                    drop = typeof notification?.data?.drop === 'string'
                        ? JSON.parse(notification?.data?.drop as string || '{}')
                        : (notification?.data?.drop || {});
                } catch {
                    drop = {};
                }

                if (drop?.id) {
                    RootNavigation.navigate('ViewDrop', { dropId: drop.id });
                } else {
                    RootNavigation.navigate('Drops');
                }
                return Promise.resolve();
            }

            if (notification?.id && pressAction?.id === PushNotifications.PressActionIds.nudge) {
                let area: any = {};
                if (typeof notification?.data?.area === 'string') {
                    area = JSON.parse(notification?.data?.area as string || '{}');
                } else if (typeof notification?.data?.area === 'object') {
                    area = notification?.data?.area;
                }

                // TODO: Implement better user experience to simplify performing action to earn rewards
                if (area?.id) {
                    RootNavigation.navigate('ViewSpace', {
                        isMyContent: area?.fromUserId === user?.details?.id,
                        previousView: 'Map',
                        space: {
                            id: area?.id,
                        },
                        spaceDetails: area,
                    });
                }
                return Promise.resolve();
            }

            if (notification?.id
                && (pressAction?.id === PushNotifications.PressActionIds.groupView || pressAction?.id === PushNotifications.PressActionIds.groupReplyToMsg)) {
                const groupId = notification?.data?.groupId as string;

                if (groupId) {
                    const routeParams = {
                        activeTab: GROUP_CAROUSEL_TABS.CHAT,
                        id: groupId,
                    };

                    if (!isUserAuthorized) {
                        this.setState({
                            targetRouteView: 'ViewGroup',
                            targetRouteParams: routeParams,
                        });

                        return Promise.resolve();
                    }

                    RootNavigation.navigate('ViewGroup',routeParams);
                }

                return Promise.resolve();
            }

            if (notification?.id
                && (pressAction?.id === PushNotifications.PressActionIds.dmView || pressAction?.id === PushNotifications.PressActionIds.dmReplyToMsg)) {
                let fromUserDetails: any = {};
                if (typeof notification?.data?.fromUser === 'string') {
                    fromUserDetails = JSON.parse(notification?.data?.fromUser as string || '{}');
                } else if (typeof notification?.data?.fromUser === 'object') {
                    fromUserDetails = notification?.data?.fromUser;
                }
                if (fromUserDetails?.id) {
                    const routeParams = {
                        connectionDetails: {
                            id: fromUserDetails.id,
                            userName: fromUserDetails.userName, // TODO: Ensure username rather than full name
                        },
                    };

                    if (!isUserAuthorized) {
                        this.setState({
                            targetRouteView: 'DirectMessage',
                            targetRouteParams: routeParams,
                        });

                        return Promise.resolve();
                    }

                    RootNavigation.navigate('DirectMessage', routeParams);
                }
                return Promise.resolve();
            }

            if (notification?.id && pressAction?.id === PushNotifications.PressActionIds.leaderboardView) {
                if (!isUserAuthorized) {
                    this.setState({
                        targetRouteView: 'Leaderboard',
                        targetRouteParams: {},
                    });

                    return Promise.resolve();
                }

                RootNavigation.navigate('Leaderboard');
                return Promise.resolve();
            }

            if (notification?.id && pressAction?.id === PushNotifications.PressActionIds.userView) {
                let fromUserDetails: any = {};
                if (typeof notification?.data?.fromUser === 'string') {
                    fromUserDetails = JSON.parse(notification?.data?.fromUser as string || '{}');
                } else if (typeof notification?.data?.fromUser === 'object') {
                    fromUserDetails = notification?.data?.fromUser;
                }
                if (fromUserDetails?.id) {
                    const routeParams = {
                        userInView: {
                            id: fromUserDetails.id,
                        },
                    };

                    if (!isUserAuthorized) {
                        this.setState({
                            targetRouteView: 'ViewUser',
                            targetRouteParams: routeParams,
                        });

                        return Promise.resolve();
                    }

                    RootNavigation.navigate('ViewUser', routeParams);
                }
                return Promise.resolve();
            }

            if (notification?.id && pressAction?.id === PushNotifications.PressActionIds.userAcceptConnectionRequest) {
                let fromUserDetails: any = {};
                if (typeof notification?.data?.fromUser === 'string') {
                    fromUserDetails = JSON.parse(notification?.data?.fromUser as string || '{}');
                } else if (typeof notification?.data?.fromUser === 'object') {
                    fromUserDetails = notification?.data?.fromUser;
                }
                if (fromUserDetails?.id) {
                    const routeParams = {
                        userInView: {
                            id: fromUserDetails.id,
                        },
                    };

                    if (!isUserAuthorized) {
                        this.setState({
                            targetRouteView: 'ViewUser',
                            targetRouteParams: routeParams,
                        });

                        return Promise.resolve();
                    }

                    this.props.updateUserConnection({
                        connection: {
                            otherUserId: fromUserDetails.id,
                            requestStatus: UserConnectionTypes.COMPLETE,
                        },
                        user: user.details,
                    }).then(() => {
                        showToast.success({
                            text1: this.translate('alertTitles.connectionAccepted'),
                        });
                    }).catch(() => {
                        showToast.error({
                            text1: this.translate('alertTitles.backendErrorMessage'),
                        });
                    }).finally(() => {
                        RootNavigation.navigate('ViewUser', routeParams);
                    });
                }
                return Promise.resolve();
            }

            if (notification?.id && pressAction?.id === PushNotifications.PressActionIds.discovered) {
                return Promise.resolve();
            }

            // Fallback: route by notification type when no specific press
            // action matched. This catches:
            //  - iOS APNs alert taps for createNotificationMessage payloads
            //    (no notificationPressActionId is set on the data, so
            //    handleRemoteMessageTap synthesizes a `default` press action).
            //  - Android FCM notification-payload taps with no clickAction
            //    or whose intent action wasn't matched in
            //    handleFirebasePushNotificationEvent.
            //  - HABITS / future notification types whose press-action ids
            //    aren't yet wired up above.
            // Without this, taps in those scenarios silently leave the user
            // on the launch screen with no navigation.
            const notificationType = typeof notification?.data?.type === 'string'
                ? notification.data.type
                : undefined;
            const fallbackRoute = this.getRouteFromNotificationType(notificationType, notification?.data);
            if (fallbackRoute) {
                if (!isUserAuthorized) {
                    this.setState({
                        targetRouteView: fallbackRoute.targetRouteView,
                        targetRouteParams: fallbackRoute.targetRouteParams,
                    });
                    return Promise.resolve();
                }
                RootNavigation.navigate(fallbackRoute.targetRouteView, fallbackRoute.targetRouteParams);
                return Promise.resolve();
            }
        }

        if (type === EventType.DISMISSED) {
            return Promise.resolve();
        }

        if (isInForeground) {
            // TODO: Display in-app toast notification?
        }

        return Promise.resolve();
    };

    handleNotifeeBackgroundNotificationEvent = () => {
        return notifee.onBackgroundEvent((event) => this.handleNotifeeNotificationEvent(event, false));
    };

    handleNotifeeForegroundNotificationEvent = () => {
        return notifee.onForegroundEvent((event) => this.handleNotifeeNotificationEvent(event, true));
    };

    /**
     * On iOS, data-only pushes now arrive as APNS alerts (see
     * push-notifications-service createDataOnlyMessage). When the OS renders
     * the alert and the user taps it, the tap comes through the Firebase
     * messaging module — NOT Notifee — so we normalize the FCM RemoteMessage
     * into the same event shape that handleNotifeeNotificationEvent expects
     * and reuse all the existing routing logic.
     */
    handleRemoteMessageTap = (remoteMessage: any) => {
        if (!remoteMessage?.data) {
            return;
        }
        const fakeEvent: any = {
            type: EventType.PRESS,
            detail: {
                notification: {
                    title: remoteMessage.data.notificationTitle?.toString?.() || '',
                    body: remoteMessage.data.notificationBody?.toString?.() || '',
                    data: remoteMessage.data,
                },
                pressAction: {
                    id: remoteMessage.data.notificationPressActionId?.toString?.()
                        || PushNotifications.PressActionIds.default,
                },
            },
        };
        this.handleNotifeeNotificationEvent(fakeEvent as Event, false, true);
    };

    /**
     * Notifee Push Notification caused app to open
     */
    handleOpenByNotifeeNotification = () => notifee.getInitialNotification()
        .then((initialNotification) => {
            if (initialNotification) {
                const event = {
                    type: EventType.PRESS,
                    detail: {
                        notification: initialNotification.notification,
                        pressAction: initialNotification.pressAction,
                    },
                };
                this.handleNotifeeNotificationEvent(event, false, true);
            }
        }).catch((err) => {
            console.log(err);
        });

    handleUrlEvent = (event) => {
        this.handleAppUniversalLinkURL(event.url);
    };

    /**
     * Firebase Push Notification caused app to open
     */
    handleAppUniversalLinkURL = (url) => {
        const { user } = this.props;
        const urlSplit = url?.split('?') || [];
        const viewMomentRegex = RegExp('moments/[0-9A-F]{8}-[0-9A-F]{4}-4[0-9A-F]{3}-[89AB][0-9A-F]{3}-[0-9A-F]{12}/view', 'i');
        const viewMomentFromDesktopRegex = RegExp('moments/([0-9A-F]{8}-[0-9A-F]{4}-4[0-9A-F]{3}-[89AB][0-9A-F]{3}-[0-9A-F]{12})', 'i');
        const viewSpaceRegex = RegExp('spaces/([0-9A-F]{8}-[0-9A-F]{4}-4[0-9A-F]{3}-[89AB][0-9A-F]{3}-[0-9A-F]{12})/view', 'i');
        const viewSpaceFromDesktopRegex = RegExp('spaces/([0-9A-F]{8}-[0-9A-F]{4}-4[0-9A-F]{3}-[89AB][0-9A-F]{3}-[0-9A-F]{12})', 'i');
        const viewUserRegex = RegExp('users/([0-9A-F]{8}-[0-9A-F]{4}-4[0-9A-F]{3}-[89AB][0-9A-F]{3}-[0-9A-F]{12})/view', 'i');
        const viewUserFromDesktopRegex = RegExp('users/([0-9A-F]{8}-[0-9A-F]{4}-4[0-9A-F]{3}-[89AB][0-9A-F]{3}-[0-9A-F]{12})', 'i');
        const viewEventRegex = RegExp('events/([0-9A-F]{8}-[0-9A-F]{4}-4[0-9A-F]{3}-[89AB][0-9A-F]{3}-[0-9A-F]{12})', 'i');
        const viewGroupRegex = RegExp('groups/([0-9A-F]{8}-[0-9A-F]{4}-4[0-9A-F]{3}-[89AB][0-9A-F]{3}-[0-9A-F]{12})', 'i');
        const viewPublicListRegex = RegExp('lists/([0-9A-F]{8}-[0-9A-F]{4}-4[0-9A-F]{3}-[89AB][0-9A-F]{3}-[0-9A-F]{12})/([a-z0-9-]+)', 'i');
        const inviteLinkRegex = RegExp('invite/link/([0-9A-F]{8}-[0-9A-F]{4}-4[0-9A-F]{3}-[89AB][0-9A-F]{3}-[0-9A-F]{12})', 'i');
        const locationSearch = parseLocationsLink(url);
        const isUserLoggedIn = isUserAuthenticated(user);
        const isUserMissingProps = UsersService.isAuthorized(
            {
                type: AccessCheckType.ALL,
                levels: [AccessLevels.EMAIL_VERIFIED_MISSING_PROPERTIES],
            },
            user
        );
        const isEmailVerified = UsersService.isAuthorized(
            {
                type: AccessCheckType.ANY,
                levels: [AccessLevels.EMAIL_VERIFIED, AccessLevels.EMAIL_VERIFIED_MISSING_PROPERTIES],
            },
            user
        );

        if (url?.includes('therr.com/?access_token=')) {
            // Route for 3rd party OAuth (Facebook, Instagram, etc.)
            // TODO: This is needs updated and tested
            const urlWithNoHash = url.split('#_');
            const cleanUrl = urlWithNoHash[0] || url;
            const queryStringSplit = cleanUrl.split('?');
            let authResult = {};
            if (!queryStringSplit[1]) {
                authResult = { error: 'missing-query-params' };
            } else {
                authResult = qs.parse(queryStringSplit[1]);
            }
            RootNavigation.replace('SocialSync', {
                authResult,
            });
        } else if (url?.includes('verify-account')) {
            if (urlSplit[1] && urlSplit[1].includes('token=')) {
                const verificationToken = urlSplit[1]?.split('token=')[1];
                if (!isUserLoggedIn && !isEmailVerified) {
                    RootNavigation.navigate('EmailVerification', {
                        verificationToken,
                    });
                }
            }
        } else if (url?.includes('therr.com/emails/unsubscribe')) {
            if (isUserLoggedIn && !isUserMissingProps) {
                RootNavigation.navigate('ManageNotifications');
            } else {
                this.setState({
                    targetRouteView: 'ManageNotifications',
                });
            }
        } else if (url?.includes('therr.com/achievements')) {
            if (isUserLoggedIn && !isUserMissingProps) {
                RootNavigation.navigate('Achievements');
            } else {
                this.setState({
                    targetRouteView: 'Achievements',
                });
            }
        } else if (url?.includes('therr.com/api-access') || url?.includes('therr.com/api-keys')) {
            // therr.com is an auto-verified App Link, so the marketing site's "Get an API key"
            // CTA opens this app instead of the browser. Without this branch it fell through
            // to handleOpenByNotifeeNotification and the user hit a dead end. The screen is
            // public, so route signed-out users there too rather than deferring to targetRouteView.
            // '/api-keys' is matched as well because older marketing links still point at it.
            RootNavigation.navigate('ApiAccess');
        } else if (url?.includes('therr.com/verify-phone')) {
            // Phone verification lives only inside the CreateProfile stack, so anything that
            // needs to send a user there — the bulk-invite 403, the profile checklist, an
            // email or SMS nudge — points at this URL. The web page at the same path is the
            // fallback for users without the app, and it verifies through the same endpoints.
            // Signed-out users cannot verify anything, so defer via targetRouteView and let
            // them land here after login rather than bouncing them to a screen that 401s.
            if (isUserLoggedIn) {
                RootNavigation.navigate('CreateProfile', { stage: 'phone' });
            } else {
                this.setState({
                    targetRouteView: 'CreateProfile',
                    targetRouteParams: { stage: 'phone' },
                });
            }
        } else if (url?.includes('therr.com/app-feedback')) {
            if (isUserLoggedIn && !isUserMissingProps) {
                RootNavigation.navigate('Home');
            } else {
                this.setState({
                    targetRouteView: 'Home',
                });
            }
        } else if (url?.match(inviteLinkRegex)) {
            // Magic invite link: send unauthenticated users to a pre-filled
            // signup (Register fetches the invite details from the token).
            // Already-authenticated users have an account, so ignore.
            const inviteToken = url.match(inviteLinkRegex)[1];
            if (!isUserLoggedIn) {
                RootNavigation.navigate('Register', { inviteToken });
            }
        } else if (url?.match(viewMomentRegex) || url?.match(viewMomentFromDesktopRegex)) {
            const momentId = (url?.match(viewMomentRegex) || url?.match(viewMomentFromDesktopRegex))[1];
            let targetRouteParams: any = {};
            if (momentId) {
                targetRouteParams = {
                    moment: {
                        id: momentId,
                    },
                };
            }
            if (isUserLoggedIn && !isUserMissingProps) {
                RootNavigation.navigate('ViewMoment', targetRouteParams);
            } else {
                this.setState({
                    targetRouteView: 'ViewMoment',
                    targetRouteParams,
                });
            }
        } else if (url?.match(viewSpaceRegex) || url?.match(viewSpaceFromDesktopRegex)) {
            const spaceId = (url?.match(viewSpaceRegex) || url?.match(viewSpaceFromDesktopRegex))[1];
            const queryParams = qs.parse(urlSplit[1] || '');
            const shouldTriggerCheckIn = queryParams.checkin === 'true';
            let targetRouteParams: any = {};
            if (spaceId) {
                targetRouteParams = {
                    space: {
                        id: spaceId,
                    },
                    shouldTriggerCheckIn,
                };
            }
            if (isUserLoggedIn && !isUserMissingProps) {
                RootNavigation.navigate('ViewSpace', targetRouteParams);
            } else {
                this.setState({
                    targetRouteView: 'ViewSpace',
                    targetRouteParams,
                });
            }
        } else if (url?.match(viewUserRegex) || url?.match(viewUserFromDesktopRegex)) {
            const userId = (url?.match(viewUserRegex) || url?.match(viewUserFromDesktopRegex))[1];
            let targetRouteParams: any = {};
            if (userId) {
                targetRouteParams = {
                    userInView: {
                        id: userId,
                    },
                };
            }
            if (isUserLoggedIn && !isUserMissingProps) {
                RootNavigation.navigate('ViewUser', targetRouteParams);
            } else {
                this.setState({
                    targetRouteView: 'ViewUser',
                    targetRouteParams,
                });
            }
        } else if (url?.match(viewEventRegex)) {
            const eventId = (url?.match(viewEventRegex))[1];
            let targetRouteParams: any = {};
            if (eventId) {
                targetRouteParams = {
                    previousView: 'Areas',
                    event: {
                        id: eventId,
                    },
                    eventDetails: {},
                };
            }
            if (isUserLoggedIn && !isUserMissingProps) {
                RootNavigation.navigate('ViewEvent', targetRouteParams);
            } else {
                this.setState({
                    targetRouteView: 'ViewEvent',
                    targetRouteParams,
                });
            }
        } else if (url?.match(viewGroupRegex)) {
            const groupId = (url?.match(viewGroupRegex))[1];
            let targetRouteParams: any = {};
            if (groupId) {
                targetRouteParams = {
                    id: groupId,
                };
            }
            if (isUserLoggedIn && !isUserMissingProps) {
                RootNavigation.navigate('ViewGroup', targetRouteParams);
            } else {
                this.setState({
                    targetRouteView: 'ViewGroup',
                    targetRouteParams,
                });
            }
        } else if (url?.match(viewPublicListRegex)) {
            // Public shareable list. For the owner, open MyLists so they can
            // navigate into their own editable list. For other viewers the
            // web page at this URL is the read-only experience; we don't yet
            // render other users' lists inside the app, so fall back to
            // opening MyLists for authed users / the Home route otherwise.
            // A dedicated in-app viewer is intentionally deferred to Phase 2.
            if (isUserLoggedIn && !isUserMissingProps) {
                RootNavigation.navigate('MyLists');
            } else {
                this.setState({ targetRouteView: 'MyLists' });
            }
        } else if (locationSearch) {
            // Directory pages (/locations/hotels, /locations/city/<city>/<category>, ...) open the map
            // on the same search. The map is public, so signed-out visitors go straight there too. Only
            // an account that still has its profile to finish has to wait.
            if (isUserLoggedIn && isUserMissingProps) {
                this.setState({
                    targetRouteView: 'Map',
                    targetRouteParams: { locationSearch },
                });
            } else {
                RootNavigation.navigate('Map', { locationSearch });
            }
        } else if (Platform.OS !== 'ios') {
            // IOS will use the notifee foreground listener instead
            this.handleOpenByNotifeeNotification();
        }
    };

    // Silent FCM token registration. Runs at login and on app launch when the
    // user is already authenticated; only proceeds if the OS-level notification
    // permission is already authorized, so it never surfaces an OS prompt.
    // Soft-asks (and the OS prompt itself) are owned by permissionsOrchestrator.
    tryRegisterDeviceTokenIfAuthorized = async () => {
        try {
            const status = await hasPermission(getMessaging());
            const authorized = status === AuthorizationStatus.AUTHORIZED
                || status === AuthorizationStatus.PROVISIONAL;
            if (!authorized) return;
            this.registerDeviceForFCM();
        } catch (err) {
            console.log('NOTIFICATIONS_HAS_PERMISSION_ERROR', err);
        }
    };

    registerDeviceForFCM = () => {
        const {
            addNotification,
            location,
            searchActiveMomentsByIds,
            searchActiveSpacesByIds,
            user,
            updateUser,
        } = this.props;
        // Avoid double-subscribing. The token chain is async so the
        // `unsubscribePushNotifications` ref is only set once getToken resolves;
        // the synchronous flag closes the race when two callers (e.g. login
        // transition + orchestrator's onGranted) trigger registration in the
        // same tick.
        if (this.fcmRegistrationStarted) return;
        this.fcmRegistrationStarted = true;
        registerDeviceForRemoteMessages(getMessaging())
            .then(() => getToken(getMessaging()))
            .then((deviceToken) => {
                axios.defaults.headers['x-user-device-token'] = deviceToken;
                // Register unconditionally. This was guarded on
                // `user.details.deviceMobileFirebaseToken !== deviceToken`, but that value is
                // the legacy *shared* users.deviceMobileFirebaseToken column, which every
                // branded app on the device overwrites in turn — so it says nothing about
                // whether THIS brand is registered. `updateUser` is the only path that writes
                // the brand-scoped main.userDeviceTokens row (via syncDeviceTokenForBrand), so
                // whenever the shared column already held this app's token the guard skipped
                // the call and the row was never written at all. Routing then fell back to the
                // shared column and delivered this brand's pushes to whichever app registered
                // last — a Friends with Habits streak reminder arriving in Therr. The value is
                // also never written back into Redux, and the `user` slice is redux-persisted,
                // so a stale snapshot suppressed re-registration across app updates.
                //
                // `fcmRegistrationStarted` above already limits this to one call per app
                // session, and the server-side upsert is idempotent.
                //
                // The device's IANA timezone rides along on the same call.
                // `main.users.settingsTimezone` has existed since the habits schema
                // landed and nothing has ever written it, which is why every scheduled
                // notification went out at one global hour — evening in America/Chicago
                // and 02:00 in Auckland. Reporting it here rather than through a new
                // endpoint is deliberate: this is already the one call that happens once
                // per app session on the push path, so a user who travels re-syncs the
                // next time they open the app, and a user with push disabled — who
                // cannot receive a scheduled reminder anyway — costs nothing.
                //
                // Sent only when the platform resolves a zone. The server rejects an
                // unrecognised value with a 400, so passing `undefined` through on the
                // rare device where `Intl` returns nothing would fail the device-token
                // registration this call actually exists for.
                const deviceTimeZone = getDeviceTimeZone();
                updateUser(user.details.id, {
                    deviceMobileFirebaseToken: deviceToken,
                    ...(deviceTimeZone ? { settingsTimezone: deviceTimeZone } : {}),
                });
                this.unsubscribePushNotifications = onMessage(getMessaging(), async (remoteMessage) => {
                    await wrapOnMessageReceived(true, remoteMessage);

                    if (remoteMessage?.data?.areasActivated) {
                        const parsedAreasData = typeof (remoteMessage?.data?.areasActivated) === 'string'
                            ? JSON.parse(remoteMessage?.data?.areasActivated)
                            : [];
                        const momentsData = parsedAreasData.filter((area) => area.momentId);
                        const spacesData = parsedAreasData.filter((area) => area.spaceId);
                        if (parsedAreasData.length) {
                            sendForegroundNotification({
                                title: this.translate('alertTitles.newAreasActivated'),
                                body: this.translate('alertMessages.newAreasActivated', {
                                    total: momentsData.length + spacesData.length,
                                }),
                                android: {
                                    pressAction: { id: PushNotifications.PressActionIds.discovered, launchActivity: 'default' },
                                },
                                data: {
                                    activatedMomentIds: JSON.stringify(momentsData.map((moment) => moment.momentId)),
                                    activatedSpaceIds: JSON.stringify(spacesData.map((space) => space.spaceId)),
                                },
                            }, getAndroidChannel(AndroidChannelIds.contentDiscovery, false));
                            if (momentsData.length) {
                                searchActiveMomentsByIds({
                                    userLatitude: location?.user?.latitude,
                                    userLongitude: location?.user?.longitude,
                                    withMedia: true,
                                    withUser: true,
                                    blockedUsers: user.details.blockedUsers,
                                    shouldHideMatureContent: user.details.shouldHideMatureContent,
                                }, momentsData.map((moment) => moment.momentId));
                            }
                            if (spacesData.length) {
                                searchActiveSpacesByIds({
                                    userLatitude: location?.user?.latitude,
                                    userLongitude: location?.user?.longitude,
                                    withMedia: true,
                                    withUser: true,
                                    blockedUsers: user.details.blockedUsers,
                                    shouldHideMatureContent: user.details.shouldHideMatureContent,
                                }, spacesData.map((space) => space.spaceId));
                            }
                        }
                    }
                    if (remoteMessage?.data?.notificationData) {
                        const parsedNotificationData = typeof (remoteMessage?.data?.notificationData) === 'string'
                            ? JSON.parse(remoteMessage?.data?.notificationData)
                            : {};
                        addNotification(parsedNotificationData);
                    }
                });
            })
            .catch((err) => {
                console.log('NOTIFICATIONS_ERROR', err);
                if (!__DEV__) {
                    try {
                        const crashlytics = getCrashlytics();
                        crashlyticsLog(crashlytics, `NOTIFICATIONS_ERROR: ${err?.message || String(err)}`);
                        recordError(crashlytics, err instanceof Error ? err : new Error(String(err)));
                    } catch {
                        // Crashlytics may not be initialized yet on very early startup.
                    }
                }
            });
    };

    shouldShowTopRightMenu = () => {
        return UsersService.isAuthorized(
            {
                type: AccessCheckType.ALL,
                levels: [],
            },
            this.props.user
        );
    };

    isUserEmailVerified = () => {
        return isUserEmailVerified(this.props.user);
    };

    isUserAuthenticated = () => {
        return isUserAuthenticated(this.props.user);
    };

    logout = async (userDetails) => {
        const { logout } = this.props;

        this.unsubscribePushNotifications && this.unsubscribePushNotifications();
        socketIO.disconnect();

        this.setState({
            targetRouteView: '',
            targetRouteParams: {},
        });

        // The tracker's listeners stay: they are added once, when the app starts, so removing them here
        // would leave the next person who signs in without them.
        this.stopBackgroundLocation();

        return logout(userDetails);
    };

    /**
     * Stops the tracker when a session ends, and drops what it could not upload. It sends its queue with
     * whatever login token it has by then, so the next person to sign in on this phone would be given the
     * last one's visits.
     */
    stopBackgroundLocation = () => {
        BackgroundGeolocation.stop()
            .then(() => (isLocationServicesEnabled() ? BackgroundGeolocation.destroyLocations() : undefined))
            .catch((err) => {
                console.error(`Failed to stop background location after logout: ${err}`);
                logEvent(getAnalytics(),'background_location_stop_error', {
                    userId: this.props.user?.details?.id,
                }).catch((logErr) => console.log(logErr));
            });
    };

    handleEulaAgree = () => {
        const { updateUser, user } = this.props;

        return updateUser(user.details.id, { hasAgreedToTerms: true });
    };

    /** Declining the terms signs the person out, and drops the prompts that were waiting behind them. */
    handleEulaDecline = () => {
        this.setState({ isBackgroundLocationDisclosureVisible: false });
        if (this.permissionPrimerResolve) {
            this.handlePermissionPrimerNotNow();
        }

        return this.logout(this.props.user?.details)
            .then(() => RootNavigation.reset({ index: 0, routes: [{ name: 'Login' }] }))
            .catch((err) => console.log(err));
    };

    handlePermissionPrimerAllow = () => {
        const resolve = this.permissionPrimerResolve;
        this.permissionPrimerResolve = null;
        this.setState({ permissionPrimerType: null });
        resolve?.(true);
    };

    handlePermissionPrimerNotNow = () => {
        const resolve = this.permissionPrimerResolve;
        this.permissionPrimerResolve = null;
        this.setState({ permissionPrimerType: null });
        resolve?.(false);
    };

    handleSplashSpinComplete = () => {
        this.setState({ isSplashSpinnerVisible: false });
    };

    render() {
        const {
            location,
            notifications,
            updateGpsStatus,
            user,
        } = this.props;
        const {
            appUpdatePromptType,
            isAppReviewPromptVisible,
            isBackgroundLocationDisclosureVisible,
            permissionPrimerType,
            isSplashSpinnerVisible,
            shouldSpinSplashLogo,
        } = this.state;
        const isEulaNeeded = isEulaAgreementNeeded(user);

        return (
            <>
                <NavigationContainer
                // Keyed on locale only so theme toggles do not remount the entire nav tree.
                // Locale change still requires a remount because route translators close over locale at construction.
                    key={this.props.user?.settings?.locale || 'en-us'}
                    // Restore the stack the user was already on across that remount. Without this the
                    // navigator falls back to its first screen, so switching languages from, say, the
                    // sign-up screen would bounce the user out to the landing/sign-in screen. Route
                    // names are locale-independent (`translate` returns the key when it is not a
                    // dictionary path), so a state captured under one locale is valid under any other.
                    // Undefined on first mount, which is the normal "start at the initial route" case.
                    initialState={this.lastNavigationState}
                    theme={buildNavTheme(this.theme, this.props.user?.settings?.mobileThemeName)}
                    ref={navigationRef}
                    onReady={() => {
                        const initialRouteName = navigationRef?.getCurrentRoute()?.name;
                        this.routeNameRef.current = initialRouteName;
                        this.lastNavigationState = navigationRef?.getRootState();
                        // onStateChange only fires on a change, so without this the screen a user
                        // first sees is never logged by name and reads as "(not set)" in GA4.
                        if (initialRouteName) {
                            logScreenView(getAnalytics(), {
                                screen_name: initialRouteName,
                                screen_class: initialRouteName,
                                is_authenticated: this.isUserAuthenticated() ? 'yes' : 'no',
                            }).catch((err) => console.log(err));
                        }
                        Promise.allSettled(preLoadImageList.map((image) => {
                            const img = Image.resolveAssetSource(image).uri;
                            return Image.prefetch(img);
                        })).finally(() => {
                        // TODO: Update users lastSessionStartAt property to track user activity
                        // Hand off to JS overlay with no fade: the overlay matches the native splash bg
                        // exactly, so the transition is invisible and the spin starts cleanly.
                            SplashScreen.hide({ fade: false });
                            this.setState({ shouldSpinSplashLogo: true });
                            // AppState never reports the launch itself as a change, so the
                            // cold-start path has to arm its own check.
                            this.scheduleAppReviewPromptCheck(APP_REVIEW_PROMPT_COLD_START_DELAY_MS);
                        });
                    }}
                    onStateChange={async () => {
                        // Capture synchronously, before any await, so a locale change dispatched
                        // during this tick still remounts with the up-to-date stack.
                        this.lastNavigationState = navigationRef?.getRootState();
                        const previousRouteName = this.routeNameRef.current;
                        const currentRouteName = navigationRef?.getCurrentRoute()?.name;
                        if (currentRouteName !== 'Map') {
                        // Prevent stuck tour on wrong routes
                            this.props.stopNavigationTour();
                        }

                        if (previousRouteName !== currentRouteName) {
                            await logScreenView(getAnalytics(), {
                                screen_name: currentRouteName,
                                screen_class: currentRouteName,
                                is_authenticated: this.isUserAuthenticated() ? 'yes' : 'no',
                            });
                        }
                        this.routeNameRef.current = currentRouteName;
                    }}
                >
                    <Stack.Navigator
                        id={undefined}
                        screenOptions={({ route, navigation }) => {
                            const themeName = this.props?.user?.settings?.mobileThemeName;
                            const currentScreen = route.name;
                            const currentScreenParams = (route.params as Record<string, any>) || {};
                            const isConnect = currentScreen === 'Connect';
                            const isAreas = currentScreen === 'Areas';
                            const isMoment = currentScreen === 'ViewMoment' || currentScreen === 'EditMoment';
                            const isMap = currentScreen === 'Map';
                            const hasLogoHeaderTitle = currentScreen === 'Login'
                            || currentScreen === 'Landing'
                            || currentScreen === 'Home'
                            || currentScreen === 'ForgotPassword'
                            || currentScreen === 'Nearby'
                            || currentScreen === 'EmailVerification'
                            || currentScreen === 'CreateProfile'
                            || currentScreen === 'Register';
                            const isAccentPage = currentScreen === 'EditMoment'
                            || currentScreen === 'EditSpace'
                            || currentScreen === 'ViewMoment'
                            || currentScreen === 'ViewGroup'
                            || currentScreen === 'ViewSpace';
                            let headerTitle;
                            let headerStyle = this.theme.styles.headerStyle;
                            let headerStyleName: any = 'light';
                            let headerTitleColor = themeName === 'light'
                                ? this.theme.colors.primary3
                                : this.theme.colors.textWhite;
                            const advancedSearchPlaceholderText = currentScreen === 'Areas'
                                ? this.translate('components.header.searchContentInput.placeholder')
                                : this.translate('components.header.searchInput.placeholder');
                            if (isMoment) {
                                headerStyleName = 'accent';
                                headerTitleColor = this.theme.colors.accentLogo;
                            }
                            if (isAccentPage) {
                                headerStyle = this.theme.styles.headerStyleAccent;
                            }
                            if (hasLogoHeaderTitle) {
                                headerTitle = () => <HeaderTherrLogo navigation={navigation} theme={this.theme} />;
                            }
                            const isSearchRoute = isAreas || isMap || isConnect;
                            let searchInputNode: React.ReactNode = null;
                            if (isAreas) {
                                searchInputNode = <HeaderSearchInput
                                    isAdvancedSearch
                                    navigation={navigation}
                                    theme={this.theme}
                                    themeForms={this.themeForms}
                                    placeholderText={advancedSearchPlaceholderText}
                                />;
                            }
                            if (isMap) {
                                searchInputNode = <HeaderSearchInput
                                    navigation={navigation}
                                    theme={this.theme}
                                    themeForms={this.themeForms}
                                    placeholderText={advancedSearchPlaceholderText}
                                />;
                            }
                            if (isConnect) {
                                searchInputNode = <HeaderSearchUsersInput
                                    navigation={navigation}
                                    theme={this.theme}
                                    themeForms={this.themeForms}
                                />;
                            }

                            const headerLeftNode = <HeaderMenuLeft
                                styleName={headerStyleName}
                                navigation={navigation}
                                isAuthenticated={user.isAuthenticated}
                                isEmailVerifed={this.isUserEmailVerified()}
                                theme={this.theme}
                            />;
                            const headerRightNode = this.shouldShowTopRightMenu() ?
                                <HeaderMenuRight
                                    currentScreen={currentScreen}
                                    currentScreenParams={currentScreenParams}
                                    navigation={navigation}
                                    notifications={notifications}
                                    styleName={headerStyleName}
                                    isEmailVerifed={this.isUserEmailVerified()}
                                    isVisible={this.shouldShowTopRightMenu()}
                                    location={location}
                                    logout={this.logout}
                                    updateGpsStatus={updateGpsStatus}
                                    showActionSheet={this.actionSheetShow}
                                    startNavigationTour={this.props.startNavigationTour}
                                    theme={this.theme}
                                    themeButtons={this.themeButtons}
                                    themeInfoModal={this.themeInfoModal}
                                    themeMenu={this.themeMenu}
                                /> :
                                <HeaderLinkRight
                                    navigation={navigation}
                                    themeForms={this.themeForms}
                                    styleName={headerStyleName}
                                />;

                            const baseOptions: any = {
                                animation: 'fade',
                                freezeOnBlur: true,
                                headerLeft: () => headerLeftNode,
                                headerRight: () => headerRightNode,
                                headerTitleStyle: {
                                    ...this.theme.styles.headerTitleStyle,
                                    color: headerTitleColor,
                                    textShadowOffset: { width: 0, height: 0 },
                                    textShadowRadius: 0,
                                },
                                headerTitleAlign: 'center',
                                headerStyle,
                                headerTransparent: false,
                                headerBackVisible: false,
                                headerBackTitle: '',
                                headerTitle,
                            };

                            // Use a custom JS header for every route so the left
                            // logo and right menu button sit flush against the
                            // screen edges. Native-stack's built-in header adds an
                            // inset that pushed them inward on non-search routes.
                            const customHeaderStyle = {
                                backgroundColor: headerStyle?.backgroundColor,
                                borderBottomColor: headerStyle?.borderBottomColor,
                                borderBottomWidth: headerStyle?.borderBottomWidth,
                            };
                            baseOptions.header = ({ options: hOpts, route: hRoute }: any) => {
                                let middleNode: React.ReactNode;
                                if (isSearchRoute) {
                                    middleNode = (
                                        <View style={{ flex: 1, flexDirection: 'row', marginHorizontal: 8 }}>
                                            {searchInputNode}
                                        </View>
                                    );
                                } else if (typeof hOpts?.headerTitle === 'function') {
                                    middleNode = (
                                        <View style={{ flex: 1, alignItems: 'center' }}>
                                            {hOpts.headerTitle({
                                                children: hOpts.title ?? hRoute.name,
                                                tintColor: headerTitleColor,
                                            })}
                                        </View>
                                    );
                                } else {
                                    const titleText = typeof hOpts?.headerTitle === 'string'
                                        ? hOpts.headerTitle
                                        : (hOpts?.title ?? hRoute.name);
                                    middleNode = (
                                        <View style={{ flex: 1, alignItems: 'center', paddingHorizontal: 8 }}>
                                            <Text
                                                numberOfLines={1}
                                                style={[
                                                    this.theme.styles.headerTitleStyle,
                                                    { color: headerTitleColor },
                                                ]}
                                            >
                                                {titleText}
                                            </Text>
                                        </View>
                                    );
                                }
                                return (
                                    <SafeAreaInsetsContext.Consumer>
                                        {(insets) => (
                                            <View style={[customHeaderStyle, { paddingTop: insets?.top ?? getHeaderTopInset() }]}>
                                                <View style={{
                                                    flexDirection: 'row',
                                                    alignItems: 'center',
                                                    height: 52,
                                                    paddingHorizontal: 8,
                                                }}>
                                                    {headerLeftNode}
                                                    {middleNode}
                                                    {headerRightNode}
                                                </View>
                                            </View>
                                        )}
                                    </SafeAreaInsetsContext.Consumer>
                                );
                            };

                            return baseOptions;
                        }}
                    >
                        {routes
                            .filter((route: any) => {
                                const routeOptions = route.options && typeof route.options === 'function'
                                    ? route.options()
                                    : {};

                                // Filter by feature flags first
                                const requiredFeatures: FeatureFlags[] = routeOptions.requiredFeatures || [];
                                if (requiredFeatures.length > 0) {
                                    const config = getConfig();
                                    const featureFlags = config.featureFlags || {};
                                    const allFeaturesEnabled = requiredFeatures.every(
                                        (flag: FeatureFlags) => featureFlags[flag] === true
                                    );
                                    if (!allFeaturesEnabled) {
                                        return false;
                                    }
                                }

                                // Then filter by access control
                                if (!routeOptions.access) {
                                    return true;
                                }

                                if (route.name === 'Landing' && user?.details?.id) {
                                    return false;
                                }

                                const isAuthorized = UsersService.isAuthorized(
                                    routeOptions.access,
                                    user
                                );

                                delete route.options.access;

                                return isAuthorized;
                            })
                            .map((route: any) => {
                                route.name = this.translate(route.name);
                                delete route.key;
                                return <Stack.Screen key={route.name} {...route} />;
                            })}
                    </Stack.Navigator>
                    {/* One prompt at a time: the terms come before every other prompt except an app update. */}
                    <EulaPromptModal
                        isVisible={isEulaNeeded && !isSplashSpinnerVisible && !appUpdatePromptType}
                        onAgree={this.handleEulaAgree}
                        onDecline={this.handleEulaDecline}
                        translate={this.translate}
                        themeButtons={this.themeButtons}
                    />
                    <BackgroundLocationDisclosureModal
                        isVisible={isBackgroundLocationDisclosureVisible && !isEulaNeeded}
                        onAccept={this.handleBackgroundLocationDisclosureAccept}
                        onDecline={this.handleBackgroundLocationDisclosureDecline}
                        translate={this.translate}
                        themeDisclosure={this.themeDisclosure}
                    />
                    {/* The primer also waits until the location disclosure is answered. */}
                    {permissionPrimerType && !isBackgroundLocationDisclosureVisible && !isEulaNeeded ? (
                        <PermissionPrimerModal
                            permissionType={permissionPrimerType}
                            isVisible={!!permissionPrimerType}
                            onAllow={this.handlePermissionPrimerAllow}
                            onNotNow={this.handlePermissionPrimerNotNow}
                            translate={this.translate}
                            themeDisclosure={this.themeDisclosure}
                        />
                    ) : null}
                    <AppReviewPromptModal
                        isVisible={isAppReviewPromptVisible}
                        onClose={this.handleAppReviewPromptClose}
                        translate={this.translate}
                        themeModal={this.themeConfirmModal}
                        themeButtons={this.themeButtons}
                    />
                    <AppUpdatePromptModal
                        promptType={appUpdatePromptType}
                        onClose={this.handleAppUpdatePromptClose}
                        translate={this.translate}
                        themeModal={this.themeConfirmModal}
                        themeButtons={this.themeButtons}
                    />

                </NavigationContainer>
                {isSplashSpinnerVisible ? (
                    <SplashLogoSpinner
                        start={shouldSpinSplashLogo}
                        onAnimationComplete={this.handleSplashSpinComplete}
                    />
                ) : null}
            </>
        );
    }
}

export default connect(mapStateToProps, mapDispatchToProps)(Layout);
