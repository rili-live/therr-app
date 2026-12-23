import { UsersService } from 'therr-react/services';
import UsersActions from '../redux/actions/UsersActions';
import SecureStorage from './SecureStorage';

/**
 * Trades the refresh token for new tokens now, instead of when the current one expires. The access
 * token carries the user's access levels as they were when it was issued, so call this after
 * something changes them.
 */
const refreshSession = () => async (dispatch: any, getState: any) => {
    const refreshToken = await SecureStorage.getItem('therrRefreshToken');
    if (!refreshToken) {
        throw new Error('No refresh token available');
    }

    const response = await UsersService.refreshToken(refreshToken, getState().user?.settings?.rememberMe);

    await UsersActions.adoptSessionTokens(response?.data, dispatch);
};

export default refreshSession;
