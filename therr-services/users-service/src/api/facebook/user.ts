import axios from 'axios';
import { passthroughAndLogErrors } from './utils';

const getMe = (accessToken) => axios({
    method: 'get',
    url: `https://graph.facebook.com/v18.0/me?fields=id,first_name,last_name,email&access_token=${accessToken}`,
}).catch((err) => ({
    data: {
        errors: err.response?.data?.error,
    },
})).then(passthroughAndLogErrors);

/**
 * Returns account ids and page access tokens for future requests
 */
const getMyAccounts = (accessToken) => axios({
    method: 'get',
    url: `https://graph.facebook.com/v18.0/me/accounts?access_token=${accessToken}`,
}).catch((err) => ({
    data: {
        errors: err.response?.data?.error,
    },
})).then(passthroughAndLogErrors);

/**
 * The user's Facebook pages, each with its linked Instagram business account (if any).
 * Social sync reads this shape: `{ data: [{ id, name, instagram_business_account: { id, username, ... } }] }` (#3544).
 * Not to be confused with getMe, which returns the user's own profile and is used by SSO sign-up.
 */
const getMyInstagramBusinessAccounts = (accessToken) => axios({
    method: 'get',
    // eslint-disable-next-line max-len
    url: `https://graph.facebook.com/v18.0/me/accounts?fields=id,name,instagram_business_account{username,media,followers_count,media_count}&access_token=${accessToken}`,
}).catch((err) => ({
    data: {
        errors: err.response?.data?.error,
    },
})).then(passthroughAndLogErrors);

export {
    getMe,
    getMyAccounts,
    getMyInstagramBusinessAccounts,
};
