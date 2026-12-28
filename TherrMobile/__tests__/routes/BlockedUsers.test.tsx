import React from 'react';
import { Text } from 'react-native';
import renderer, { act } from 'react-test-renderer';
import {
    it, describe, expect, jest, beforeEach, afterEach,
} from '@jest/globals';

/** The "Blocked People" screen (#3790). */

const mockGetBlockedUsers = jest.fn<any>();
const mockToastError = jest.fn();
const mockToastSuccess = jest.fn();

jest.mock('../../main/redux/actions/UsersActions', () => ({ __esModule: true, default: {} }));
jest.mock('react-redux', () => ({ connect: () => (component: any) => component }));
jest.mock('../../main/components/BaseStatusBar', () => 'BaseStatusBar');
jest.mock('../../main/components/BaseAvatar', () => ({ Avatar: 'Avatar' }));
jest.mock('../../main/components/BaseButton', () => ({ Button: 'Button' }));
jest.mock('../../main/components/ButtonMenu/MainButtonMenu', () => 'MainButtonMenu');
jest.mock('../../main/utilities/toasts', () => ({
    showToast: {
        error: (...args: any[]) => mockToastError(...args),
        success: (...args: any[]) => mockToastSuccess(...args),
    },
}));

import { BlockedUsers } from '../../main/routes/Settings/BlockedUsers';
import en from '../../main/locales/en-us/dictionary.json';

const copy = en.pages.blockedUsers;
const people = [{ id: 'ann', userName: 'ann', firstName: 'Ann', lastName: 'Lee' }, { id: 'sam', userName: 'sam' }];

describe('BlockedUsers', () => {
    let screen: renderer.ReactTestRenderer;
    const unblockUser = jest.fn<any>();

    const open = async () => {
        await act(async () => {
            screen = renderer.create(<BlockedUsers
                navigation={{ setOptions: jest.fn() } as any}
                user={{ details: { id: 'me' }, settings: { locale: 'en-us', mobileThemeName: 'light' } } as any}
                getBlockedUsers={mockGetBlockedUsers}
                unblockUser={unblockUser}
            />);
        });
    };
    const text = () => screen.root.findAllByType(Text).map((node) => node.props.children).join(' | ');
    const button = (label: string) => screen.root.findAll((node) => (node.type as any) === 'Button'
        && (node.props.accessibilityLabel === label || node.props.title === label))[0];
    const refresh = () => act(async () => {
        screen.root.findAll((node) => (node.type as any) === 'MainButtonMenu')[0].props.onActionButtonPress();
    });
    const press = (label: string) => act(async () => { button(label).props.onPress(); });

    beforeEach(() => {
        [mockGetBlockedUsers, mockToastError, mockToastSuccess, unblockUser].forEach((mock) => mock.mockReset());
    });

    afterEach(async () => {
        await act(async () => { screen.unmount(); });
    });

    it('unblocks the person whose button is pressed, once the server has answered', async () => {
        mockGetBlockedUsers.mockResolvedValue({ data: { users: people } });
        let answer: any;
        unblockUser.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
        await open();

        await press('Unblock sam');
        expect(unblockUser).toHaveBeenCalledWith('sam');
        expect(button('Unblock sam').props.disabled).toBe(true);
        // One at a time: each answer replaces the stored list.
        expect(button('Unblock ann').props).toMatchObject({ disabled: true, loading: false });
        expect(mockToastSuccess).not.toHaveBeenCalled();

        await act(async () => { answer({}); });
        expect(button('Unblock sam')).toBeUndefined();
        expect(button('Unblock ann').props.disabled).toBe(false);
        expect(mockToastSuccess).toHaveBeenCalledWith({ text1: 'sam is unblocked' });
    });

    it('keeps the person on the list when it fails, with the button usable again', async () => {
        mockGetBlockedUsers.mockResolvedValue({ data: { users: people } });
        unblockUser.mockRejectedValue({ statusCode: 500 });
        await open();

        await press('Unblock sam');

        expect(button('Unblock sam').props.disabled).toBe(false);
        expect(mockToastSuccess).not.toHaveBeenCalled();
        expect(mockToastError).toHaveBeenCalledTimes(1);
    });

    it('does not bring an unblocked person back with a refresh that overlaps', async () => {
        mockGetBlockedUsers.mockResolvedValueOnce({ data: { users: people } });
        await open();

        // Refreshing: nobody can be unblocked until the list is in.
        let answerList: any;
        mockGetBlockedUsers.mockReturnValueOnce(new Promise((resolve) => { answerList = resolve; }));
        await refresh();
        expect(button('Unblock sam').props.disabled).toBe(true);
        await act(async () => { answerList({ data: { users: people } }); });
        expect(button('Unblock sam').props.disabled).toBe(false);

        // Unblocking: the list is not read until that is done.
        let answerUnblock: any;
        unblockUser.mockReturnValue(new Promise((resolve) => { answerUnblock = resolve; }));
        await press('Unblock sam');
        await refresh();
        expect(mockGetBlockedUsers).toHaveBeenCalledTimes(2);
        await act(async () => { answerUnblock({}); });
        expect(button('Unblock sam')).toBeUndefined();

        mockGetBlockedUsers.mockResolvedValueOnce({ data: { users: [people[0]] } });
        await refresh();
        expect(mockGetBlockedUsers).toHaveBeenCalledTimes(3);
    });

    it('says so when a refresh fails, and keeps the list', async () => {
        mockGetBlockedUsers.mockResolvedValueOnce({ data: { users: people } });
        await open();
        mockGetBlockedUsers.mockRejectedValueOnce({ statusCode: 500 });

        await refresh();

        expect(mockToastError).toHaveBeenCalledWith({ text1: copy.loadError });
        expect(button('Unblock sam')).toBeDefined();
    });

    it('says so when nobody is blocked', async () => {
        mockGetBlockedUsers.mockResolvedValue({ data: { users: [] } });
        await open();
        expect(text()).toContain(copy.emptyTitle);
    });

    it.each([
        ['the request fails', () => mockGetBlockedUsers.mockRejectedValueOnce({ statusCode: 500 })],
        ['there is no connection', () => mockGetBlockedUsers.mockResolvedValueOnce({ data: {}, isOfflineFallback: true })],
    ])('offers a retry, not an empty list, when %s', async (_name, fail) => {
        fail();
        await open();
        expect(text()).toContain(copy.loadError);
        expect(text()).not.toContain(copy.emptyTitle);

        mockGetBlockedUsers.mockResolvedValue({ data: { users: people } });
        await press(copy.buttons.retry);
        expect(button('Unblock ann')).toBeDefined();
    });
});
