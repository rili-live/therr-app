import { getApiErrorMessage } from './apiErrorMessage';

/**
 * Why joining a group was refused. The gateway's own rate-limit message is English only, so a 429
 * gets local copy. Other refusals ("You can't rejoin this group") arrive translated.
 */
export const getJoinGroupErrorToast = (error: any, translate: Function) => ({
    text1: translate('alertTitles.joinGroupFailed'),
    text2: Number(error?.statusCode) === 429
        ? translate('alertMessages.tooManyGroupJoins')
        : (getApiErrorMessage(error) || translate('alertMessages.backendErrorMessage')),
});
