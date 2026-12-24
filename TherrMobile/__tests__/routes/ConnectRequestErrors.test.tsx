import 'react-native';
import React from 'react';

// Note: test renderer must be required after react-native.
import renderer, { act } from 'react-test-renderer';

// Note: import explicitly to use the types shipped with jest.
import { it, describe, beforeEach, expect } from '@jest/globals';

/**
 * A refused friend request used to say nothing, and its Connect button kept spinning. Every rejection
 * below has the shape `interceptors.ts` really produces: the response body.
 */

jest.mock('../../main/components/BaseButton', () => ({ Button: () => null }));
jest.mock('../../main/components/BaseAvatar', () => ({ Avatar: () => null }));

import { Button } from '../../main/components/BaseButton';
import UserSearchItem from '../../main/routes/Connect/components/UserSearchItem';
import translator from '../../main/utilities/translator';
import { getConnectRequestErrorToast } from '../../main/utilities/connectRequestErrors';

const translate = (key: string, params?: any) => translator('en-us', key, params);

describe('getConnectRequestErrorToast', () => {
    it.each([
        ['a rate limit, in local copy', { statusCode: 429, message: 'Too many user connection requests' },
            'You\'ve sent many friend requests in a short time. Wait an hour, then try again.'],
        ['the server\'s own reason', { statusCode: 400, message: 'This user connection already exists' }, 'This user connection already exists'],
        ['a fallback for a server error', { statusCode: 500, message: 'SQL:USER_CONNECTIONS_ROUTES:ERROR' }, 'Please try again later.'],
        ['a fallback when offline', new Error('Network Error'), 'Please try again later.'],
    ])('shows %s', (_name, error, text2) => {
        expect(getConnectRequestErrorToast(error, translate)).toEqual({ text1: 'Request Not Sent', text2 });
    });
});

describe('UserSearchItem: Connect button', () => {
    let onSendConnectRequest: any;
    let component: renderer.ReactTestRenderer;
    const getButton = () => component.root.findByType(Button as any).props;

    beforeEach(async () => {
        onSendConnectRequest = jest.fn();
        const styles = new Proxy({}, { get: () => ({}) });
        await act(async () => {
            component = renderer.create(
                <UserSearchItem
                    user={{ details: { id: 'me' } } as any}
                    userDetails={{ id: 'ben', firstName: 'Ben', lastName: 'Ray', userName: 'ben' }}
                    getUserSubtitle={() => 'Ben Ray'}
                    goToViewUser={() => {}}
                    onSendConnectRequest={onSendConnectRequest}
                    theme={{ colors: {} as any, styles }}
                    themeButtons={{ colors: {} as any, styles }}
                    translate={translate}
                />
            );
        });
    });

    it('can be tapped again after a refusal', async () => {
        onSendConnectRequest.mockRejectedValueOnce({ statusCode: 429, message: 'refused' });
        await act(async () => { getButton().onPress(); });

        expect(getButton().loading).toBe(false);
        expect(getButton().disabled).toBe(false);
    });

    it('stops spinning and stays off once the request is sent', async () => {
        let accept: (value?: any) => void = () => {};
        onSendConnectRequest.mockReturnValueOnce(new Promise((resolve) => { accept = resolve; }));
        await act(async () => { getButton().onPress(); });
        expect(getButton().loading).toBe(true);

        await act(async () => { accept(); });
        expect(getButton().loading).toBe(false);
        expect(getButton().disabled).toBe(true);
    });
});
