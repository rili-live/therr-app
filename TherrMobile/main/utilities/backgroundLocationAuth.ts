/**
 * Keeps the native location tracker signed in.
 *
 * The tracker uploads each location itself, outside axios, with the headers it was configured with.
 * The login token in those headers expires after 1 to 7 days, and the axios interceptors never see
 * the 401 that follows. So the tracker has to be told about every new token, and a refused upload
 * has to start the refresh that a refused axios request would.
 *
 * Takes the tracker's calls as arguments: react-native-background-geolocation is not installed on
 * every niche branch, so this file must not import it.
 */

/** A refresh that can't succeed must not be repeated for every location, about once a minute. */
export const MIN_REFRESH_INTERVAL_MS = 1000 * 60 * 5;

interface IBackgroundLocationAuthOptions {
    /** Gives the tracker the user's current token, and sends what it could not upload before. */
    applyToken: () => Promise<any>;
    refreshSession: () => Promise<any>;
}

export const createBackgroundLocationAuth = ({ applyToken, refreshSession }: IBackgroundLocationAuthOptions) => {
    let isTrackerReady = false;
    let trackerToken: string | undefined;
    let lastRefreshOrTokenAt = 0;

    const onTokenChange = (token?: string) => {
        // Before the tracker is ready there is nothing to update: onTrackerReady catches up
        if (!isTrackerReady || !token || token === trackerToken) {
            return;
        }

        trackerToken = token;
        // An upload already on its way with the old token may still be refused
        lastRefreshOrTokenAt = Date.now();
        applyToken().catch((err) => console.log('BACKGROUND_LOCATION_TOKEN_ERROR', err));
    };

    return {
        onTokenChange,

        /** The token may have been replaced between building the tracker's config and it being ready. */
        onTrackerReady: (configuredToken: string, currentToken?: string) => {
            isTrackerReady = true;
            trackerToken = configuredToken;
            onTokenChange(currentToken);
        },

        onTrackerStopped: () => {
            isTrackerReady = false;
            trackerToken = undefined;
            lastRefreshOrTokenAt = 0;
        },

        /** The new token reaches the tracker through onTokenChange, once it is in Redux. */
        onUploadStatus: (status: number) => {
            if (status !== 401 || Date.now() - lastRefreshOrTokenAt < MIN_REFRESH_INTERVAL_MS) {
                return;
            }

            lastRefreshOrTokenAt = Date.now();
            refreshSession().catch((err) => console.log('BACKGROUND_LOCATION_REFRESH_ERROR', err));
        },
    };
};
