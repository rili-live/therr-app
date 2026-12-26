import logger from 'redux-logger';
import { configureStore, Middleware } from '@reduxjs/toolkit';
import {
    persistStore,
    persistReducer,
    Persistor,
    FLUSH,
    REHYDRATE,
    PAUSE,
    PERSIST,
    PURGE,
    REGISTER,
} from 'redux-persist';
import storage from 'redux-persist/lib/storage'; // localStorage
import autoMergeLevel1 from 'redux-persist/lib/stateReconciler/autoMergeLevel1';
import { SocketClientActionTypes } from 'therr-js-utilities/constants';
import basePersistConfig from 'therr-react/redux/persistConfig';
import rootReducer from './redux/reducers';
import socketIOMiddleWare, { updateSocketToken } from './socket-io-middleware';

declare global {
    interface Window {
        __REDUX_DEVTOOLS_EXTENSION_COMPOSE__: any;
        __PRELOADED_STATE__: any;
    }
}

let preloadedState;

// Grab the state from a global variable injected into the server-generated HTML
function safelyParse(input: any) {
    if (input && typeof input === 'object') {
        return input;
    }
    if (input && typeof input === 'string') {
        try {
            return JSON.parse(input);
        } catch (e) {
            return {};
        }
    }
    console.log('Warning: __PRELOADED_STATE__ is not defined on the respective view'); // eslint-disable-line no-console
    return {};
}

// Get stored user details from session storage if they are already logged in
const safeParse = (key: string, storageObj: Storage) => {
    try {
        return JSON.parse(storageObj.getItem(key) as string);
    } catch (e) {
        storageObj.removeItem(key);
        return null;
    }
};

// Only apply persistence on the client (not during SSR)
const isClient = typeof window !== 'undefined' && typeof Storage !== 'undefined';

// The state the server rendered with, before the signed-in user below is merged in. React needs it for the
// first client render: with the merged state, a signed-in visitor's first render differs from the server's
// and hydrateRoot throws the server markup away (#3556). Undefined when the page carries no server state.
const parsedServerState = isClient ? safelyParse(window.__PRELOADED_STATE__) : {}; // eslint-disable-line no-underscore-dangle
const serverState = Object.keys(parsedServerState).length ? parsedServerState : undefined;

// The persisted copy is shared between tabs and holds whoever's tab wrote it last. When that is not the person
// this tab is signed in as, dropping it keeps their details and token, and their content, off this page (#3706).
// Nobody signed in counts as well, on either side: the copy outlives the browser even when the login was not to be
// remembered (#3710), and one written by a signed-out page would sign this tab out.
const keepSignedInPerson = (inboundState: any, originalState: any, reducedState: any, config: any) => {
    const signedInId = originalState?.user?.details?.id;
    const persistedId = inboundState?.user?.details?.id;
    const isSomeoneElses = (signedInId || persistedId) && signedInId !== persistedId;
    // A logout keeps the id in the store, so the ids alone don't tell a signed-out copy
    const isSignInDifferent = !!inboundState?.user?.isAuthenticated !== !!originalState?.user?.isAuthenticated;
    const mergedState = autoMergeLevel1(isSomeoneElses || isSignInDifferent ? {} : inboundState, originalState, reducedState, config);
    if (!signedInId || !mergedState.user) {
        return mergedState;
    }
    // Storage says whether this login is remembered. The copy may come from a tab whose own login wasn't.
    const rememberMe = originalState.user.settings?.rememberMe;
    return { ...mergedState, user: { ...mergedState.user, settings: { ...mergedState.user.settings, rememberMe } } };
};

const persistConfig = {
    ...basePersistConfig,
    storage,
    stateReconciler: keepSignedInPerson,
};

const persistedReducer = isClient
    ? persistReducer(persistConfig, rootReducer)
    : rootReducer;

if (isClient) {
    const rememberedUser = safeParse('therrUser', localStorage);
    const tabUser = safeParse('therrUser', sessionStorage);
    // Someone else signed in from another tab. This one still has its own login, which the interceptors refresh
    // with, so showing the other person would send this one's token with their page (#3706).
    const isTabSomeoneElses = !!(tabUser?.id && rememberedUser?.id && tabUser.id !== rememberedUser.id
        && sessionStorage.getItem('therrRefreshToken'));
    const [firstStorage, secondStorage] = isTabSomeoneElses ? [sessionStorage, localStorage] : [localStorage, sessionStorage];
    const storedUser = (isTabSomeoneElses ? tabUser : rememberedUser || tabUser) || {};
    const storedSettings = safeParse('therrUserSettings', isTabSomeoneElses || !rememberedUser ? sessionStorage : localStorage);
    if (!isTabSomeoneElses && rememberedUser?.id && tabUser && tabUser.id !== rememberedUser.id) {
        // This page now shows the remembered person. What the previous one left in the tab would be mixed into
        // their login by the next profile save or password change.
        ['therrUser', 'therrUserSettings', 'therrSession', 'therrRefreshToken'].forEach((key) => sessionStorage.removeItem(key));
    }
    const storedSocketDetails = safeParse('therrSession', firstStorage) || safeParse('therrSession', secondStorage);
    const isAuthenticated = !!(storedUser && storedUser.id && storedUser.idToken);
    // URL prefix is the source of truth for page locale
    const localeUrlMatch = window.location.pathname.match(/^\/(es|fr)(\/|$)/);
    let localeFromUrl = 'en-us';
    if (localeUrlMatch) {
        localeFromUrl = localeUrlMatch[1] === 'fr' ? 'fr-ca' : localeUrlMatch[1];
    }
    const reloadedState: any = {
        user: {
            details: storedUser,
            isAuthenticated,
            settings: {
                locale: localeFromUrl,
                mobileThemeName: 'retro',
                // The persisted settings normally bring this back, but not when they were someone else's. Without
                // it, refreshed tokens would no longer reach localStorage.
                ...(storedSettings?.rememberMe && storedSettings.id === storedUser.id ? { rememberMe: true } : {}),
            },
            socketDetails: {
                session: storedSocketDetails || {},
            },
        },
    };
    preloadedState = { ...parsedServerState, ...reloadedState };
    if (isAuthenticated) {
        updateSocketToken(reloadedState.user, true);
    }
}

// Late-bound reference to the persistor created below. The purge middleware needs it,
// but it can only exist after the store is configured.
let persistorRef: Persistor | null = null;

// redux-persist keeps its own copy of the whitelisted slices (`user`, `content`,
// `notifications`, `userConnections`) in localStorage. On logout the reducers clear
// those slices, but nothing purges the persisted copy — and REHYDRATE merges it back
// over `preloadedState` on the next load. The next account to sign in on this browser
// therefore inherits the previous account's cached data: their connections list, their
// notifications, their feed. Purge here so a session's data can never outlive it.
// Mirrors `purgeOnLogoutMiddleware` in TherrMobile/main/getStore.tsx.
//
// Reads through `persistorRef` rather than the `persistor` const below: the innermost
// body cannot run before module evaluation finishes, so referencing `persistor` directly
// would be correct at runtime, but `no-use-before-define` cannot see that and would
// need two disable comments to say so.
const purgeOnLogoutMiddleware = () => (next: any) => (action: any) => {
    const result = next(action);

    if (action?.type === SocketClientActionTypes.LOGOUT && persistorRef) {
        persistorRef.purge().catch((err: any) => {
            console.log('Failed to purge persisted state on logout:', err); // eslint-disable-line no-console
        });
    }

    return result;
};

const getMiddleware = (getDefaultMiddleware: any) => {
    const middleware = getDefaultMiddleware({
        serializableCheck: {
            // redux-persist actions carry non-serializable callbacks (e.g. the
            // `result` fn on PURGE/REGISTER). Ignore the full set of persist actions.
            ignoredActions: [FLUSH, REHYDRATE, PAUSE, PERSIST, PURGE, REGISTER],
        },
    }).concat(purgeOnLogoutMiddleware);

    if (process.env.NODE_ENV === 'development') {
        return middleware.concat(socketIOMiddleWare).concat(logger as Middleware);
    }

    return middleware.concat(socketIOMiddleWare);
};

const store: any = configureStore(
    {
        reducer: persistedReducer as any,
        preloadedState,
        middleware: getMiddleware,
        devTools: process.env.NODE_ENV === 'development',
    },
);

// Only create persistor on client side
const persistor = isClient ? persistStore(store) : null;
persistorRef = persistor;

export { persistor, serverState };
export default store;
