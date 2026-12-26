import 'react-native';
import React from 'react';

// Note: test renderer must be required after react-native.
import renderer, { act } from 'react-test-renderer';

// Note: import explicitly to use the types shipped with jest.
import { it, describe, expect, jest } from '@jest/globals';

import RichText from '../../main/components/RichText';
import TextMessage from '../../main/components/TextMessage';

// The real one, not __mocks__: its links swallow a long-press unless they are given a handler
jest.unmock('react-native-autolink');
jest.mock('autolinker/dist/es2015', () => jest.requireActual('autolinker/dist/commonjs'));
jest.mock('autolinker/dist/es2015/truncate/truncate-end', () => jest.requireActual('autolinker/dist/commonjs/truncate/truncate-end'));
jest.mock('autolinker/dist/es2015/truncate/truncate-middle', () => jest.requireActual('autolinker/dist/commonjs/truncate/truncate-middle'));
jest.mock('autolinker/dist/es2015/truncate/truncate-smart', () => jest.requireActual('autolinker/dist/commonjs/truncate/truncate-smart'));

const render = (element: React.ReactElement) => {
    let component: renderer.ReactTestRenderer;
    act(() => { component = renderer.create(element); });
    return component!;
};

/** The pressable piece of text that reads `label`. */
const findLink = (component: renderer.ReactTestRenderer, label: string) => component.root
    .findAll((node) => !!node.props.onPress && [node.props.children].flat().join('') === label)[0];

describe('a long-press that starts on a tag or a link (#3755)', () => {
    it.each([
        ['@sam', 'run with @sam today'],
        ['example.com', 'see example.com'],
        ['example.com', '@sam see example.com'],
    ])('on %s reaches the caller', (label, text) => {
        const onLongPress = jest.fn();
        const component = render(<RichText text={text} onMentionPress={jest.fn()} onLongPress={onLongPress} />);

        act(() => findLink(component, label).props.onLongPress());

        expect(onLongPress).toHaveBeenCalledTimes(1);
    });

    it('opens the reaction picker of a direct message', () => {
        const onLongPressMessage = jest.fn();
        const message = { id: '0c5b2b1e-7d5c-4c39-8f4e-0d6f3c1b2a90', fromUserId: 'them', text: 'hi @sam' };
        const styles = new Proxy({}, { get: () => ({}) });
        const component = render(
            <TextMessage
                connectionDetails={{ id: 'them' }}
                goToUser={jest.fn()}
                userDetails={{ id: 'me' }}
                isLeft
                isFirstOfMessage={false}
                locale="en-us"
                message={message}
                theme={{ styles }}
                themeMessage={{ styles }}
                translate={(key: string) => key}
                onLongPressMessage={onLongPressMessage}
                onReact={jest.fn()}
            />,
        );

        act(() => findLink(component, '@sam').props.onLongPress());

        expect(onLongPressMessage).toHaveBeenCalledWith(message);
    });
});
