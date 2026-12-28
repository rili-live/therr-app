import 'react-native';
import React from 'react';
import { Linking, Text } from 'react-native';

// Note: test renderer must be required after react-native.
import renderer, { act } from 'react-test-renderer';

import {
    it, describe, beforeEach, afterEach, expect, jest,
} from '@jest/globals';

import { Provider as PaperProvider } from 'react-native-paper';
import ImageCropPicker from 'react-native-image-crop-picker';
import { logEvent } from '@react-native-firebase/analytics';

/**
 * Attaching a proof photo used to ask for the camera even to choose an existing photo, so
 * refusing the camera blocked both buttons with no way to Settings (#3409).
 */

jest.mock('react-native-toast-message', () => ({
    __esModule: true,
    default: { show: jest.fn(), hide: jest.fn() },
}));

jest.mock('react-native-image-crop-picker', () => ({
    __esModule: true,
    default: { openPicker: jest.fn(), openCamera: jest.fn() },
}));

jest.mock('react-native-blob-util', () => ({ fetch: jest.fn(), wrap: jest.fn() }));

jest.mock('@react-native-firebase/analytics', () => ({
    __esModule: true,
    getAnalytics: jest.fn(() => ({})),
    logEvent: jest.fn(() => Promise.resolve()),
}));

jest.mock('react-native-permissions', () => ({
    __esModule: true,
    PERMISSIONS: { IOS: { CAMERA: 'camera' }, ANDROID: { CAMERA: 'camera' } },
}));

const mockRequestCamera: any = jest.fn();
jest.mock('../../main/utilities/requestOSPermissions', () => ({
    __esModule: true,
    requestOSCameraPermissions: (...args: any[]) => mockRequestCamera(...args),
}));

const mockToastError: any = jest.fn();
jest.mock('../../main/utilities/toasts', () => ({
    __esModule: true,
    showToast: { error: (...args: any[]) => mockToastError(...args) },
}));

import CheckinDetailForm from '../../main/components/Habits/CheckinDetailForm';
import { buildStyles as buildHabitStyles } from '../../main/styles/habits';
import { getTheme } from '../../main/styles/themes';

const TAKE_PHOTO = 'pages.habits.checkinProof.takePhoto';
const CHOOSE_PHOTO = 'pages.habits.checkinProof.choosePhoto';
const picker: any = ImageCropPicker;
const photo = { path: '/tmp/proof.jpg', mime: 'image/jpeg', size: 1234 };

let component: renderer.ReactTestRenderer;
const onChange: any = jest.fn();
const lastDraft = () => onChange.mock.calls[onChange.mock.calls.length - 1][0];

const press = async (text: string) => {
    let node: any = component.root.findAllByType(Text).find((t) => t.props.children === text);
    while (node && typeof node.props.onPress !== 'function') {
        node = node.parent;
    }
    await act(async () => {
        node.props.onPress();
        await new Promise((resolve) => setImmediate(resolve));
    });
};

describe('CheckinDetailForm — attaching a photo', () => {
    beforeEach(async () => {
        jest.clearAllMocks();
        mockRequestCamera.mockResolvedValue({ camera: 'blocked' });
        picker.openPicker.mockResolvedValue(photo);
        picker.openCamera.mockResolvedValue(photo);
        await act(async () => {
            component = renderer.create(
                <PaperProvider>
                    <CheckinDetailForm
                        userId="me"
                        onChange={onChange}
                        translate={(key: string) => key}
                        colors={getTheme('light').colors}
                        styles={buildHabitStyles('light').styles}
                    />
                </PaperProvider>,
            );
        });
    });

    afterEach(() => {
        act(() => component.unmount());
    });

    it('chooses an existing photo with the camera denied, without asking for the camera', async () => {
        await press(CHOOSE_PHOTO);

        expect(mockRequestCamera).not.toHaveBeenCalled();
        expect(lastDraft().image).toEqual(photo);
    });

    // The check-in screen tells a stored photo from a new one by this object (#3820).
    it('keeps one photo object while the note changes, and makes a new one for every pick', async () => {
        await press(CHOOSE_PHOTO);
        const { image } = lastDraft();
        act(() => component.root.findAll((node) => !!node.props.onChangeText)[0].props.onChangeText('Longer note'));

        expect(lastDraft().notes).toBe('Longer note');
        expect(lastDraft().image).toBe(image);

        act(() => component.root.findAll((node) => !!node.props.onPress
            && node.props.accessibilityLabel === 'pages.habits.checkinProof.removePhoto')[0].props.onPress());
        expect(lastDraft().image).toBeNull();

        await press(CHOOSE_PHOTO);
        expect(lastDraft().image).toEqual(image);
        expect(lastDraft().image).not.toBe(image);
    });

    it('takes a photo once the camera is allowed', async () => {
        mockRequestCamera.mockResolvedValue({ camera: 'granted' });
        await press(TAKE_PHOTO);

        expect(picker.openPicker).not.toHaveBeenCalled();
        expect(lastDraft().image).toEqual(photo);
    });

    it('leads to Settings when the camera is denied', async () => {
        const openSettings = jest.spyOn(Linking, 'openSettings').mockResolvedValue(undefined as never);
        await press(TAKE_PHOTO);

        expect(picker.openCamera).not.toHaveBeenCalled();
        expect(lastDraft().image).toBeNull();
        mockToastError.mock.calls[0][0].onPress();
        expect(openSettings).toHaveBeenCalledTimes(1);
        openSettings.mockRestore();
    });

    it('attaches nothing and stays quiet when the picker is cancelled', async () => {
        picker.openPicker.mockRejectedValue({ code: 'E_PICKER_CANCELLED', message: 'User cancelled image selection' });
        await press(CHOOSE_PHOTO);

        expect(lastDraft().image).toBeNull();
        expect(mockToastError).not.toHaveBeenCalled();
        expect(logEvent).not.toHaveBeenCalled();
    });

    it('logs a picker failure under the check-in event', async () => {
        picker.openPicker.mockRejectedValue(new Error('Cannot decode image'));
        await press(CHOOSE_PHOTO);

        expect(lastDraft().image).toBeNull();
        expect(logEvent).toHaveBeenCalledWith(expect.anything(), 'checkin_proof_picker_error', expect.objectContaining({ userId: 'me' }));
    });
});
