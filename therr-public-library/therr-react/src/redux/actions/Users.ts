/* eslint-disable class-methods-use-this */
import { SocketClientActionTypes } from 'therr-js-utilities/constants';
import { IUser, IUserSettings, UserActionTypes } from '../../types/redux/user';
import UsersService, { IChangePasswordArgs, ISearchUsersArgs, ISocialSyncs } from '../../services/UsersService';
import ApiService, {
    IPhoneAuthAccount,
    IPhoneAuthSelectArgs,
    IPhoneAuthVerifyArgs,
} from '../../services/ApiService';
import { ContentActionTypes } from '../../types/redux/content';

export interface ISearchThoughtsArgs {}
interface ILoginSSOTokens {
    google?: string;
}

/**
 * Outcome of submitting a texted sign-in code. When `requiresAccountSelection` is true no
 * session has been established yet — the number matched several accounts and the caller must
 * present `accounts` and follow up with `selectPhoneLoginAccount`.
 */
export interface IPhoneLoginResult {
    requiresAccountSelection: boolean;
    accounts: IPhoneAuthAccount[];
    phoneVerificationToken?: string;
}

/**
 * The socket handshake query to log in with: the new token, plus the client-identity keys the
 * app set on the socket before login (`brandVariation`, `platform`).
 *
 * The websocket service reads `x-brand-variation` from this query on every action and falls
 * back to Therr when it is missing. Replacing the query with `{ token }` alone therefore made
 * every socket action of a niche app's freshly signed-in session run as Therr, until the next
 * cold start rebuilt the query: a Friends with Habits user's DMs were written as Therr DMs
 * (invisible to the habits read, which filters by brand) and the recipient's push went to the
 * Therr app. Previous user identity (userId, userName) is deliberately not carried over.
 */
export const buildLoginSocketQuery = (previousQuery: any, idToken: string) => {
    const { brandVariation, platform } = previousQuery || {};

    return {
        token: idToken,
        ...(brandVariation ? { brandVariation } : {}),
        ...(platform ? { platform } : {}),
    };
};

interface IUpdateTourArgs {
    isTouring?: boolean;
    isNavigationTouring?: boolean;
}
class UsersActions {
    constructor(socketIO, NativeStorage?, GoogleSignin?) {
        this.socketIO = socketIO;
        this.GoogleSignin = GoogleSignin;
        this.NativeStorage = NativeStorage;
    }

    private socketIO;

    /** Stops a sign-in whose connection is still pending, so it can't finish after a logout or for someone else. */
    private cancelPendingSignIn?: () => void;

    private GoogleSignin;

    private NativeStorage;

    extractUserData = (userResponseData): { userData: IUser, userSettingsData: IUserSettings } => {
        const {
            accessLevels,
            blockedUsers,
            brandVariations,
            createdAt,
            id,
            idToken,
            email,
            firstName,
            lastName,
            phoneNumber,
            userName,
            lastKnownLatitude,
            lastKnownLongitude,
            media,
            rememberMe,
            settingsBio,
            settingsThemeName,
            settingsTherrCoinTotal,
            settingsAreaCoinTotal,
            settingsBirthdate,
            settingsGender,
            settingsLocale,
            settingsWebsite,
            settingsIsProfilePublic,
            settingsContentAlgorithm,
            settingsPushTopics,
            settingsEmailMarketing,
            settingsEmailBusMarketing,
            settingsEmailBackground,
            settingsEmailInvites,
            settingsEmailLikes,
            settingsEmailMentions,
            settingsEmailMessages,
            settingsEmailReminders,
            settingsPushMarketing,
            settingsPushBackground,
            settingsPushInvites,
            settingsPushLikes,
            settingsPushMentions,
            settingsPushMessages,
            settingsPushReminders,
            settingsPushHabitReminders,
            settingsPushStreakAlerts,
            settingsPushLeaderboardAlerts,
            settingsPreferredReminderTime,
            settingsPreferredEveningReminderTime,
            integrations,
            hasAgreedToTerms,
            isBusinessAccount,
            loginCount,
            userOrganizations,
            navigationTourCount,
        } = userResponseData;
        const mutableUserData: any = {
            accessLevels,
            // Account age — read by the habits companion (TherrMobile utilities/companionGrowth.ts) for its
            // "days together" gate. Dropping it here left every account at 0 days and the companion stuck.
            createdAt,
            id,
            email,
            firstName,
            lastName,
            loginCount,
            phoneNumber,
            userName,
            media,
            isBusinessAccount,
            lastKnownLatitude,
            lastKnownLongitude,
            userOrganizations,
        };
        if (hasAgreedToTerms !== undefined) {
            // Read by the mobile map (iOS) to decide whether to show the EULA. Dropping it showed the EULA again
            // after every sign-in. Not every response carries it, so never overwrite a stored value with undefined.
            mutableUserData.hasAgreedToTerms = hasAgreedToTerms;
        }
        if (Array.isArray(blockedUsers)) {
            // What the feeds and the direct messages hide. Dropping it kept a list that a block or unblock in
            // the other app had made stale. Not every response carries it.
            mutableUserData.blockedUsers = blockedUsers;
        }
        if (Array.isArray(brandVariations)) {
            // Which apps of the family this account uses, and since when. The habits companion's "days together"
            // counts from this app's firstSeenAt; without it, a Therr account from years back shows years together.
            // Not every response carries it, so never overwrite a stored value with undefined.
            mutableUserData.brandVariations = brandVariations;
        }
        if (idToken) {
            // Note: CAREFUL! - if this is undefined it could overwrite stored value an trigger user logout in interceptors.ts
            mutableUserData.idToken = idToken;
        }
        const userData: IUser = mutableUserData;
        // TODO: Get user settings data from db response
        const userSettingsData: IUserSettings = {
            id, // Included because userSettings persists even after logout. This helps prevent cross-user contamination
            userName, // Included because userSettings persists even after logout. This helps prevent cross-user contamination
            locale: settingsLocale || 'en-us',
            integrations,
            mobileThemeName: settingsThemeName || 'light',
            rememberMe,
            settingsBio,
            settingsTherrCoinTotal,
            settingsAreaCoinTotal,
            settingsBirthdate,
            settingsGender,
            settingsLocale,
            settingsWebsite,
            settingsIsProfilePublic,
            settingsContentAlgorithm,
            settingsPushTopics,
            settingsEmailMarketing,
            settingsEmailBusMarketing,
            settingsEmailBackground,
            settingsEmailInvites,
            settingsEmailLikes,
            settingsEmailMentions,
            settingsEmailMessages,
            settingsEmailReminders,
            settingsPushMarketing,
            settingsPushBackground,
            settingsPushInvites,
            settingsPushLikes,
            settingsPushMentions,
            settingsPushMessages,
            settingsPushReminders,
            settingsPushHabitReminders,
            settingsPushStreakAlerts,
            settingsPushLeaderboardAlerts,
            settingsPreferredReminderTime,
            settingsPreferredEveningReminderTime,
            navigationTourCount,
        };

        return {
            userData,
            userSettingsData,
        };
    };

    /**
     * Web only: localStorage is shared between tabs, so while this tab shows one person, another may have
     * signed in from a second tab (#3706). Their login must be neither read as this person's nor overwritten.
     */
    private isSomeoneElseRemembered = (userId?: string) => {
        if (this.NativeStorage) {
            return false;
        }
        const rememberedUserId = JSON.parse(localStorage.getItem('therrUser') || '{}')?.id;
        return !!userId && !!rememberedUserId && rememberedUserId !== userId;
    };

    /**
     * Web only: whether localStorage holds this person's login, so that it outlives the browser. Judged by the
     * login itself: a logout removes it but keeps `therrUserSettings`, and with it an old `rememberMe` (#3708).
     */
    private isLoginRemembered = (userId?: string) => !this.NativeStorage
        && !!localStorage.getItem('therrUser')
        && !this.isSomeoneElseRemembered(userId);

    /**
     * Web only: whether this tab's login should stay remembered. Settings with an id were stored by the tab's own
     * sign-in or a save since, and answer for themselves. Otherwise the tab uses the remembered login, if any.
     */
    private readRememberMe = (userId: string, tabSettings: any, localSettings: any): boolean => !!(tabSettings?.id
        ? tabSettings.rememberMe
        : this.isLoginRemembered(userId) && localSettings?.rememberMe);

    /**
     * Web only: what a storage holds, unless the previous person left it there (#3706). A logout keeps
     * `therrUserSettings` in both storages.
     */
    private ownTabDetails = (tabDetails: any, userId?: string) => {
        const isSomeoneElses = !this.NativeStorage && userId && tabDetails?.id && tabDetails.id !== userId;
        return isSomeoneElses ? {} : tabDetails;
    };

    /**
     * Stores the refresh token a password change answers with, where `establishSession` keeps it.
     * The local (remember me) copy is only replaced when there is one, so a session that was not
     * remembered does not become remembered. Nor when it is another person's (`isSomeoneElseRemembered`).
     */
    private storeRefreshToken = (refreshToken: string, userId?: string) => {
        (this.NativeStorage || sessionStorage).setItem('therrRefreshToken', refreshToken);
        if (!this.NativeStorage && localStorage.getItem('therrRefreshToken') && !this.isSomeoneElseRemembered(userId)) {
            localStorage.setItem('therrRefreshToken', refreshToken);
        }
    };

    /**
     * Puts a new idToken in Redux (which the axios interceptors read it from) and re-opens the
     * websocket with it.
     *
     * The websocket authenticates every action against the token in its handshake, which is fixed
     * for the life of a connection. A password change revokes the old token, so the server refuses
     * and disconnects a socket still holding it (#3379). Re-opening it here, and re-registering the
     * session on the new connection, keeps live messages working on the device that made the change.
     */
    private applyIdToken = (idToken: string, dispatch: any, userDetails: any = {}) => {
        if (this.socketIO?.io?.opts) {
            this.socketIO.io.opts.query = buildLoginSocketQuery(this.socketIO.io.opts.query, idToken);
        }
        dispatch({
            type: SocketClientActionTypes.UPDATE_USER,
            data: {
                details: { idToken },
            },
        });

        if (typeof this.socketIO?.connect === 'function') {
            const previousSocketId = this.socketIO.id;
            // Unconditional: a no-op on a closed socket (the server may already have dropped it),
            // and it cancels any pending auto-reconnect that would present the revoked token.
            this.socketIO.disconnect();
            this.socketIO.once('connect', () => {
                dispatch({
                    type: SocketClientActionTypes.UPDATE_SESSION,
                    data: {
                        details: { ...userDetails, idToken },
                        socketDetails: { session: { id: previousSocketId } },
                        isAuthenticated: true,
                    },
                });
            });
            this.socketIO.connect();
        }
    };

    /**
     * Adopts the new tokens a password change answers with.
     *
     * A password change signs the account out of every session, this one included: the tokens this
     * device holds are refused from then on. The response carries new ones for this device; without
     * them it is signed out at its next request.
     *
     * `shownUser` is the user in Redux. On the web, a tab with only the remembered login has no user in
     * sessionStorage, and without an id the session would no longer say whose it is (#3706).
     */
    adoptSessionTokens = async (
        tokens: { idToken?: string; refreshToken?: string } | undefined,
        dispatch: any,
        shownUser?: any,
    ) => {
        if (!tokens?.idToken || !tokens?.refreshToken) {
            return;
        }

        const storage = this.NativeStorage || sessionStorage;
        let sessionUserDetails = this.ownTabDetails(JSON.parse(await storage.getItem('therrUser') || '{}'), shownUser?.id);
        if (!this.NativeStorage && !sessionUserDetails.id) {
            const rememberedUserDetails = this.isSomeoneElseRemembered(shownUser?.id)
                ? {}
                : JSON.parse(localStorage.getItem('therrUser') || '{}');
            sessionUserDetails = { ...shownUser, ...rememberedUserDetails, ...sessionUserDetails };
        }
        await storage.setItem('therrUser', JSON.stringify({ ...sessionUserDetails, idToken: tokens.idToken }));
        if (!this.NativeStorage && localStorage.getItem('therrUser') && !this.isSomeoneElseRemembered(sessionUserDetails.id)) {
            const localUserDetails = JSON.parse(localStorage.getItem('therrUser') || '{}');
            localStorage.setItem('therrUser', JSON.stringify({ ...localUserDetails, idToken: tokens.idToken }));
        }
        this.storeRefreshToken(tokens.refreshToken, sessionUserDetails.id);
        this.applyIdToken(tokens.idToken, dispatch, sessionUserDetails);
    };

    changePassword = (data: IChangePasswordArgs) => (dispatch: any, getState?: any) => UsersService.changePassword(data)
        .then((response) => this.adoptSessionTokens(response?.data, dispatch, getState?.()?.user?.details));

    block = (userIdToBlock: string, alreadyBlockedUsers: number[]) => (dispatch: any) => UsersService
        .block(userIdToBlock, alreadyBlockedUsers).then((response) => this.applyBlockedUsers(response, dispatch));

    unblock = (userIdToUnblock: string) => (dispatch: any) => UsersService
        .unblock(userIdToUnblock).then((response) => this.applyBlockedUsers(response, dispatch));

    /** Loads the people this user has blocked, and brings the stored block list up to date with the server's. */
    getBlockedUsers = () => (dispatch: any) => UsersService.getBlockedUsers().then(async (response: any) => {
        // Without a connection the mobile app answers a GET with an empty body.
        if (Array.isArray(response?.data?.blockedUsers)) {
            await this.applyBlockedUsers(response, dispatch);
        }
        return response;
    });

    /** The block list as the server answered it, kept in the session and in the store. */
    applyBlockedUsers = async (response: any, dispatch: any) => {
        const { blockedUsers } = response.data;
        // TODO: Dispatch event to filter blocked users from content display
        const userDetails = JSON.parse(await (this.NativeStorage || sessionStorage).getItem('therrUser') || '{}');
        (this.NativeStorage || sessionStorage).setItem('therrUser', JSON.stringify({ ...userDetails, blockedUsers }));

        dispatch({
            type: SocketClientActionTypes.UPDATE_USER,
            data: {
                details: {
                    blockedUsers,
                },
            },
        });
        return { blockedUsers };
    };

    createUpdateSocialSyncs = (socialSyncs: ISocialSyncs) => (dispatch: any) => UsersService
        .createUpdateSocialSyncs(socialSyncs).then((response) => {
            dispatch({
                type: UserActionTypes.UPDATE_USER_IN_VIEW,
                data: {
                    socialSyncs: response?.data?.syncs,
                },
            });

            return response;
        });

    get = (userId: string) => (dispatch: any) => UsersService.get(userId).then((response: any) => {
        if (response?.isOfflineFallback) return undefined;
        dispatch({
            type: UserActionTypes.GET_USER,
            data: response?.data,
        });

        return response?.data;
    });

    getByUserName = (userName: string) => (dispatch: any) => UsersService.getByUserName(userName).then((response: any) => {
        if (response?.isOfflineFallback) return undefined;
        dispatch({
            type: UserActionTypes.GET_USER,
            data: response?.data,
        });

        return response?.data;
    });

    search = (args: ISearchUsersArgs) => (dispatch: any) => UsersService.search(args).then((response: any) => {
        if (response?.isOfflineFallback) return undefined;
        if (args.query) {
            dispatch({
                type: UserActionTypes.GET_USERS_REFETCH,
                data: response?.data,
            });
        } else {
            dispatch({
                type: UserActionTypes.GET_USERS,
                data: response?.data,
            });
        }

        return response?.data;
    });

    searchPairings = (args: ISearchUsersArgs) => (dispatch: any) => UsersService.searchPairings(args).then((response: any) => {
        if (response?.isOfflineFallback) return undefined;
        dispatch({
            type: UserActionTypes.GET_USERS_PAIRINGS,
            data: response?.data,
        });

        return response?.data;
    });

    searchUpdateUser = (userId: string, updates: { isConnected: boolean }) => (dispatch: any) => {
        dispatch({
            type: UserActionTypes.GET_USERS_UPDATE,
            data: {
                id: userId,
                updates,
            },
        });
    };

    updateUserInView = (data: any) => (dispatch: any) => {
        dispatch({
            type: UserActionTypes.UPDATE_USER_IN_VIEW,
            data,
        });
    };

    /**
     * Turns a successful auth response into a live session: persists tokens to storage,
     * opens the websocket, and dispatches the LOGIN actions.
     *
     * Shared by every way in — password, SSO, and the passwordless phone flows below — so a
     * user who signs in with a texted code ends up in exactly the same state as one who typed
     * a password. Callers must not duplicate any of this.
     */
    private establishSession = async (
        authResponseData: any,
        options: { rememberMe?: boolean },
        idTokens: ILoginSSOTokens | undefined,
        dispatch: any,
    ) => {
        const storedUserDetails = JSON.parse(
            await (this.NativeStorage || sessionStorage).getItem('therrUser')
            || await (this.NativeStorage || localStorage).getItem('therrUser')
            || null,
        );
        const storedUserSettings = JSON.parse(
            await (this.NativeStorage || sessionStorage).getItem('therrUserSettings')
            || await (this.NativeStorage || localStorage).getItem('therrUserSettings')
            || null,
        );
        const {
            id,
            idToken,
            refreshToken,
        } = authResponseData;
        const responseData = {
            ...authResponseData,
        };

        // Same user logging in again; maintain client stored settings that are not stored in the database
        if (storedUserDetails?.id === id) {
            responseData.navigationTourCount = storedUserSettings?.navigationTourCount || 0;
        }

        const { userData, userSettingsData } = this.extractUserData(responseData);
        this.socketIO.io.opts.query = buildLoginSocketQuery(this.socketIO.io.opts.query, idToken);
        const afterIOConnectAttempt = () => {
            // These two dispatches were moved here to fix a bug when one dispatch happened before the callback
            // For some reason it caused the websocket server to NOT receive the message in the callback.
            // We should also call these regardless when failing to connect to the socket server
            dispatch({
                type: SocketClientActionTypes.LOGIN,
                data: userData,
            });
            dispatch({
                type: UserActionTypes.LOGIN,
                data: userData,
            });
            dispatch({
                type: SocketClientActionTypes.RESET_USER_SETTINGS,
                data: {
                    settings: userSettingsData,
                },
            });
        };
        // Both listeners complete this sign-in and nothing more, so each runs once. On a later connection
        // they would put `userData` back in the store, and with it the token from this sign-in, which may
        // have been replaced since. A dropped connection is `subscribeToSocketReconnect`'s to restore.
        let hasCompletedSignIn = false;
        const completeSignIn = () => {
            this.socketIO.off('connect_error', onIOConnectErrorListener); // eslint-disable-line @typescript-eslint/no-use-before-define
            if (!hasCompletedSignIn) {
                hasCompletedSignIn = true;
                afterIOConnectAttempt();
            }
        };
        // Connect and get socketIO.id
        const onIOConnectListener = async () => {
            this.socketIO.off('connect', onIOConnectListener);
            const sessionData = { id: this.socketIO.id, idTokens: idTokens || {} };
            // NOTE: Native Storage methods return a promise, but in this case we don't need to await
            await (this.NativeStorage || sessionStorage)
                .setItem('therrSession', JSON.stringify(sessionData));
            if (options.rememberMe && !this.NativeStorage) {
                localStorage.setItem('therrSession', JSON.stringify(sessionData));
            }

            completeSignIn();
        };
        // TODO: Send event to Google Analytics and/or Datadog
        const onIOConnectErrorListener = (error: any) => {
            // We still need to let the user login when websocket service is down or not available
            console.warn(error);
            completeSignIn();
        };
        this.cancelPendingSignIn?.();
        this.cancelPendingSignIn = () => {
            hasCompletedSignIn = true;
            this.socketIO.off('connect', onIOConnectListener);
            this.socketIO.off('connect_error', onIOConnectErrorListener);
        };
        this.socketIO.on('connect', onIOConnectListener);
        this.socketIO.on('connect_error', onIOConnectErrorListener);
        // Whatever is still waiting was sent while nobody was signed in: a group screen closing after
        // a logout says "left the room", for instance. It must not go out as this person (#3691).
        if (this.socketIO.sendBuffer) {
            this.socketIO.sendBuffer = [];
        }
        this.socketIO.connect();
        (this.NativeStorage || sessionStorage).setItem('therrUser', JSON.stringify(userData));
        (this.NativeStorage || sessionStorage).setItem('therrUserSettings', JSON.stringify(userSettingsData));
        if (refreshToken) {
            (this.NativeStorage || sessionStorage).setItem('therrRefreshToken', refreshToken);
        }
        if (options.rememberMe && !this.NativeStorage) {
            localStorage.setItem('therrUser', JSON.stringify(userData));
            localStorage.setItem('therrUserSettings', JSON.stringify(userSettingsData));
            if (refreshToken) {
                localStorage.setItem('therrRefreshToken', refreshToken);
            }
        }

        return userData;
    };

    login = (data: any, idTokens?: ILoginSSOTokens) => async (dispatch: any) => {
        await UsersService.authenticate(data)
            .then((response) => this.establishSession(response.data, data, idTokens, dispatch));
    };

    /**
     * Passwordless sign-in, step 2: submit the code that was texted by `ApiService.startPhoneLogin`.
     *
     * Resolves with `{ requiresAccountSelection: true, accounts, phoneVerificationToken }` when
     * the number is attached to more than one account — no session is established in that case;
     * present the accounts and call `selectPhoneLoginAccount` with the user's choice. Otherwise
     * the user is signed in and `requiresAccountSelection` is false.
     */
    loginWithPhone = (data: IPhoneAuthVerifyArgs) => async (dispatch: any): Promise<IPhoneLoginResult> => {
        const response: any = await ApiService.verifyPhoneLogin(data);

        if (response?.data?.requiresAccountSelection) {
            return {
                requiresAccountSelection: true,
                accounts: response.data.accounts || [],
                phoneVerificationToken: response.data.phoneVerificationToken,
            };
        }

        await this.establishSession(response.data, data, undefined, dispatch);

        return { requiresAccountSelection: false, accounts: [] };
    };

    /**
     * Passwordless sign-in, step 2b: complete sign-in for the account the user picked out of
     * `loginWithPhone`'s `accounts` list.
     */
    selectPhoneLoginAccount = (data: IPhoneAuthSelectArgs) => async (dispatch: any) => {
        const response: any = await ApiService.selectPhoneLoginAccount(data);

        await this.establishSession(response.data, data, undefined, dispatch);
    };

    getMe = () => async (dispatch: any) => {
        await UsersService.getMe().then(async (response: any) => {
            if (response?.isOfflineFallback) return;
            const localUserDetails = this.isSomeoneElseRemembered(response?.data?.id)
                ? null
                : JSON.parse(await (this.NativeStorage || localStorage).getItem('therrUser') || null);
            const sessionUserDetails = this.ownTabDetails(
                JSON.parse(await (this.NativeStorage || sessionStorage).getItem('therrUser') || null),
                response?.data?.id,
            );
            const localUserSettings = JSON.parse(await (this.NativeStorage || localStorage).getItem('therrUserSettings') || null);
            const responseData = {
                ...response.data,
            };

            // Same user as stored settings; maintain client stored settings that are not stored in the database
            if (localUserSettings?.id === response?.data?.id) {
                responseData.navigationTourCount = localUserSettings?.navigationTourCount || 0;
            }
            if (!this.NativeStorage) {
                // The server doesn't know it, and a later profile save reads it back
                const tabSettings = this.ownTabDetails(JSON.parse(sessionStorage.getItem('therrUserSettings') || '{}'), responseData.id);
                responseData.rememberMe = this.readRememberMe(responseData.id, tabSettings, localUserSettings);
            }
            const { userData, userSettingsData } = this.extractUserData(responseData);
            const combinedUserDetails = {
                ...localUserDetails,
                ...sessionUserDetails,
                ...userData,
            };
            dispatch({
                type: SocketClientActionTypes.UPDATE_USER,
                data: {
                    details: combinedUserDetails,
                    settings: userSettingsData,
                },
            });
            (this.NativeStorage || sessionStorage).setItem('therrUser', JSON.stringify(combinedUserDetails));
            (this.NativeStorage || sessionStorage).setItem('therrUserSettings', JSON.stringify(userSettingsData));
            // Not in localStorage: this answer lacks what only a sign-in returns (integrations, userOrganizations),
            // and would erase it from the remembered login
        });
    };

    // TODO: RMOBILE-26: Determine if any logout action is necessary for SSO
    /**
     * `options.scope = 'all'` ("log out of all devices") sends the request first and rejects when it
     * fails, leaving this device signed in, so a failed request can never look like it ended the
     * other sessions. An ordinary logout signs out locally whatever the request answers.
     */
    logout = (userDetails?: any, options?: { scope?: 'all' }) => async (dispatch: any) => {
        // NOTE: Native Storage methods return a promise, but in this case we don't need to await
        userDetails = userDetails // eslint-disable-line no-param-reassign
            || JSON.parse(
                await (this.NativeStorage || sessionStorage).getItem('therrUser')
                || await (this.NativeStorage || localStorage).getItem('therrUser')
                || null,
            );
        const isLogoutEverywhere = options?.scope === 'all';
        if (isLogoutEverywhere) {
            if (!userDetails?.id) {
                throw new Error('Cannot log out of all devices without a signed-in user');
            }
            // Before storage is cleared: the request needs this device's access token
            await UsersService.logout({ userName: userDetails.userName, scope: 'all' });
        }
        this.cancelPendingSignIn?.();
        const userSettings = JSON.parse(
            await (this.NativeStorage || sessionStorage).getItem('therrUserSettings')
            || await (this.NativeStorage || localStorage).getItem('therrUserSettings')
            || null,
        );
        if (!this.NativeStorage) {
            if (!this.isSomeoneElseRemembered(userDetails?.id)) {
                localStorage.removeItem('therrSession');
                localStorage.removeItem('therrUser');
                localStorage.removeItem('therrRefreshToken');
            }
            sessionStorage.removeItem('therrSession');
            sessionStorage.removeItem('therrUser');
            sessionStorage.removeItem('therrRefreshToken');
        } else {
            await this.NativeStorage.multiRemove(['therrSession', 'therrUser', 'therrUserSettings', 'therrRefreshToken']);
            await (this.NativeStorage || sessionStorage).setItem('therrUser', JSON.stringify({
                id: userSettings?.id,
            }));
            await (this.NativeStorage || sessionStorage).setItem('therrUserSettings', JSON.stringify({
                navigationTourCount: userSettings?.navigationTourCount || 0,
            }));
        }

        if (!isLogoutEverywhere) {
            try {
                await ((userDetails ? UsersService.logout(userDetails) : Promise.resolve()) as Promise<any>);
            } catch (err) {
                console.log(err);
            }
        }

        dispatch({
            type: SocketClientActionTypes.LOGOUT,
            data: {
                id: userDetails?.id,
                idToken: userDetails?.idToken,
                userName: userDetails?.userName,
            },
        });
        this.socketIO.removeAllListeners('connect');
        this.socketIO.disconnect();
        // socket.io-client keeps what it could not send and sends it on the next connection. After a
        // logout that is the next sign-in's: this LOGOUT would end that session, and unsent messages
        // would go out from that person's account (#3687).
        if (this.socketIO.sendBuffer) {
            this.socketIO.sendBuffer = [];
        }
        this.GoogleSignin?.signOut();
        // NOTE: Socket will disconnect in reducer after event response from server (SESSION_CLOSED)
    };

    /**
     * Resolves with `isSignedIn: true` when the response carried a session, which only a phone-first
     * sign-up that sent `shouldStartSession` can get. The user is then already logged in; otherwise
     * the caller still has to send them to sign in.
     */
    register = (data: any) => (dispatch: any) => UsersService.create(data).then(async (response) => {
        const {
            accessLevels, email, id, idToken, userName,
        } = response && response.data;
        // TODO: Determine if it is necessary to dispatch anything after user registers
        // set current user?
        dispatch({
            type: SocketClientActionTypes.REGISTER,
            data: {
                accessLevels,
                email,
                id,
                userName,
            },
        });
        if (idToken) {
            await this.establishSession(response.data, data, undefined, dispatch);
        }
        return {
            email, id, userName, isSignedIn: !!idToken,
        };
    });

    update = (id: string, data: any) => (dispatch: any) => UsersService.update(id, data).then(async (response) => {
        // Present only when the request changed the password: new tokens for this device, which
        // the change signed out along with every other one. The refresh token is kept out of the
        // stored user object; it has its own (secure, on mobile) storage key.
        const { refreshToken: newRefreshToken, ...responseUser } = response?.data || {};
        const newIdToken = newRefreshToken ? responseUser.idToken : undefined;
        const {
            accessLevels,
            blockedUsers,
            email,
            firstName,
            hasAgreedToTerms,
            isBusinessAccount,
            isCreatorAccount,
            isSuperUser,
            phoneNumber,
            lastName,
            userName,
            media,
            settingsThemeName,
            settingsBio,
            settingsTherrCoinTotal,
            settingsAreaCoinTotal,
            settingsBirthdate,
            settingsGender,
            settingsLocale,
            settingsWebsite,
            settingsIsProfilePublic,
            settingsContentAlgorithm,
            settingsPushTopics,
            settingsEmailMarketing,
            settingsEmailBusMarketing,
            settingsEmailBackground,
            settingsEmailInvites,
            settingsEmailLikes,
            settingsEmailMentions,
            settingsEmailMessages,
            settingsEmailReminders,
            settingsIsAccountSoftDeleted,
            settingsPushMarketing,
            settingsPushBackground,
            settingsPushInvites,
            settingsPushLikes,
            settingsPushMentions,
            settingsPushMessages,
            settingsPushReminders,
            settingsPushHabitReminders,
            settingsPushStreakAlerts,
            settingsPushLeaderboardAlerts,
            settingsPreferredReminderTime,
            settingsPreferredEveningReminderTime,
            shouldHideMatureContent,
            organizations,
        } = response?.data || {};
        // TODO: Determine if it is necessary to dispatch anything after user registers
        // set current user?
        const sessionUserDetails = this.ownTabDetails(JSON.parse(await (this.NativeStorage || sessionStorage).getItem('therrUser') || '{}'), id);
        const isSomeoneElseRemembered = this.isSomeoneElseRemembered(id);
        const localUserDetails = isSomeoneElseRemembered
            ? {}
            : JSON.parse(await (this.NativeStorage || localStorage).getItem('therrUser') || '{}');
        const sessionUserSettings = this.ownTabDetails(
            JSON.parse(await (this.NativeStorage || sessionStorage).getItem('therrUserSettings') || '{}'),
            id,
        );
        const localUserSettings = isSomeoneElseRemembered
            ? {}
            : this.ownTabDetails(JSON.parse(await (this.NativeStorage || localStorage).getItem('therrUserSettings') || '{}'), id);
        const userData: IUser = {
            ...localUserDetails,
            ...sessionUserDetails,
            ...responseUser,
        };
        // TODO: Utilize extractUserData()
        const userSettingsData: IUser = {
            ...localUserSettings,
            ...sessionUserSettings,
            locale: settingsLocale || 'en-us',
            mobileThemeName: settingsThemeName || 'light',
            settingsBio,
            settingsTherrCoinTotal,
            settingsAreaCoinTotal,
            settingsBirthdate,
            settingsGender,
            settingsLocale,
            settingsWebsite,
            settingsIsProfilePublic,
            settingsIsAccountSoftDeleted,
            settingsContentAlgorithm,
            settingsPushTopics,
            settingsEmailMarketing,
            settingsEmailBusMarketing,
            settingsEmailBackground,
            settingsEmailInvites,
            settingsEmailLikes,
            settingsEmailMentions,
            settingsEmailMessages,
            settingsEmailReminders,
            settingsPushMarketing,
            settingsPushBackground,
            settingsPushInvites,
            settingsPushLikes,
            settingsPushMentions,
            settingsPushMessages,
            settingsPushReminders,
            settingsPushHabitReminders,
            settingsPushStreakAlerts,
            settingsPushLeaderboardAlerts,
            settingsPreferredReminderTime,
            settingsPreferredEveningReminderTime,
        };
        if (!this.NativeStorage) {
            // Saving a profile must not change whether the login is remembered (#3708)
            const isRemembered = this.isLoginRemembered(id);
            userSettingsData.id = id;
            userSettingsData.rememberMe = this.readRememberMe(id, sessionUserSettings, localUserSettings);

            if (isRemembered) {
                localStorage.setItem('therrUser', JSON.stringify(userData));
            }
            // Settings left by an earlier login of this person are kept up to date: the dashboard reads them first
            if (isRemembered || localUserSettings.id === id) {
                localStorage.setItem('therrUserSettings', JSON.stringify({
                    ...userSettingsData,
                    rememberMe: localUserSettings.rememberMe,
                }));
            }
        }
        (this.NativeStorage || sessionStorage).setItem('therrUser', JSON.stringify(userData));
        (this.NativeStorage || sessionStorage).setItem('therrUserSettings', JSON.stringify(userSettingsData));

        // Only sync settings back to Redux when the request actually touched a settings field.
        // Narrow writes (e.g. deviceMobileFirebaseToken from the FCM registration, hasAgreedToTerms,
        // lastKnown{Lat,Lng}) race with user-initiated settings saves: their RETURNING * can reflect
        // pre-commit state of the concurrent settings write and silently revert the Redux slice
        // (e.g. a theme change that flashes dark and snaps back to light).
        const requestKeys = Object.keys(data || {});
        const touchedSettings = requestKeys.some((key) => key.startsWith('settings'));
        const dispatchData: any = {
            details: {
                accessLevels,
                blockedUsers,
                email,
                id,
                hasAgreedToTerms,
                isBusinessAccount,
                isCreatorAccount,
                isSuperUser,
                shouldHideMatureContent,
                firstName,
                lastName,
                phoneNumber,
                userName,
                media,
            },
        };
        if (touchedSettings) {
            dispatchData.settings = {
                ...userSettingsData,
            };
        }
        dispatch({
            type: SocketClientActionTypes.UPDATE_USER,
            data: dispatchData,
        });
        // `userData` above already carries the new idToken into storage.
        if (newIdToken && newRefreshToken) {
            this.storeRefreshToken(newRefreshToken, id);
            this.applyIdToken(newIdToken, dispatch, userData);
        }
        return {
            email,
            id,
            userName,
            organizations,
        };
    });

    updateTour = (data: IUpdateTourArgs, userId?: string) => (dispatch: any) => (this.NativeStorage || sessionStorage)
        .getItem('therrUserSettings').then(async (settings) => {
            const userSettings = JSON.parse(settings || '{}');
            const sanitizedData: any = {
                isTouring: data?.isNavigationTouring === false && data?.isTouring === true,
                isNavigationTouring: data?.isNavigationTouring === true,
            };
            if (sanitizedData.isNavigationTouring === true) {
                sanitizedData.navigationTourCount = (userSettings?.navigationTourCount || 0) + 1;
            }
            const newData = {
                ...userSettings,
                ...sanitizedData,
            };
            const userSettingsData: IUserSettings = newData;

            (this.NativeStorage || sessionStorage).setItem('therrUserSettings', JSON.stringify(userSettingsData));

            dispatch({
                type: UserActionTypes.UPDATE_USER_TOUR,
                data: sanitizedData,
            });
        });

    updateFirstTimeUI = (hasCompletedFTUI = true) => (dispatch: any) => {
        dispatch({
            type: UserActionTypes.UPDATE_USER_FTUI,
            data: {
                hasCompletedFTUI,
            },
        });
    };

    claimMyAchievement = (id: string, coins: number | string) => (dispatch: any) => UsersService
        .claimMyAchievement(id).then(async (response) => {
            const userDetails = JSON.parse(await (this.NativeStorage || sessionStorage).getItem('therrUser') || '{}');
            const userSettings = JSON.parse(await (this.NativeStorage || sessionStorage).getItem('therrUserSettings') || '{}');
            const userData: IUser = {
                ...userDetails,
                settingsTherrCoinTotal: parseFloat(coins as string || '0') + parseFloat(userDetails.settingsTherrCoinTotal || '0'),
            };
            const userSettingsData: IUser = {
                ...userSettings,
                settingsTherrCoinTotal: parseFloat(coins as string) + parseFloat(userDetails.settingsTherrCoinTotal),
            };
            (this.NativeStorage || sessionStorage).setItem('therrUser', JSON.stringify(userData));
            (this.NativeStorage || sessionStorage).setItem('therrUserSettings', JSON.stringify(userSettingsData));

            dispatch({
                type: UserActionTypes.UPDATE_MY_ACHIEVEMENTS,
                data: response?.data,
            });
            dispatch({
                type: UserActionTypes.UPDATE_USER_POINTS,
                data: {
                    settingsTherrCoinTotal: coins,
                },
            });

            return response?.data;
        });

    getMyAchievements = () => (dispatch: any) => UsersService.getMyAchievements().then((response: any) => {
        if (response?.isOfflineFallback) return undefined;
        const mapped = {};
        response.data?.forEach((ach) => { mapped[ach.id] = ach; });
        dispatch({
            type: UserActionTypes.GET_MY_ACHIEVEMENTS,
            data: mapped,
        });

        return response?.data;
    });

    // User Groups
    createUserGroup = (data: any) => (dispatch: any) => UsersService.createUserGroup(data).then((response: any) => {
        dispatch({
            type: UserActionTypes.USER_GROUP_CREATED,
            data: response.data,
        });

        return response.data;
    });

    getUserGroups = (query: {
        withGroups?: boolean;
    } = {}) => (dispatch: any) => UsersService.getUserGroups(query)
        .then((response: any) => {
            if (response?.isOfflineFallback) return undefined;
            dispatch({
                type: UserActionTypes.GET_USER_GROUPS,
                data: response.data,
            });

            return response.data;
        });

    updateUserGroup = (groupId: string, data: any) => (dispatch: any) => UsersService.updateUserGroup(groupId, data)
        .then((response: any) => {
            dispatch({
                type: UserActionTypes.USER_GROUP_UPDATED,
                data: response.data,
            });

            return response.data;
        });

    deleteUserGroup = (groupId: string) => (dispatch: any) => UsersService.deleteUserGroup(groupId)
        .then((response: any) => {
            dispatch({
                type: UserActionTypes.USER_GROUP_DELETED,
                data: {
                    groupId,
                },
            });

            return response.data;
        });

    // User Interests
    getUserInterests = () => (dispatch: any) => UsersService.getUserInterests().then((response: any) => {
        if (response?.isOfflineFallback) return undefined;
        dispatch({
            type: UserActionTypes.GET_USER_INTERESTS,
            data: response.data,
        });

        return response.data;
    });

    updateUserInterests = (data: any) => (dispatch: any) => UsersService.updateUserInterests(data).then((response: any) => {
        dispatch({
            type: UserActionTypes.USER_INTERESTS_UPDATED,
            data: response.data,
        });

        return response.data;
    });

    // Thoughts
    createThought = (data: any) => (dispatch: any) => UsersService.createThought(data).then((response: any) => {
        dispatch({
            type: UserActionTypes.THOUGHT_CREATED,
            data: response.data,
        });
        if (!response.data?.parentId) {
            dispatch({
                type: ContentActionTypes.INSERT_ACTIVE_THOUGHTS,
                data: [response.data],
            });
        }

        return response.data;
    });

    getThoughtDetails = (id: number, data: any) => (dispatch: any) => UsersService.getThoughtDetails(id, data)
        .then((response: any) => {
            if (response?.isOfflineFallback) return undefined;
            dispatch({
                type: UserActionTypes.GET_THOUGHT_DETAILS,
                data: response.data,
            });

            return response.data;
        });

    searchThoughts = (query: any, data: ISearchThoughtsArgs = {}) => (dispatch: any) => UsersService
        .searchThoughts(query, data).then((response: any) => {
            if (response?.isOfflineFallback) return undefined;
            if (query.query === 'connections') {
                dispatch({
                    type: UserActionTypes.GET_THOUGHTS,
                    data: response.data,
                });
            }

            if (query.query === 'me') {
                dispatch({
                    type: UserActionTypes.GET_MY_THOUGHTS,
                    data: response.data,
                });
            }

            // Return so we can react by searching for associated reactions
            return Promise.resolve(response.data);
        });

    deleteThought = (args: { ids: string[] }) => (dispatch: any) => UsersService.deleteThoughts(args).then(() => {
        dispatch({
            type: UserActionTypes.THOUGHT_DELETED,
            data: {
                ids: args.ids,
            },
        });
        args.ids.forEach((id) => {
            dispatch({
                type: ContentActionTypes.REMOVE_ACTIVE_THOUGHTS,
                data: {
                    thoughtId: id,
                },
            });
        });
    });
}

export default UsersActions;
