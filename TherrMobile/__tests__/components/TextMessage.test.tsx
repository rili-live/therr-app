import { StyleSheet } from 'react-native';
import React from 'react';

// Note: test renderer must be required after react-native.
import renderer, { act } from 'react-test-renderer';

// Note: import explicitly to use the types shipped with jest.
import { it, describe, expect } from '@jest/globals';

import TextMessage from '../../main/components/TextMessage';
import { buildStyles } from '../../main/styles';
import { buildStyles as buildMessageStyles } from '../../main/styles/user-content/messages';

const theme = buildStyles('light');
const themeMessage = buildMessageStyles('light');
const translate = (key: string) => key;

const element = (locale: string, message: any) => (
    <TextMessage
        connectionDetails={{ id: 'them', firstName: 'Ana', lastName: 'B' }}
        goToUser={jest.fn()}
        userDetails={{ id: 'me' }}
        isLeft
        isFirstOfMessage={false}
        locale={locale}
        message={message}
        theme={theme}
        themeMessage={themeMessage}
        translate={translate}
    />
);

const hasText = (component: renderer.ReactTestRenderer, text: string) => component.root
    .findAll((node) => node.props?.children === text).length > 0;

describe('TextMessage time (#3411)', () => {
    const message = {
        id: 'dm-1',
        fromUserId: 'them',
        text: 'hola',
        time: '12/10/26, 4:32am',
        createdAtUnformatted: new Date(2026, 11, 9, 22, 32).toISOString(),
    };

    it('is written the way the reader\'s locale does, and follows a language change', async () => {
        let component: renderer.ReactTestRenderer;
        await act(async () => { component = renderer.create(element('es', message)); });
        expect(hasText(component!, '9/12/26, 22:32')).toBe(true);

        await act(async () => { component.update(element('fr-ca', message)); });
        expect(hasText(component!, '2026-12-09, 22 h 32')).toBe(true);
    });

    it('falls back to the stored text for a message cached without a raw timestamp', async () => {
        let component: renderer.ReactTestRenderer;
        await act(async () => { component = renderer.create(element('es', { ...message, createdAtUnformatted: undefined })); });
        expect(hasText(component!, '12/10/26, 4:32am')).toBe(true);
    });
});

describe('TextMessage tags (#3786)', () => {
    it.each([true, false])('take the bubble\'s text color, not the page link color (isLeft: %s)', async (isLeft) => {
        let component: renderer.ReactTestRenderer;
        await act(async () => {
            component = renderer.create(React.cloneElement(element('en-us', { id: 'dm-2', fromUserId: 'me', text: 'hi @sam' }), { isLeft }));
        });
        const [tag] = component!.root.findAll((node) => !!node.props.onPress && [node.props.children].flat().join('') === '@sam');
        const style = StyleSheet.flatten(tag.props.style);

        expect(style.color).toBeUndefined();
        expect(style.textDecorationLine).toBe('underline');
    });
});

describe('TextMessage report button', () => {
    const renderPicker = async (fromUserId: string, onReport = jest.fn()) => {
        let component: renderer.ReactTestRenderer;
        const message = { id: 'dm-3', fromUserId, text: 'hi' };
        await act(async () => {
            component = renderer.create(React.cloneElement(element('en-us', message), {
                isPickerOpen: true, reactionOptions: ['🎉'], onReact: jest.fn(), onReport,
            }));
        });
        return component!.root.findAll((node) => node.props.accessibilityLabel === 'actionSheets.message.reportButton' && !!node.props.onPress);
    };

    it('reports the other person\'s message', async () => {
        const onReport = jest.fn();
        const [button] = await renderPicker('them', onReport);
        button.props.onPress();
        expect(onReport).toHaveBeenCalledWith(expect.objectContaining({ id: 'dm-3' }));
    });

    it('is not offered on your own message', async () => {
        expect(await renderPicker('me')).toHaveLength(0);
    });
});
