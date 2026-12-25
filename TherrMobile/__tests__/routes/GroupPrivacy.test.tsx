import 'react-native';
import {
    it, describe, beforeEach, expect, jest,
} from '@jest/globals';

/**
 * A private group must stay private when it is edited, and must say why its chat is empty. The screens'
 * real methods run here without mounting the screens.
 */

jest.mock('@notifee/react-native', () => ({
    __esModule: true,
    default: { createChannel: jest.fn() },
    AndroidImportance: { HIGH: 4, DEFAULT: 3, LOW: 2 },
    AndroidVisibility: { PUBLIC: 1 },
}));
jest.mock('@react-native-firebase/analytics', () => ({ getAnalytics: jest.fn(), logEvent: jest.fn(() => Promise.resolve()) }));
jest.mock('react-native-blob-util', () => ({ __esModule: true, default: { fetch: jest.fn(), wrap: jest.fn() } }));
jest.mock('../../main/components/ButtonMenu/MainButtonMenu', () => () => null);
jest.mock('../../main/utilities/pickImage', () => ({ pickImage: jest.fn() }));
jest.mock('../../main/utilities/toasts', () => ({ showToast: { error: jest.fn(), success: jest.fn(), info: jest.fn() } }));

import EditGroup from '../../main/routes/Groups/EditGroup';
import { ViewGroup } from '../../main/routes/Groups/ViewGroup';
import { GROUP_CAROUSEL_TABS } from '../../main/constants';

const user = { details: { id: 'me' }, settings: { locale: 'en-us', mobileThemeName: 'light' }, myUserGroups: {} };

const build = (Screen: any, props: any) => {
    const screen: any = new (Screen.WrappedComponent || Screen)({ user, navigation: {}, content: { media: {} }, forums: {}, ...props });
    screen.setState = (changes: any, callback?: () => void) => {
        screen.state = { ...screen.state, ...changes };
        callback?.();
    };
    return screen;
};

describe('editing a group', () => {
    const group = { id: 'group-1', title: 'Book club', description: 'Thursdays' };
    let updateForum: any;
    let createForum: any;

    beforeEach(() => {
        updateForum = jest.fn(() => new Promise(() => {}));
        createForum = jest.fn(() => new Promise(() => {}));
    });

    const submit = async (params: any) => {
        const screen = build(EditGroup, { route: { params }, updateForum, createForum });
        screen.state = { ...screen.state, inputs: { ...screen.state.inputs, title: 'Book club', description: 'Thursdays' } };
        screen.onSubmit();
        await Promise.resolve();
    };

    it('does not publish a group whose privacy it was not told', async () => {
        await submit({ group });

        expect(updateForum).toHaveBeenCalledTimes(1);
        expect(updateForum.mock.calls[0][1]).not.toHaveProperty('isPublic');
    });

    it('keeps a private group private, and makes a new group public', async () => {
        await submit({ group: { ...group, isPublic: false } });
        expect(updateForum.mock.calls[0][1].isPublic).toBe(false);

        await submit({});
        expect(createForum.mock.calls[0][0].isPublic).toBe(true);
    });
});

describe('opening the chat of a private group', () => {
    const open = async (searchForumMessages: any) => {
        const screen = build(ViewGroup, { route: { params: { id: 'group-1' } }, searchForumMessages });
        await screen.searchForumMsgsByPage(1);
        return screen.getEmptyListMessage(GROUP_CAROUSEL_TABS.CHAT);
    };

    it('says who can see the messages when the server refuses', async () => {
        const message = 'Only members of this group can see its messages';

        expect(await open(() => Promise.reject({ statusCode: 403, message }))).toBe(message);
    });

    it('says there are no messages yet otherwise', async () => {
        expect(await open(() => Promise.resolve())).toContain('No messages yet');
        expect(await open(() => Promise.reject({ statusCode: 500, message: 'SQL:ERROR' }))).toContain('No messages yet');
    });
});
