import { Linking } from 'react-native';
import { showToast } from './toasts';

export type SettingsPermission = 'cameraOrFile' | 'contacts' | 'location';

const MESSAGE_KEYS: Record<SettingsPermission, string> = {
    cameraOrFile: 'alertMessages.cameraOrFilePermissionsDenied',
    contacts: 'alertMessages.contactsPermissionDenied',
    location: 'alertMessages.locationPermissionDenied',
};

/**
 * Tells someone a permission is off and takes them to Settings when they tap.
 *
 * iOS shows each system prompt once, and Android stops after the second refusal. From then on
 * only Settings can turn the permission back on, so a message that leads nowhere leaves the
 * feature broken for good (#3409).
 */
export const showPermissionSettingsToast = (translate: Function, permission: SettingsPermission) => {
    showToast.error({
        text1: translate('alertTitles.permissionsDenied'),
        text2: translate(MESSAGE_KEYS[permission]),
        duration: 4000,
        onPress: () => { Linking.openSettings().catch(() => {}); },
    });
};
