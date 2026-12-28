import 'react-native';
import React from 'react';
import { PaperProvider } from 'react-native-paper';
import { Provider } from 'react-redux';

// Note: test renderer must be required after react-native.
import renderer, { act } from 'react-test-renderer';
import {
    it, describe, expect, jest, beforeEach, afterEach,
} from '@jest/globals';

/** Tagging someone in a pact's chat (#3758), and pressing a tag there and in a day's check-in note (#3755). */

const mockGetByUserName = jest.fn<(userName: string) => Promise<any>>();
const mockGetChat = jest.fn<(...args: any[]) => Promise<any>>();
const mockGetMentionSuggestions = jest.fn<(args: any) => Promise<any>>();
const mockSendChatMessage = jest.fn<(...args: any[]) => Promise<any>>();

jest.mock('therr-react/services', () => ({
    PactsService: {
        getChat: (...args: any[]) => mockGetChat(...args),
        markChatRead: jest.fn(() => Promise.resolve({})),
        sendChatMessage: (...args: any[]) => mockSendChatMessage(...args),
    },
    HabitCheckinsService: { getProofs: jest.fn(() => Promise.resolve({ data: { proofs: [] } })) },
    UsersService: {
        getByUserName: (userName: string) => mockGetByUserName(userName),
        getMentionSuggestions: (args: any) => mockGetMentionSuggestions(args),
    },
}));
jest.mock('../../main/utilities/toasts', () => ({
    DURATION: {},
    showToast: { error: jest.fn(), success: jest.fn(), info: jest.fn() },
}));
// The real one, not __mocks__, which renders nothing
jest.unmock('react-native-autolink');
jest.mock('autolinker/dist/es2015', () => jest.requireActual('autolinker/dist/commonjs'));
jest.mock('autolinker/dist/es2015/truncate/truncate-end', () => jest.requireActual('autolinker/dist/commonjs/truncate/truncate-end'));
jest.mock('autolinker/dist/es2015/truncate/truncate-middle', () => jest.requireActual('autolinker/dist/commonjs/truncate/truncate-middle'));
jest.mock('autolinker/dist/es2015/truncate/truncate-smart', () => jest.requireActual('autolinker/dist/commonjs/truncate/truncate-smart'));

jest.mock('react-native-blob-util', () => ({ fetch: jest.fn(), wrap: jest.fn() }));

jest.mock('@react-navigation/native', () => ({
    ...(jest.requireActual('@react-navigation/native') as any),
    useFocusEffect: jest.fn(),
}));

jest.mock('react-native-toast-message', () => ({
    __esModule: true,
    default: { show: jest.fn() },
}));

jest.mock('../../main/utilities/permissionsOrchestrator', () => ({
    __esModule: true,
    default: { requestIfAppropriate: jest.fn() },
}));

jest.mock('@notifee/react-native', () => ({
    __esModule: true,
    default: {},
    AndroidImportance: { DEFAULT: 3, HIGH: 4, LOW: 2 },
    AndroidChannel: {},
}));

jest.mock('react-native-image-crop-picker', () => ({
    __esModule: true,
    default: { openPicker: jest.fn(), openCamera: jest.fn() },
}));

jest.mock('@react-native-firebase/analytics', () => ({
    __esModule: true,
    getAnalytics: jest.fn(() => ({})),
    logEvent: jest.fn(() => Promise.resolve()),
}));

jest.mock('react-native-permissions', () => ({
    __esModule: true,
    requestMultiple: jest.fn(() => Promise.resolve({})),
    checkMultiple: jest.fn(() => Promise.resolve({})),
    check: jest.fn(() => Promise.resolve('granted')),
    request: jest.fn(() => Promise.resolve('granted')),
    PERMISSIONS: { IOS: {}, ANDROID: {} },
    RESULTS: { GRANTED: 'granted', DENIED: 'denied', BLOCKED: 'blocked' },
}));

// Imported after the mocks above deliberately: these screens pull in native modules at import time.
import { PactChat } from '../../main/routes/Pacts/PactChat';
import { HabitDetail } from '../../main/routes/Habits/HabitDetail';
import CheckinDayDetailSheet from '../../main/components/Habits/CheckinDayDetailSheet';
import { showToast } from '../../main/utilities/toasts';

const user: any = { settings: { locale: 'en-us', mobileThemeName: 'light' }, details: { id: 'me' } };
const store: any = { getState: () => ({ user }), subscribe: () => () => undefined, dispatch: jest.fn() };
const profile = (id: string) => ['ViewUser', { userInView: { id } }];

const findLink = (component: renderer.ReactTestRenderer, label: string) => component.root
    .findAll((node) => !!node.props.onPress && [node.props.children].flat().join('') === label)[0];
const findTag = (component: renderer.ReactTestRenderer, userName: string) => findLink(component, `@${userName}`);

const mounted: renderer.ReactTestRenderer[] = [];

beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    mockGetByUserName.mockResolvedValue({ data: { id: 'sam-id' } });
});

afterEach(() => {
    mounted.splice(0).forEach((component) => act(() => component.unmount()));
    // handleMentionPress ignores presses for half a second after the last one
    act(() => { jest.runOnlyPendingTimers(); });
    jest.useRealTimers();
});

const renderChat = async (items: any[]) => {
    mockGetChat.mockResolvedValue({
        data: {
            items, users: {}, canPost: true, hasMore: false,
        },
    });
    const navigation = { navigate: jest.fn(), setOptions: jest.fn() };
    let component: renderer.ReactTestRenderer;
    await act(async () => {
        component = renderer.create(
            <Provider store={store}>
                <PaperProvider>
                    <PactChat user={user} navigation={navigation} route={{ params: { pactId: 'pact-1' } }} />
                </PaperProvider>
            </Provider>,
        );
    });
    mounted.push(component!);
    return { component: component!, navigation };
};

const message = (userId: string): any => ({
    id: `message-${userId}`, kind: 'message', userId, text: 'thanks @Sam', createdAt: '2026-12-26T06:00:00.000Z', reactions: [],
});
const checkin: any = {
    id: 'checkin-1',
    kind: 'checkin',
    userId: 'partner',
    createdAt: '2026-12-26T06:00:00.000Z',
    reactions: [],
    checkin: { notes: 'ran with @Sam', hasProof: false },
};

describe('a tag in pact chat', () => {
    it.each([
        ['my own message', message('me')],
        ['a partner\'s message', message('partner')],
        ['a check-in note', checkin],
    ])('opens the profile from %s', async (_name, item) => {
        const { component, navigation } = await renderChat([item]);

        await act(async () => { findTag(component, 'Sam').props.onPress(); });

        expect(mockGetByUserName).toHaveBeenCalledWith('sam');
        expect(navigation.navigate).toHaveBeenCalledWith(...profile('sam-id'));
    });

    it('stays put when the chat was left before the answer came', async () => {
        let answer: (response: any) => void = () => undefined;
        mockGetByUserName.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
        const { component, navigation } = await renderChat([message('partner')]);

        await act(async () => { findTag(component, 'Sam').props.onPress(); });
        act(() => component.unmount());
        await act(async () => { answer({ data: { id: 'sam-id' } }); });

        expect(navigation.navigate).not.toHaveBeenCalled();
    });

    it.each([
        ['a message', message('partner')],
        ['a check-in note', checkin],
    ])('opens the reaction picker of %s on a long-press', async (_name, item) => {
        const { component, navigation } = await renderChat([item]);
        const countPickers = () => component.root.findAll((node) => node.props.children === 'Profile').length;
        expect(countPickers()).toBe(0);

        await act(async () => { findTag(component, 'Sam').props.onLongPress(); });

        expect(countPickers()).toBeGreaterThan(0);
        expect(navigation.navigate).not.toHaveBeenCalled();
    });
});

describe('typing @ in pact chat', () => {
    // A private profile: the server suggests fellow members whatever their setting
    const partner = { id: 'partner', userName: 'sam_private', firstName: 'Sam', lastName: 'Lee' };
    const findInput = (component: renderer.ReactTestRenderer) => component.root
        .findAll((node) => !!node.props.onChangeText && node.props.placeholder === 'Message your pact…')[0];
    const type = async (component: renderer.ReactTestRenderer, text: string) => {
        await act(async () => { findInput(component).props.onChangeText(text); });
        await act(async () => { jest.advanceTimersByTime(250); });
    };
    const findRow = (component: renderer.ReactTestRenderer) => component.root
        .findAll((node) => !!node.props.onPress && /sam_private/.test(node.props.accessibilityLabel || ''))[0];

    it('offers the members of this pact, by first name too, and sends the tag that was picked', async () => {
        mockGetMentionSuggestions.mockResolvedValue({ data: { suggestions: [partner] } });
        mockSendChatMessage.mockReturnValue(new Promise(() => undefined));
        const { component } = await renderChat([]);

        await type(component, 'nice one @Sam');
        expect(mockGetMentionSuggestions).toHaveBeenLastCalledWith({ context: 'pact', contextId: 'pact-1', query: 'Sam' });

        await act(async () => { findRow(component).props.onPress(); });
        expect(findInput(component).props.value).toBe('nice one @sam_private ');

        await act(async () => { findInput(component).props.onSubmitEditing(); });
        expect(JSON.stringify(mockSendChatMessage.mock.calls[0])).toContain('nice one @sam_private');
        expect(findInput(component).props.value).toBe('');
    });

    it('opens no list, and keeps the text, when the server refuses', async () => {
        mockGetMentionSuggestions.mockRejectedValue({ statusCode: 403 });
        const { component } = await renderChat([]);

        await type(component, '@Sam');

        expect(findRow(component)).toBeUndefined();
        expect(findInput(component).props.value).toBe('@Sam');
    });
});

describe('a pact message without a tag', () => {
    const countText = (component: renderer.ReactTestRenderer, text: string) => component.root
        .findAll((node) => node.props.children === text).length;

    it('still shows its text', async () => {
        const { component } = await renderChat([{ ...message('partner'), text: 'well done' }]);

        expect(countText(component, 'well done')).toBeGreaterThan(0);
    });

    it('opens the reaction picker when its web link is held', async () => {
        const { component } = await renderChat([{ ...message('partner'), text: 'see example.com' }]);

        await act(async () => { findLink(component, 'example.com').props.onLongPress(); });

        expect(countText(component, 'Profile')).toBeGreaterThan(0);
    });
});

describe('a tag in the note of a day', () => {
    const buildHabitDetail = () => {
        const navigation = { navigate: jest.fn(), setOptions: jest.fn() };
        const instance: any = new HabitDetail({
            user,
            habits: { habitGoals: [], userHabits: [], activePacts: [], pacts: [] },
            navigation,
            route: { params: { habitGoalId: 'goal-1' } },
        } as any);
        instance.state = { ...instance.state, selectedDay: new Date(2026, 11, 26) };
        instance.handleDayDetailClose = jest.fn();
        return { instance, navigation };
    };

    it('is pressable in the sheet', () => {
        const onMentionPress = jest.fn();
        const { instance } = buildHabitDetail();
        // The sheet draws into a Portal, so render what it puts there
        const sheet: any = CheckinDayDetailSheet({
            isVisible: true,
            date: new Date(2026, 11, 26),
            checkin: { status: 'completed', notes: 'ran with @Sam' } as any,
            proofs: [],
            isLoadingProofs: false,
            hasProofError: false,
            onClose: jest.fn(),
            onRetryProofs: jest.fn(),
            onMentionPress,
            translate: (key: string) => key,
            themeConfirmModal: instance.themeConfirmModal,
            themeButtons: instance.themeButtons,
        });
        const scrollArea = React.Children.toArray(sheet.props.children.props.children)[2] as any;
        let component: renderer.ReactTestRenderer;
        act(() => { component = renderer.create(scrollArea); });
        mounted.push(component!);

        act(() => findTag(component, 'Sam').props.onPress());

        expect(onMentionPress).toHaveBeenCalledWith('Sam');
    });

    it('closes the sheet and opens the profile', async () => {
        const { instance, navigation } = buildHabitDetail();

        await act(async () => { instance.handleNoteMentionPress('Sam'); });

        expect(instance.handleDayDetailClose).toHaveBeenCalled();
        expect(navigation.navigate).toHaveBeenCalledWith(...profile('sam-id'));
    });

    it('stays put when the sheet was closed before the answer came', async () => {
        const { instance, navigation } = buildHabitDetail();

        await act(async () => {
            instance.handleNoteMentionPress('Sam');
            instance.state = { ...instance.state, selectedDay: null };
        });

        expect(navigation.navigate).not.toHaveBeenCalled();
    });

    it('leaves the sheet open when nobody has the name', async () => {
        mockGetByUserName.mockRejectedValue({ statusCode: 404 });
        const { instance, navigation } = buildHabitDetail();

        await act(async () => { instance.handleNoteMentionPress('nobody'); });

        expect(showToast.error).toHaveBeenCalledWith(expect.objectContaining({ text1: 'User Not Found' }));
        expect(instance.handleDayDetailClose).not.toHaveBeenCalled();
        expect(navigation.navigate).not.toHaveBeenCalled();
    });
});
