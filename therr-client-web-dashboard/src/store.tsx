import logger from 'redux-logger';
import { configureStore, Middleware } from '@reduxjs/toolkit';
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
    if (input) {
        const doc = new DOMParser().parseFromString(input, 'text/html');
        return JSON.parse(doc.documentElement?.textContent?.replace(/\\u0085/g, '\n').replace(/\\u000D/g, '\r') || '{}');
    }
    console.log('Warning: __PRELOADED_STATE__ is not defined on the respective view'); // eslint-disable-line no-console
    return {};
}

// Get stored user details from session storage if they are already logged in
if (typeof (Storage) !== 'undefined' && typeof (window) !== 'undefined') {
    const storedSocketDetails = JSON.parse(localStorage.getItem('therrSession')) || JSON.parse(sessionStorage.getItem('therrSession'));
    let storedUser = JSON.parse(localStorage.getItem('therrUser')) || JSON.parse(sessionStorage.getItem('therrUser'));
    storedUser = storedUser || {};
    // A logout keeps the settings in localStorage, so they can be those of whoever was signed in before (#3708)
    const storedUserSettings = [localStorage, sessionStorage]
        .map((storage) => JSON.parse(storage.getItem('therrUserSettings')))
        .find((settings) => settings && (!settings.id || !storedUser.id || settings.id === storedUser.id)) || {};
    const isAuthenticated = !!(storedUser && storedUser.id && storedUser.idToken);
    const reloadedState: any = {
        user: {
            details: storedUser,
            isAuthenticated,
            settings: {
                locale: 'en-us',
                mobileThemeName: 'retro',
                ...storedUserSettings,
            },
            socketDetails: {
                session: storedSocketDetails || {},
            },
        },
    };
    preloadedState = Object.assign(safelyParse(window.__PRELOADED_STATE__), reloadedState); // eslint-disable-line no-underscore-dangle
    if (isAuthenticated) {
        updateSocketToken(reloadedState.user, true);
    }
}

const getMiddleware = (getDefaultMiddleware: any) => {
    if (process.env.NODE_ENV === 'development') {
        return getDefaultMiddleware().concat(socketIOMiddleWare).concat(logger as Middleware);
    }

    return getDefaultMiddleware().concat(socketIOMiddleWare);
};

const store: any = configureStore( // Create Store (Production)
    {
        reducer: rootReducer,
        preloadedState,
        middleware: getMiddleware,
        devTools: process.env.NODE_ENV === 'development',
    },
);

export default store;
