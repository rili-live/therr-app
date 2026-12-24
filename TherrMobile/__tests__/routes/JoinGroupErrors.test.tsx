import 'react-native';
import React from 'react';

// Note: test renderer must be required after react-native.
import renderer, { act } from 'react-test-renderer';

// Note: import explicitly to use the types shipped with jest.
import { it, describe, beforeEach, expect } from '@jest/globals';

/**
 * A refused join used to say nothing, and its Join button kept spinning. Every rejection below has
 * the shape `interceptors.ts` really produces: the response body.
 */

jest.mock('@notifee/react-native', () => ({
    __esModule: true,
    default: { createChannel: jest.fn() },
    AndroidImportance: { HIGH: 4, DEFAULT: 3, LOW: 2 },
    AndroidVisibility: { PUBLIC: 1 },
}));
jest.mock('../../main/components/ButtonMenu/MainButtonMenu', () => () => null);
jest.mock('../../main/components/BaseButton', () => ({ Button: () => null }));
jest.mock('../../main/utilities/toasts', () => ({ showToast: { error: jest.fn(), success: jest.fn(), info: jest.fn() } }));

import { Button } from '../../main/components/BaseButton';
import ConnectedGroups from '../../main/routes/Groups';
import GroupTile from '../../main/routes/Groups/GroupTile';
import { buildStyles } from '../../main/styles';
import { buildStyles as buildTileStyles } from '../../main/styles/user-content/groups/chat-tiles';
import translator from '../../main/utilities/translator';
import { showToast } from '../../main/utilities/toasts';
import { getJoinGroupErrorToast } from '../../main/utilities/joinGroupErrors';

const translate = (key: string, params?: any) => translator('en-us', key, params);
const refusal = { statusCode: 429, message: 'Too many requests to join groups, please try again later.' };
const rateLimitCopy = 'You\'ve joined many groups in a short time. Wait an hour, then try again.';

describe('getJoinGroupErrorToast', () => {
    it.each([
        ['a rate limit, in local copy', refusal, rateLimitCopy],
        ['the server\'s own reason', { statusCode: 403, message: 'You can\'t rejoin this group' }, 'You can\'t rejoin this group'],
        ['a fallback for a server error', { statusCode: 500, message: 'SQL:USER_GROUPS_ROUTES:ERROR' }, 'Please try again later.'],
        ['a fallback when offline', new Error('Network Error'), 'Please try again later.'],
    ])('shows %s', (_name, error, text2) => {
        expect(getJoinGroupErrorToast(error, translate)).toEqual({ text1: 'Couldn\'t Join Group', text2 });
    });
});

describe('joining from the groups list', () => {
    let createUserGroup: any;
    let component: renderer.ReactTestRenderer;
    const getButton = () => component.root.findByType(Button as any).props;

    beforeEach(async () => {
        (showToast.error as any).mockClear();
        createUserGroup = jest.fn();
        // The screen's real handler, without mounting the screen.
        const screen: any = new (ConnectedGroups as any).WrappedComponent({
            createUserGroup,
            searchMyForums: jest.fn(),
            navigation: {},
            route: {},
            user: { details: { id: 'me' }, settings: { locale: 'en-us', mobileThemeName: 'light' }, myUserGroups: {} },
        });
        await act(async () => {
            component = renderer.create(
                <GroupTile
                    group={{ id: 'group-1', title: 'Foodies' }}
                    onChatTilePress={() => {}}
                    handleJoinGroup={screen.onJoinGroup}
                    theme={buildStyles('light')}
                    themeChatTile={buildTileStyles('light')}
                    translate={translate}
                    user={{ myUserGroups: {} }}
                />
            );
        });
    });

    it('says why it was refused, and lets the person tap again', async () => {
        createUserGroup.mockRejectedValueOnce(refusal);
        await act(async () => { getButton().onPress(); });

        expect(showToast.error).toHaveBeenCalledWith({ text1: 'Couldn\'t Join Group', text2: rateLimitCopy });
        expect(getButton().loading).toBe(false);
        expect(getButton().disabled).toBe(false);
    });

    it('spins until the server answers, then stops', async () => {
        let accept: (value?: any) => void = () => {};
        createUserGroup.mockReturnValueOnce(new Promise((resolve) => { accept = resolve; }));
        await act(async () => { getButton().onPress(); });
        expect(getButton().loading).toBe(true);

        await act(async () => { accept(); });
        expect(getButton().loading).toBe(false);
        expect(showToast.error).not.toHaveBeenCalled();
    });
});
