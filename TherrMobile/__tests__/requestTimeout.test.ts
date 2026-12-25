/**
 * A request on a dead connection must fail after a known time (#3770).
 *
 * Runs the real axios fetch adapter on React Native's own fetch, XMLHttpRequest and AbortController. The native
 * module is mocked and never answers, which is what a dead connection looks like. Node's own versions would hide the
 * problem: their AbortController carries the reason for an abort, and React Native's does not.
 */
import { readFileSync } from 'fs';
import path from 'path';
import axios from 'axios';

jest.mock('react-native/Libraries/Network/RCTNetworking', () => ({
    __esModule: true,
    default: {
        addListener: jest.fn(() => ({ remove: jest.fn() })),
        sendRequest: jest.fn((...args: any[]) => args[args.length - 2](1)), // tells the XHR its request id
        abortRequest: jest.fn(),
    },
}));

jest.mock('../main/utilities/SecureStorage', () => ({
    __esModule: true,
    default: { getRefreshTokenVersion: jest.fn(() => 0), getItem: jest.fn(() => Promise.resolve(null)) },
}));
jest.mock('../main/utilities/getConfig', () => () => ({ baseApiGatewayRoute: 'http://localhost:7770' }));
jest.mock('../main/redux/actions/UsersActions', () => ({
    __esModule: true,
    default: { logout: jest.fn(), updateTour: jest.fn() },
}));
jest.mock('../main/socket-io-middleware', () => ({
    socketIO: { disconnect: jest.fn() },
    reconnectSocketWithToken: jest.fn(),
    messageHold: { setRefreshToken: jest.fn() },
}));
jest.mock('therr-react/services', () => ({ UsersService: { refreshToken: jest.fn() } }));

import initInterceptors, { REQUEST_TIMEOUT_MS } from '../main/interceptors';

const RCTNetworking = require('react-native/Libraries/Network/RCTNetworking').default;
const abortController = require('abort-controller/dist/abort-controller');
const nativeFetch = require('whatwg-fetch/dist/fetch.umd.js');
const NativeXHR = require('react-native/Libraries/Network/XMLHttpRequest').default;

const GLOBALS = {
    AbortController: abortController.AbortController,
    AbortSignal: abortController.AbortSignal,
    XMLHttpRequest: NativeXHR,
};

describe('a request that never gets an answer', () => {
    const originals: Record<string, any> = {};
    let store: any;

    beforeEach(() => {
        jest.useFakeTimers();
        jest.clearAllMocks();
        Object.entries(GLOBALS).forEach(([name, value]) => {
            originals[name] = (globalThis as any)[name];
            (globalThis as any)[name] = value;
        });
        store = {
            getState: () => ({ user: { details: { id: 'user-1', idToken: 'token' }, settings: {} } }),
            dispatch: jest.fn(),
        };
        (axios.interceptors.request as any).handlers = [];
        (axios.interceptors.response as any).handlers = [];
        initInterceptors(store);
        axios.defaults.env = {
            ...axios.defaults.env,
            fetch: nativeFetch.fetch,
            Request: nativeFetch.Request,
            Response: nativeFetch.Response,
        } as any;
    });

    afterEach(() => {
        Object.entries(originals).forEach(([name, value]) => { (globalThis as any)[name] = value; });
        (axios.interceptors.request as any).handlers = [];
        (axios.interceptors.response as any).handlers = [];
        jest.useRealTimers();
    });

    const settle = (request: Promise<any>) => {
        const outcome: { value?: any; error?: any } = {};
        request.then((value) => { outcome.value = value; }, (error) => { outcome.error = error; });
        return outcome;
    };

    it('fails a write when the time is up, not before, and closes the connection', async () => {
        const outcome = settle(axios({ method: 'post', url: '/moments', data: { message: 'hi' } }));

        await jest.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS - 100);
        expect(RCTNetworking.sendRequest).toHaveBeenCalledTimes(1);
        expect(outcome).toEqual({});

        await jest.advanceTimersByTimeAsync(200);
        expect(outcome.error).toMatchObject({ code: 'ETIMEDOUT', message: `timeout of ${REQUEST_TIMEOUT_MS}ms exceeded` });
        // Screens take a missing status code as "never reached the server"
        expect(outcome.error.statusCode).toBeUndefined();
        expect(RCTNetworking.abortRequest).toHaveBeenCalledTimes(1);
        expect(store.dispatch).not.toHaveBeenCalled();
    });

    it('answers a read like any other lost connection, so what is cached stays on screen', async () => {
        const outcome = settle(axios({ method: 'get', url: '/moments' }));

        await jest.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS + 100);

        expect(outcome.value).toEqual({ data: {}, isOfflineFallback: true });
    });

    it('does not call a request the app cancels itself a timeout', async () => {
        const controller = new abortController.AbortController();
        const outcome = settle(axios({ method: 'post', url: '/spaces/search', signal: controller.signal }));

        await jest.advanceTimersByTimeAsync(1000);
        controller.abort();
        await jest.advanceTimersByTimeAsync(100);

        expect(outcome.error).toMatchObject({ code: 'ERR_CANCELED' });
    });

    it('leaves time to send a lost token refresh again before the old token stops working', () => {
        const gatewayStore = readFileSync(path.join(__dirname, '../../therr-api-gateway/src/store/redisClient.ts'), 'utf8');
        const graceSeconds = Number(gatewayStore.match(/ROTATED_REFRESH_TOKEN_GRACE_SECONDS = (\d+)/)?.[1]);
        const interceptors = readFileSync(path.join(__dirname, '../main/interceptors.ts'), 'utf8');
        const retryDelay = Number(interceptors.match(/REFRESH_RETRY_DELAY = (\d+)/)?.[1]);
        const maxRetries = Number(interceptors.match(/MAX_REFRESH_RETRIES = (\d+)/)?.[1]);

        expect(maxRetries * (REQUEST_TIMEOUT_MS + retryDelay)).toBeLessThan(graceSeconds * 1000);
    });
});
