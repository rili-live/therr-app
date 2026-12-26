import { Keyboard } from 'react-native';
import { UsersService } from 'therr-react/services';
import { showToast } from './toasts';

let isNavigating = false;

const showError = (text1: string, text2: string) => {
    // An open keyboard covers the toast on Android
    Keyboard.dismiss();
    showToast.error({ text1, text2 });
};

/** Opens the profile of a tagged person, or says why it can't. */
const handleMentionPress = (
    username: string,
    goToViewUser: (userId: string) => void,
    translate: Function,
) => {
    if (isNavigating) {
        return;
    }

    isNavigating = true;

    UsersService.getByUserName(username.toLowerCase())
        .then((response: any) => {
            // Without a connection the interceptor answers a GET with an empty body instead of rejecting
            if (!response?.data?.id) {
                throw new Error('user-not-loaded');
            }

            goToViewUser(response.data.id);
        })
        .catch((error: any) => {
            if (error?.statusCode === 404) {
                showError(
                    translate('alertTitles.mentionedUserNotFound'),
                    translate('alertMessages.mentionedUserNotFound', { userName: username }),
                );
                return;
            }

            showError(translate('alertTitles.backendErrorMessage'), translate('alertMessages.pleaseTryAgain'));
        })
        .finally(() => {
            setTimeout(() => {
                isNavigating = false;
            }, 500);
        });
};

export default handleMentionPress;
