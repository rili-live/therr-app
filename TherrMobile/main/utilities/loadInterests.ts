import { UsersService } from 'therr-react/services';

/**
 * Loads the interests to choose from, by category. Rejects when there is nothing to show.
 *
 * The axios interceptor answers a GET that got no connection with `{ data: {}, isOfflineFallback: true }` instead of
 * rejecting, so a plain `catch` never runs. A form without interests can't be submitted, so an empty list counts as a
 * failure too.
 */
export const loadInterests = (): Promise<{ [categoryKey: string]: any[] }> => UsersService.getInterests()
    .then((response: any) => {
        if (response?.isOfflineFallback || !Object.keys(response?.data || {}).length) {
            throw new Error('interests-not-loaded');
        }

        return response.data;
    });

/** The person's own choices. Rejects without a connection, so that nobody's choices are shown, or saved, as empty. */
export const loadUserInterests = (): Promise<any[]> => UsersService.getUserInterests()
    .then((response: any) => {
        if (response?.isOfflineFallback) {
            throw new Error('user-interests-not-loaded');
        }

        return response?.data || [];
    });
