import { Linking, Platform } from 'react-native';
import {
    afterEach, beforeEach, describe, expect, it, jest,
} from '@jest/globals';
import ImageCropPicker from 'react-native-image-crop-picker';
import { logEvent } from '@react-native-firebase/analytics';
import { requestOSCameraPermissions } from '../../main/utilities/requestOSPermissions';
import { showToast } from '../../main/utilities/toasts';
import pickImage from '../../main/utilities/pickImage';

/**
 * Choosing an existing photo used to ask for the camera first, and denying the camera blocked
 * the photo library too, with no way to Settings (#3409).
 */

jest.mock('react-native-image-crop-picker', () => ({
    __esModule: true,
    default: { openCamera: jest.fn(), openPicker: jest.fn() },
}));

jest.mock('react-native-blob-util', () => ({ fetch: jest.fn(), wrap: jest.fn() }));

jest.mock('@react-native-firebase/analytics', () => ({
    getAnalytics: jest.fn(() => ({})),
    logEvent: jest.fn(() => Promise.resolve()),
}));

jest.mock('react-native-permissions', () => ({
    PERMISSIONS: { IOS: { CAMERA: 'ios.camera' }, ANDROID: { CAMERA: 'android.camera' } },
}));

jest.mock('../../main/utilities/content', () => ({ signImageUrl: jest.fn() }));

jest.mock('../../main/utilities/requestOSPermissions', () => ({
    requestOSCameraPermissions: jest.fn(),
}));

jest.mock('../../main/utilities/toasts', () => ({ showToast: { error: jest.fn() } }));

const picker: any = ImageCropPicker;
const requestCamera: any = requestOSCameraPermissions;
const toastError: any = showToast.error;
const image = { path: 'file:///tmp/a.jpg' };
const pick = (source: 'camera' | 'upload', overrides = {}) => pickImage({
    source, pickerOptions: { cropping: true }, translate: (key: string) => key, userId: 'u1', ...overrides,
});

describe('pickImage', () => {
    const originalOS = Platform.OS;

    beforeEach(() => {
        jest.clearAllMocks();
        Platform.OS = 'ios';
        requestCamera.mockResolvedValue({ 'ios.camera': 'blocked' });
        picker.openPicker.mockResolvedValue(image);
        picker.openCamera.mockResolvedValue(image);
    });

    afterEach(() => {
        Platform.OS = originalOS;
    });

    it('opens the library without asking for the camera, even when the camera is denied', async () => {
        await expect(pick('upload')).resolves.toBe(image);

        expect(requestCamera).not.toHaveBeenCalled();
        expect(toastError).not.toHaveBeenCalled();
    });

    it('takes a photo once the camera is allowed', async () => {
        requestCamera.mockResolvedValue({ 'ios.camera': 'granted' });

        await expect(pick('camera')).resolves.toBe(image);
        expect(picker.openCamera).toHaveBeenCalledWith({ cropping: true });
    });

    it('does not open a denied camera, and leads to Settings', async () => {
        const openSettings = jest.spyOn(Linking, 'openSettings').mockResolvedValue(undefined as never);

        await expect(pick('camera')).resolves.toEqual({ errorCode: 'permission' });

        expect(picker.openCamera).not.toHaveBeenCalled();
        toastError.mock.calls[0][0].onPress();
        expect(openSettings).toHaveBeenCalledTimes(1);
    });

    it('leads to Settings when the photo library itself is denied', async () => {
        picker.openPicker.mockRejectedValue({ code: 'E_NO_LIBRARY_PERMISSION' });

        await expect(pick('upload')).resolves.toEqual({ errorCode: 'permission' });
        expect(toastError.mock.calls[0][0].onPress).toBeInstanceOf(Function);
    });

    it('needs only the camera answer on Android, not photo access', async () => {
        Platform.OS = 'android';
        requestCamera.mockResolvedValue({ 'android.camera': 'granted', 'android.readMediaImages': 'denied' });

        await expect(pick('camera')).resolves.toBe(image);
    });

    it('stays quiet when the user answered "Not now" to our own explainer', async () => {
        const requestCameraAccess = () => Promise.resolve({ isGranted: false, isDeniedByOS: false });

        await expect(pick('camera', { requestCameraAccess })).resolves.toEqual({ errorCode: 'permission' });
        expect(toastError).not.toHaveBeenCalled();
    });

    it('treats a back press as a cancel, not an error', async () => {
        picker.openPicker.mockRejectedValue({ code: 'E_PICKER_CANCELLED' });

        await expect(pick('upload')).resolves.toEqual({ didCancel: true });
        expect(logEvent).not.toHaveBeenCalled();
    });

    it('resolves instead of rejecting on a failure with no message', async () => {
        picker.openPicker.mockRejectedValue({});

        await expect(pick('upload')).resolves.toEqual({ errorCode: 'failed' });
    });
});
