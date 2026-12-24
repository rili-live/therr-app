import {
    Permission,
    PermissionsAndroid,
    Platform,
} from 'react-native';
import {
    requestMultiple,
    PERMISSIONS,
} from 'react-native-permissions';
import Contacts from 'react-native-contacts';
import { FeatureFlags } from 'therr-js-utilities/constants';
import getConfig from './getConfig';

const isLocationServicesEnabled = () => getConfig()?.featureFlags?.[FeatureFlags.ENABLE_LOCATION_SERVICES] !== false;

const makePermissionsUniform = (permissions) => {
    return permissions;
};

const checkAndroidPermission = (requestedPermissions: Permission, storePermissionsResponse) => PermissionsAndroid.check(requestedPermissions)
    .then((isGranted) => {
        storePermissionsResponse({
            [requestedPermissions]: isGranted ? 'granted' : 'never_ask_again',
        });
        return isGranted;
    });

const isLocationPermissionGranted = (permissions) => {
    return (permissions[PermissionsAndroid.PERMISSIONS.ACCESS_COARSE_LOCATION] === 'granted')
        || (permissions[PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION] === 'granted')
        || permissions[PERMISSIONS.IOS.LOCATION_ALWAYS] === 'granted'
        || permissions[PERMISSIONS.IOS.LOCATION_WHEN_IN_USE] === 'granted';
};

/**
 * Whether the OS will no longer show its location prompt, so only Settings can turn it on.
 * iOS says `blocked` after one refusal, Android `never_ask_again` after two.
 */
const isLocationPermissionBlocked = (permissions): boolean => !isLocationPermissionGranted(permissions || {}) && [
    PermissionsAndroid.PERMISSIONS.ACCESS_COARSE_LOCATION,
    PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION,
    PERMISSIONS.IOS.LOCATION_ALWAYS,
    PERMISSIONS.IOS.LOCATION_WHEN_IN_USE,
].some((key) => ['blocked', 'never_ask_again'].includes(permissions?.[key]));

/**
 * Android reports nothing when location is allowed in Settings, so a "never ask again" we stored goes on
 * refusing people. Call when the app returns to the foreground. iOS has `onProviderChange` for this.
 */
const recheckBlockedAndroidLocation = (permissions, storePermissionsResponse): Promise<any> => {
    if (Platform.OS === 'ios' || !isLocationServicesEnabled() || !isLocationPermissionBlocked(permissions)) {
        return Promise.resolve();
    }

    return Promise.all([
        PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION,
        PermissionsAndroid.PERMISSIONS.ACCESS_COARSE_LOCATION,
    ].map((permission) => PermissionsAndroid.check(permission).then((isGranted) => {
        if (isGranted) {
            storePermissionsResponse({ [permission]: 'granted' });
        }
    })));
};

/**
 * Whether the map may show the user's own position. On iOS turning the dot on is itself the
 * request: the system prompt appears as soon as the map mounts, on top of our own disclosure
 * and before the user has asked for anything (#3228).
 */
const canShowOwnLocationOnMap = (permissions): boolean => Platform.OS !== 'ios'
    || isLocationPermissionGranted(permissions || {});

const requestAndroidPermission = (requestedPermissions: any[], storePermissionsResponse) => PermissionsAndroid.requestMultiple(requestedPermissions)
    .then((grantedPermissions) => {
        storePermissionsResponse(makePermissionsUniform(grantedPermissions));
        return grantedPermissions;
    });

const requestIOSPermissions = (requestedPermissions: any[], storePermissionsResponse) => requestMultiple(requestedPermissions)
    .then((grantedPermissions) => {
        storePermissionsResponse(makePermissionsUniform(grantedPermissions));
        return grantedPermissions;
    });

const requestOSCameraPermissions = (storePermissionsResponse) => {
    switch (Platform.OS) {
        case 'ios':
            return requestIOSPermissions([
                PERMISSIONS.IOS.CAMERA,
            ], storePermissionsResponse);
        case 'android':
            // Only request CAMERA. READ_MEDIA_IMAGES is intentionally NOT requested:
            // gallery selection goes through openPicker() (the Android system photo
            // picker), which grants per-item access without any media permission — and
            // declaring READ_MEDIA_IMAGES violates Google Play's photo/video policy.
            // WRITE_EXTERNAL_STORAGE is only needed on API < 33 for legacy camera output;
            // on API 33+ scoped storage handles the camera temp file with no permission.
            return requestAndroidPermission([
                PermissionsAndroid.PERMISSIONS.CAMERA,
                ...((Platform.Version && Platform.Version < 33)
                    ? [PermissionsAndroid.PERMISSIONS.WRITE_EXTERNAL_STORAGE]
                    : []),
            ], storePermissionsResponse);
        default:
            return Promise.reject();
    }
};

const requestOSContactsPermissions = (storePermissionsResponse) => {
    switch (Platform.OS) {
        case 'ios':
            return Contacts.requestPermission().then((response) => {
                return {
                    [PERMISSIONS.IOS.CONTACTS]: response === 'authorized' ? 'granted' : response,
                };
            });
            // return requestIOSPermissions([
            //     PERMISSIONS.IOS.CONTACTS,
            // ], storePermissionsResponse);
        case 'android':
            return requestAndroidPermission([
                PermissionsAndroid.PERMISSIONS.READ_CONTACTS,
            ], storePermissionsResponse);
        default:
            return Promise.reject();
    }
};

const requestOSMapPermissions = (storePermissionsResponse, useFineAccurracy = true) => {
    if (!isLocationServicesEnabled()) {
        const denied = Platform.OS === 'ios'
            ? {
                [PERMISSIONS.IOS.LOCATION_ALWAYS]: 'denied',
                [PERMISSIONS.IOS.LOCATION_WHEN_IN_USE]: 'denied',
            }
            : {
                [PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION]: 'denied',
                [PermissionsAndroid.PERMISSIONS.ACCESS_COARSE_LOCATION]: 'denied',
            };
        storePermissionsResponse(denied);
        return Promise.resolve(denied);
    }
    switch (Platform.OS) {
        case 'ios':
            return requestIOSPermissions([
                PERMISSIONS.IOS.LOCATION_ALWAYS,
                PERMISSIONS.IOS.LOCATION_WHEN_IN_USE,
            ], storePermissionsResponse);
        case 'android':
            return requestAndroidPermission([
                useFineAccurracy ? PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION : PermissionsAndroid.PERMISSIONS.ACCESS_COARSE_LOCATION,
            ], storePermissionsResponse);
        default:
            return Promise.reject();
    }
};

export {
    canShowOwnLocationOnMap,
    checkAndroidPermission,
    isLocationPermissionBlocked,
    isLocationPermissionGranted,
    recheckBlockedAndroidLocation,
    requestOSCameraPermissions,
    requestOSContactsPermissions,
    requestOSMapPermissions,
};
