import { Platform } from 'react-native';
import {
    afterEach, describe, expect, it, jest,
} from '@jest/globals';
import { canShowOwnLocationOnMap, isLocationPermissionBlocked } from '../../main/utilities/requestOSPermissions';

jest.mock('react-native-permissions', () => ({
    PERMISSIONS: {
        IOS: { LOCATION_ALWAYS: 'ios.always', LOCATION_WHEN_IN_USE: 'ios.whenInUse' },
        ANDROID: {},
    },
    RESULTS: {},
    requestMultiple: jest.fn(),
}));
jest.mock('react-native-contacts', () => ({ __esModule: true, default: {} }));

// Turning the dot on makes iOS ask for location, so it has to wait for the answer (#3228).
describe('canShowOwnLocationOnMap', () => {
    const originalOS = Platform.OS;

    afterEach(() => {
        Platform.OS = originalOS;
    });

    it('waits for permission on iOS', () => {
        Platform.OS = 'ios';

        expect(canShowOwnLocationOnMap({})).toBe(false);
        expect(canShowOwnLocationOnMap(undefined)).toBe(false);
        expect(canShowOwnLocationOnMap({ 'ios.always': 'denied', 'ios.whenInUse': 'blocked' })).toBe(false);
    });

    it('accepts either kind of iOS permission', () => {
        Platform.OS = 'ios';

        expect(canShowOwnLocationOnMap({ 'ios.always': 'denied', 'ios.whenInUse': 'granted' })).toBe(true);
        expect(canShowOwnLocationOnMap({ 'ios.always': 'granted' })).toBe(true);
    });

    it('leaves Android as it was, where the dot asks for nothing', () => {
        Platform.OS = 'android';

        expect(canShowOwnLocationOnMap({})).toBe(true);
    });
});

// Only a permission the OS will not ask for again should send people to Settings (#3409).
describe('isLocationPermissionBlocked', () => {
    const ANDROID_FINE = 'android.permission.ACCESS_FINE_LOCATION';

    it('is true once the OS stops asking', () => {
        expect(isLocationPermissionBlocked({ 'ios.always': 'blocked', 'ios.whenInUse': 'blocked' })).toBe(true);
        expect(isLocationPermissionBlocked({ [ANDROID_FINE]: 'never_ask_again' })).toBe(true);
    });

    it('is false while the OS can still ask, or one kind of access is allowed', () => {
        expect(isLocationPermissionBlocked({ [ANDROID_FINE]: 'denied' })).toBe(false);
        expect(isLocationPermissionBlocked({ 'ios.always': 'blocked', 'ios.whenInUse': 'granted' })).toBe(false);
        expect(isLocationPermissionBlocked(undefined)).toBe(false);
    });
});
