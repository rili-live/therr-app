import { Platform } from 'react-native';
import { PERMISSIONS } from 'react-native-permissions';
import ImageCropPicker from 'react-native-image-crop-picker';
import { getAnalytics, logEvent } from '@react-native-firebase/analytics';
import { requestOSCameraPermissions } from './requestOSPermissions';
import { showPermissionSettingsToast } from './permissionSettings';
import { classifyImagePickerError } from './userImage';

export type ImageSource = 'camera' | 'upload';

export interface ICameraAccess {
    isGranted: boolean;
    /** The OS refused, rather than the user answering "Not now" to our own explainer. */
    isDeniedByOS: boolean;
}

/** The picked image, or a result with `didCancel` / `errorCode` set, which screens ignore. */
export interface IPickImageResult {
    path?: string;
    didCancel?: boolean;
    errorCode?: 'permission' | 'failed';
    [key: string]: any;
}

interface IPickImageArgs {
    source: ImageSource;
    pickerOptions: any;
    translate: Function;
    userId?: string;
    requestCameraAccess?: () => Promise<ICameraAccess>;
}

/**
 * Only the camera answer counts. On Android the same request also asks for photo access, which
 * the camera does not need, and someone who shares "selected photos" only would be refused.
 */
const requestCameraFromOS = (): Promise<ICameraAccess> => requestOSCameraPermissions(() => {}).then((response) => {
    const cameraPermission = Platform.OS === 'ios' ? PERMISSIONS.IOS.CAMERA : PERMISSIONS.ANDROID.CAMERA;
    const isGranted = response?.[cameraPermission] === 'granted';

    return { isGranted, isDeniedByOS: !isGranted };
});

const logPickerEvent = (name: string, userId?: string) => {
    logEvent(getAnalytics(), name, { platform: Platform.OS, userId }).catch((err) => console.log(err));
};

/**
 * Takes a photo or opens the photo library, and never rejects.
 *
 * The camera permission is requested only for the camera. The library asks for whatever it needs
 * itself, so choosing an existing photo works with the camera denied (#3409).
 */
const pickImage = async ({
    source,
    pickerOptions,
    translate,
    userId,
    requestCameraAccess = requestCameraFromOS,
}: IPickImageArgs): Promise<IPickImageResult> => {
    const onDeniedByOS = () => {
        logPickerEvent('permissions_denied_issue', userId);
        showPermissionSettingsToast(translate, 'cameraOrFile');
    };

    try {
        if (source === 'camera') {
            const { isGranted, isDeniedByOS } = await requestCameraAccess();
            if (!isGranted) {
                // "Not now" on our own explainer stays quiet: a toast would read as a scolding.
                if (isDeniedByOS) {
                    onDeniedByOS();
                }
                return { errorCode: 'permission' };
            }
            return await ImageCropPicker.openCamera(pickerOptions) as IPickImageResult;
        }

        return await ImageCropPicker.openPicker(pickerOptions) as IPickImageResult;
    } catch (err) {
        const kind = classifyImagePickerError(err);
        if (kind === 'cancelled') {
            return { didCancel: true };
        }
        if (kind === 'permission') {
            onDeniedByOS();
            return { errorCode: 'permission' };
        }
        logPickerEvent('camera_permissions_error', userId);
        return { errorCode: 'failed' };
    }
};

export default pickImage;
