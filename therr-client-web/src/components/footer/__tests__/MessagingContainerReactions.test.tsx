/**
 * @jest-environment jsdom
 */
import * as React from 'react';
import { mount } from 'enzyme';
import { MantineProvider } from '@mantine/core';
import { MemoryRouter } from 'react-router-dom';
import { MessagingContainerComponent as MessagingContainer } from '../MessagingContainer';

// #3353: the web DM thread shows the same reaction chips as mobile, and a tap toggles one.
describe('MessagingContainer DM reactions', () => {
    const buildProps = (overrides: any = {}) => ({
        isMsgContainerOpen: true,
        messagingContext: { id: 'them', firstName: 'Ana', lastName: 'B' },
        onInitMessaging: jest.fn(),
        toggleMessaging: jest.fn(),
        searchMyDMs: jest.fn(),
        sendDirectMessage: jest.fn(),
        setDMReaction: jest.fn().mockResolvedValue([]),
        translate: (key: string, params?: Record<string, string>) => (params?.emoji ? `${key}:${params.emoji}` : key),
        user: { isAuthenticated: true, details: { id: 'me', userName: 'me' } },
        userConnections: { activeConnections: [] },
        messages: {
            myDMs: {},
            dms: {
                them: [{
                    key: 'dm-1',
                    id: 'dm-1',
                    fromUserName: 'Ana',
                    fromUserImgSrc: '',
                    text: 'hola',
                    time: 'now',
                    reactions: [
                        { userId: 'them', emoji: '😂' },
                        { userId: 'third', emoji: '😂' },
                        { userId: 'me', emoji: '❤️' },
                    ],
                }],
            },
        },
        ...overrides,
    });

    // The panel starts collapsed; open it from its header, as a user would.
    const render = (props: any) => {
        const wrapper = mount(
            <MantineProvider>
                <MemoryRouter>
                    <MessagingContainer {...props} />
                </MemoryRouter>
            </MantineProvider>,
        );
        wrapper.find('button#footer_messaging').simulate('click');
        return wrapper;
    };

    it('renders chips with counts, the viewer\'s own marked', () => {
        const wrapper = render(buildProps());
        const chips = wrapper.find('button.dm-reaction-chip');

        expect(chips).toHaveLength(2);
        expect(chips.at(0).text()).toBe('😂2');
        expect(chips.at(0).hasClass('is-mine')).toBe(false);
        expect(chips.at(1).text()).toBe('❤️');
        expect(chips.at(1).hasClass('is-mine')).toBe(true);
        expect(chips.at(1).prop('aria-label')).toBe('components.messagingContainer.reactions.removeMine:❤️');
    });

    it('tapping your own chip clears it, tapping another makes it yours', () => {
        const props = buildProps();
        const wrapper = render(props);

        wrapper.find('button.dm-reaction-chip').at(1).simulate('click');
        expect(props.setDMReaction).toHaveBeenLastCalledWith(expect.objectContaining({
            contextUserId: 'them',
            directMessageId: 'dm-1',
            emoji: null,
            optimisticReactions: [{ userId: 'them', emoji: '😂' }, { userId: 'third', emoji: '😂' }],
        }));

        wrapper.find('button.dm-reaction-chip').at(0).simulate('click');
        expect(props.setDMReaction).toHaveBeenLastCalledWith(expect.objectContaining({
            emoji: '😂',
            optimisticReactions: [
                { userId: 'them', emoji: '😂' },
                { userId: 'third', emoji: '😂' },
                { userId: 'me', emoji: '😂' },
            ],
        }));
    });

    it('renders no chips for a message without reactions', () => {
        const props = buildProps();
        props.messages.dms.them[0].reactions = [];
        expect(render(props).find('button.dm-reaction-chip')).toHaveLength(0);
    });

    it('writes the message time the way the reader\'s locale does (#3411)', () => {
        const props = buildProps({ locale: 'es' });
        (props.messages.dms.them[0] as any).createdAtUnformatted = new Date(2026, 11, 9, 22, 32).toISOString();

        expect(render(props).find('.dm-date').text()).toBe('(9/12/26, 22:32)');
    });

    it('falls back to the server text when a message has no raw timestamp', () => {
        expect(render(buildProps({ locale: 'es' })).find('.dm-date').text()).toBe('(now)');
    });
});
