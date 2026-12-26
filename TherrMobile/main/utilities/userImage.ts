import { getAnalytics, logEvent } from '@react-native-firebase/analytics';
import { FilePaths } from 'therr-js-utilities/constants';
import { getApiErrorDetail } from './apiErrorMessage';
import { showPermissionSettingsToast } from './permissionSettings';
import { showToast } from './toasts';
import uploadImage, { IImageToUpload } from './uploadImage';

export type UserImageFailureStage = 'pick' | 'crop' | 'upload' | 'save';

export type ImagePickerErrorKind = 'cancelled' | 'permission' | 'failed';

/**
 * react-native-image-crop-picker rejects with a `code` on both platforms (E_PICKER_CANCELLED,
 * E_NO_LIBRARY_PERMISSION, E_NO_IMAGE_DATA_FOUND, ...). The message is only a fallback for
 * rejections that do not carry one — and it can be missing entirely, so never call a string
 * method on it unguarded.
 */
export const classifyImagePickerError = (err: any): ImagePickerErrorKind => {
    const code = String(err?.code || '');
    const message = String(err?.message || '').toLowerCase();

    if (code === 'E_PICKER_CANCELLED' || message.includes('cancel')) {
        return 'cancelled';
    }
    if (code.includes('PERMISSION') || message.includes('permission')) {
        return 'permission';
    }

    return 'failed';
};

/**
 * `user_image_upload_error` used to fire on every picker rejection, including a plain back
 * press, so it read as a failure rate it never was. It now fires only for real failures, and
 * says where (`stage`) and why (`code`).
 */
export const reportUserImageFailure = ({
    stage,
    err,
    userId,
    translate,
}: {
    stage: UserImageFailureStage;
    err: any;
    userId?: string;
    translate: Function;
}) => {
    const isPicked = stage === 'upload' || stage === 'save';
    const kind = isPicked ? 'failed' : classifyImagePickerError(err);
    if (kind === 'cancelled') {
        return;
    }

    logEvent(getAnalytics(), 'user_image_upload_error', {
        stage,
        code: String(err?.code || err?.status || err?.statusCode || 'unknown').slice(0, 100),
        userId,
    }).catch(() => {});

    if (kind === 'permission') {
        showPermissionSettingsToast(translate, 'cameraOrFile');
        return;
    }

    showToast.error({
        text1: translate('alertTitles.profilePhotoNotSaved'),
        // The server refuses some photos for what they show. Trying those again doesn't help, so give its reason.
        text2: (stage === 'save' && getApiErrorDetail(err)) || translate(isPicked
            ? 'alertMessages.profilePhotoUploadFailed'
            : 'alertMessages.profilePhotoPickFailed'),
    });
};

/** Uploads the profile picture. Rejects when it was not stored; see uploadImage. */
export const uploadProfilePicture = (image: IImageToUpload) => uploadImage(true, FilePaths.PROFILE_PICTURE, image);
