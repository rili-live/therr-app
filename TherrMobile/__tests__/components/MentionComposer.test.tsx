import 'react-native';
import React, { useState } from 'react';
import { AccessibilityInfo, ScrollView, TextInput } from 'react-native';

// Note: test renderer must be required after react-native.
import renderer, { act } from 'react-test-renderer';
import {
    afterEach, beforeEach, describe, expect, it, jest,
} from '@jest/globals';
import { UsersService } from 'therr-react/services';
import MentionComposer from '../../main/components/Input/MentionComposer';
import { getTheme } from '../../main/styles/themes';

const sam = { id: '1', userName: 'sam', firstName: 'Sam', lastName: 'Smith' };
const sally = { id: '2', userName: 'sally' };

let search: any;

const Harness = ({ onReady, ...props }: any) => {
    const [text, setText] = useState('');
    onReady?.(setText);
    return (
        <MentionComposer
            context="post"
            theme={getTheme('light')}
            translate={(key: string, params?: any) => `${key}:${params?.name || ''}`}
            {...props}
            onChangeText={setText}
            value={text}
        >
            {(inputProps) => <TextInput {...inputProps} />}
        </MentionComposer>
    );
};

const mount = (props: any = {}) => {
    let component: renderer.ReactTestRenderer;
    act(() => { component = renderer.create(<Harness {...props} />); });
    const input = () => component.root.findByType(TextInput);
    const change = (text: string) => input().props.onChangeText(text);
    const select = (position: number) => input().props.onSelectionChange({ nativeEvent: { selection: { start: position, end: position } } });

    return {
        component: component!,
        input,
        select: (position: number) => act(() => select(position)),
        type: (text: string, position = text.length) => act(() => { change(text); select(position); }),
        typeSelectionFirst: (text: string, position = text.length) => {
            act(() => select(position));
            act(() => change(text));
        },
        // The outermost node of each row: Pressable hands its props on to what it draws
        rows: () => component.root.findAll((node) => node.props.accessibilityRole === 'button' && !!node.props.onPress
            && node.parent?.props.accessibilityRole !== 'button'),
    };
};
const labels = (screen: any) => screen.rows().map((row: any) => row.props.accessibilityLabel.split(':')[1]);
/** Lets the typing pause pass, and the answer arrive */
const pause = async (ms = 200) => {
    await act(async () => { jest.advanceTimersByTime(ms); });
};

beforeEach(() => {
    jest.useFakeTimers();
    search = jest.spyOn(UsersService, 'getMentionSuggestions').mockResolvedValue({ data: { suggestions: [sam, sally] } } as any);
    jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => undefined);
    // React Native's own Jest setup mocks it already, so the count carries over
    (AccessibilityInfo.announceForAccessibility as any).mockClear();
});

afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
});

describe('suggesting people while typing @ (#3758)', () => {
    it('opens on @ alone, and asks for the place the text is written in', async () => {
        const screen = mount({ context: 'group', contextId: 'g1' });
        screen.type('hi @');
        expect(screen.rows()).toHaveLength(0);
        await pause();

        expect(search).toHaveBeenCalledWith({ context: 'group', contextId: 'g1', query: '' });
        expect(labels(screen)).toEqual(['Sam Smith, sam', 'sally']);
        expect(AccessibilityInfo.announceForAccessibility).toHaveBeenCalledTimes(1);
    });

    it('asks once for a name typed in one go', async () => {
        const screen = mount();
        ['@', '@s', '@sa'].forEach((text) => {
            screen.type(text);
            act(() => { jest.advanceTimersByTime(100); });
        });
        await pause();

        expect(search.mock.calls).toEqual([[{ context: 'post', contextId: undefined, query: 'sa' }]]);
    });

    it.each(['type', 'typeSelectionFirst'] as const)('follows the cursor in either order of events (%s)', async (type) => {
        const screen = mount();
        screen[type]('@s and more', 2);
        await pause();
        expect(search).toHaveBeenLastCalledWith(expect.objectContaining({ query: 's' }));

        screen.select(11);
        expect(screen.rows()).toHaveLength(0);
    });

    it('stays closed for an e-mail address', async () => {
        const screen = mount();
        screen.type('sam@example.com');
        await pause();

        expect(search).not.toHaveBeenCalled();
        expect(screen.rows()).toHaveLength(0);
    });

    it('ignores an answer that arrives after a newer question', async () => {
        const answers: any[] = [];
        search.mockImplementation(() => new Promise((resolve) => { answers.push(resolve); }));
        const screen = mount();
        screen.type('@s');
        await pause();
        screen.type('@sal');
        await pause();

        await act(async () => { answers[1]({ data: { suggestions: [sally] } }); });
        await act(async () => { answers[0]({ data: { suggestions: [sam] } }); });

        expect(labels(screen)).toEqual(['sally']);
    });

    it('inserts the name at the cursor, moves the cursor behind it and closes', async () => {
        const screen = mount();
        screen.type('hi @sa today', 6);
        await pause();
        act(() => screen.rows()[0].props.onPress());

        expect(screen.input().props.value).toBe('hi @sam today');
        expect(screen.input().props.selection).toEqual({ start: 8, end: 8 });
        expect(screen.rows()).toHaveLength(0);

        // The cursor is the person's again as soon as the box reports it, or they type on
        screen.select(8);
        expect(screen.input().props.selection).toBeUndefined();
    });

    it('lets go of the cursor when typing goes on without a selection event', async () => {
        const screen = mount();
        screen.type('@s');
        await pause();
        act(() => screen.rows()[0].props.onPress());
        act(() => screen.input().props.onChangeText('@sam h'));

        expect(screen.input().props.selection).toBeUndefined();
        expect(screen.rows()).toHaveLength(0);
    });

    // iOS sends no selection event after a pick
    it('lets go of the cursor when the message is sent right after a pick', async () => {
        let send: any;
        const screen = mount({ onReady: (setText: any) => { send = () => setText(''); } });
        screen.type('@s');
        await pause();
        act(() => screen.rows()[0].props.onPress());
        expect(screen.input().props.selection).toEqual({ start: 5, end: 5 });
        act(() => send());

        expect(screen.input().props.value).toBe('');
        expect(screen.input().props.selection).toBeUndefined();
    });

    it('keeps the list while typing in the middle, when the selection event comes first', async () => {
        const screen = mount();
        screen.type('@s and more', 2);
        await pause();
        screen.typeSelectionFirst('@sa and more', 3);

        expect(screen.rows()).toHaveLength(2);
        await pause();
        expect(AccessibilityInfo.announceForAccessibility).toHaveBeenCalledTimes(1);
    });

    it('announces the list again after nobody was found', async () => {
        const screen = mount();
        screen.type('@s');
        await pause();
        search.mockResolvedValueOnce({ data: { suggestions: [] } });
        screen.type('@sx');
        await pause();
        expect(screen.rows()).toHaveLength(0);
        screen.type('@s');
        await pause();

        expect(AccessibilityInfo.announceForAccessibility).toHaveBeenCalledTimes(2);
    });

    it('picks on the first tap, with the keyboard open', async () => {
        const screen = mount();
        screen.type('@');
        await pause();

        expect(screen.component.root.findByType(ScrollView).props.keyboardShouldPersistTaps).toBe('always');
    });

    it('does not offer a name that would be cut off', async () => {
        const screen = mount({ maxLength: 5 });
        screen.type('@s');
        await pause();

        expect(labels(screen)).toEqual(['Sam Smith, sam']);
    });

    it.each([
        ['a refusal', () => Promise.reject({ statusCode: 429 })],
        ['no connection', () => Promise.resolve({ data: {}, isOfflineFallback: true })],
    ])('shows no list after %s, and typing goes on', async (_, answer) => {
        search.mockImplementation(answer);
        const screen = mount({ people: [sam] });
        screen.type('@s');
        await pause();

        expect(screen.rows()).toHaveLength(0);
        screen.type('@s hello');
        expect(screen.input().props.value).toBe('@s hello');
    });

    it('offers the person on screen when the server leaves them out', async () => {
        search.mockResolvedValue({ data: { suggestions: [sally] } });
        const screen = mount({ context: 'direct-message', contextId: '1', people: [sam] });
        screen.type('@s');
        await pause();

        expect(labels(screen)).toEqual(['Sam Smith, sam', 'sally']);
    });
});
