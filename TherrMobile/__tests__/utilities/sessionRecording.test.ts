import { Platform } from 'react-native';
import {
    afterEach, beforeEach, describe, expect, it, jest,
} from '@jest/globals';
import { identifySessionUser, startSessionRecording } from '../../main/utilities/sessionRecording';

const mockInit = jest.fn();
const mockIdentify = jest.fn();
const mockLoaded = jest.fn();
jest.mock('@logrocket/react-native', () => {
    mockLoaded();
    return { __esModule: true, default: { init: mockInit, identify: mockIdentify } };
});

const USER = { id: 'user-1', firstName: 'Nia', lastName: 'Park', email: 'nia@example.com' };

describe('session recording', () => {
    const originalOS = Platform.OS;

    beforeEach(() => {
        jest.clearAllMocks();
        (global as any).__DEV__ = false;
    });

    afterEach(() => {
        Platform.OS = originalOS;
        (global as any).__DEV__ = true;
    });

    // First: the module must not even load, because its native half is not in the iOS app.
    it('never loads LogRocket on iOS (App Store guideline 2.5.14)', () => {
        Platform.OS = 'ios';
        startSessionRecording();
        identifySessionUser(USER);

        expect(mockLoaded).not.toHaveBeenCalled();
    });

    it('records and identifies on an Android release build', () => {
        Platform.OS = 'android';
        startSessionRecording();
        identifySessionUser(USER);

        expect(mockInit).toHaveBeenCalledTimes(1);
        expect(mockIdentify).toHaveBeenCalledWith('user-1', { name: 'Nia Park', email: 'nia@example.com' });
    });

    it('strips passwords and tokens from what it records', () => {
        Platform.OS = 'android';
        startSessionRecording();
        const { network } = mockInit.mock.calls[0][1] as any;

        expect(network.requestSanitizer({ headers: { authorization: 'Bearer x' }, body: '{"password":"x"}' }))
            .toEqual({ headers: { authorization: '' }, body: '' });
        expect(network.responseSanitizer({ body: '{"idToken":"x"}' })).toEqual({ body: '' });
    });

    it('strips refresh tokens and phone codes, and keeps ordinary bodies', () => {
        Platform.OS = 'android';
        startSessionRecording();
        const { network } = mockInit.mock.calls[0][1] as any;
        const sanitizedBody = (body: any) => network.requestSanitizer({ headers: {}, body }).body;

        expect(sanitizedBody('{"refreshToken":"x","rememberMe":true}')).toBe('');
        expect(sanitizedBody('{"verificationCode":"123456"}')).toBe('');
        expect(network.responseSanitizer({ body: '{"refreshToken":"x"}' }).body).toBe('');
        expect(sanitizedBody('{"message":"hello"}')).toBe('{"message":"hello"}');
        expect(sanitizedBody(undefined)).toBeUndefined();
    });

    it('does nothing in development', () => {
        Platform.OS = 'android';
        (global as any).__DEV__ = true;
        startSessionRecording();

        expect(mockInit).not.toHaveBeenCalled();
    });
});
