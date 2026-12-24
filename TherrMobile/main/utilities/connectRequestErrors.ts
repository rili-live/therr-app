import { getApiErrorMessage } from './apiErrorMessage';

/**
 * Why a friend request was refused, in words worth showing. The gateway's own rate-limit message is
 * English only, so a 429 gets local copy. Other refusals ("already exists") arrive translated.
 */
export const getConnectRequestError = (error: any, translate: Function): string => {
    if (Number(error?.statusCode) === 429) {
        return translate('alertMessages.tooManyConnectRequests');
    }

    return getApiErrorMessage(error) || translate('alertMessages.backendErrorMessage');
};

export const getConnectRequestErrorToast = (error: any, translate: Function) => ({
    text1: translate('alertTitles.connectRequestFailed'),
    text2: getConnectRequestError(error, translate),
});
