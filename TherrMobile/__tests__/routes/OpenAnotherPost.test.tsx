import 'react-native';
import React from 'react';
import { Keyboard } from 'react-native';
import renderer, { act } from 'react-test-renderer';
import { Freeze } from 'react-freeze';
import { Provider } from 'react-redux';
import {
    NavigationContainer, StackRouter, createNavigationContainerRef, createNavigatorFactory, useNavigationBuilder,
} from '@react-navigation/native';
import {
    it, describe, beforeEach, afterEach, expect, jest,
} from '@jest/globals';

/**
 * Tapping a push or link about another moment, event, space or thought while one is open (#3752).
 * `navigate` only swaps the params of the screen on top, so the screens run on the real stack router.
 */

jest.mock('react-native-actions-sheet', () => ({ SheetManager: { show: jest.fn() } }));
jest.mock('react-native-youtube-iframe', () => 'YoutubePlayer');
jest.mock('@react-native-firebase/analytics', () => ({ getAnalytics: jest.fn(), logEvent: jest.fn(() => Promise.resolve()) }));
jest.mock('@notifee/react-native', () => ({
    __esModule: true, default: {}, AndroidImportance: {}, AndroidVisibility: {},
}));
jest.mock('../../main/utilities/requestOSPermissions', () => ({ isLocationPermissionGranted: jest.fn() }));
jest.mock('../../main/utilities/requestLocationServiceActivation', () => jest.fn());
jest.mock('../../main/utilities/toasts', () => ({ showToast: { error: jest.fn(), success: jest.fn(), warn: jest.fn() } }));
// What the screens draw is not under test, only which item they are on
jest.mock('../../main/components/UserContent/AreaDisplay', () => 'AreaDisplay');
jest.mock('../../main/components/UserContent/ThoughtDisplay', () => 'ThoughtDisplay');
jest.mock('../../main/components/Modals/ConfirmModal', () => 'ConfirmModal');
jest.mock('../../main/components/Modals/RepostModal', () => 'RepostModal');
jest.mock('../../main/components/Modals/SuggestEditModal', () => 'SuggestEditModal');
jest.mock('../../main/components/BaseStatusBar', () => 'BaseStatusBar');
jest.mock('../../main/components/TherrIcon', () => 'TherrIcon');

import { SheetManager } from 'react-native-actions-sheet';
import { PaperProvider, TextInput } from 'react-native-paper';
import { ContentActions, MapActions } from 'therr-react/redux/actions';
import { showToast } from '../../main/utilities/toasts';
import { AccessLevels } from 'therr-js-utilities/constants';
import { MapsService, ReactionsService } from 'therr-react/services';
import UsersActions from '../../main/redux/actions/UsersActions';
import ConnectedViewEvent, { ViewEvent } from '../../main/routes/ViewEvent';
import ConnectedViewMoment, { ViewMoment } from '../../main/routes/ViewMoment';
import ConnectedViewSpace, { ViewSpace } from '../../main/routes/ViewSpace';
import ConnectedViewThought, { ViewThought } from '../../main/routes/ViewThought';

const state = {
    content: { media: {} },
    location: { settings: {}, permissions: {} },
    map: {},
    reactions: {},
    user: {
        isAuthenticated: true,
        details: { id: 'me', userName: 'me', accessLevels: [AccessLevels.EMAIL_VERIFIED] },
        settings: { locale: 'en-us', mobileThemeName: 'light' },
    },
};

/** What the header of the screen on top reads */
let title: string | undefined;

const Empty = () => null;
const StackNavigator = (props: any) => {
    const { state: navState, descriptors, NavigationContent } = useNavigationBuilder(StackRouter, props);
    title = descriptors[navState.routes[navState.index].key].options.title;
    return <NavigationContent>{navState.routes.map((route: any) => descriptors[route.key].render())}</NavigationContent>;
};
const Stack: any = createNavigatorFactory(StackNavigator as any)();

let tree: any;

const open = async (name: string, Screen: any, params: any) => {
    const ref: any = createNavigationContainerRef();
    const store: any = {
        getState: () => state,
        subscribe: () => () => undefined,
        dispatch: (action: any) => (typeof action === 'function' ? action(store.dispatch, store.getState) : action),
    };
    await act(async () => {
        tree = renderer.create(
            <Provider store={store}>
                <PaperProvider>
                    <NavigationContainer ref={ref}>
                        <Stack.Navigator>
                            <Stack.Screen name="Map" component={Empty} />
                            <Stack.Screen name="ViewUser" component={Empty} />
                            <Stack.Screen name="Areas" component={Empty} />
                            <Stack.Screen name={name} component={Screen} />
                        </Stack.Navigator>
                    </NavigationContainer>
                </PaperProvider>
            </Provider>
        );
    });
    await act(async () => { ref.navigate(name, params); });
    return ref;
};

/** Requests left open, by item id, so a test decides which answer arrives when */
const pending = () => {
    const answers: any = {};
    const request = (id: any) => new Promise((resolve, reject) => { answers[id] = { resolve, reject }; });
    return { answers, request };
};
const thunk = (request: (...args: any[]) => any) => ((...args: any[]) => () => request(...args)) as any;

let details: ReturnType<typeof pending>;
let deletes: ReturnType<typeof pending>;
const react = jest.fn(() => Promise.resolve());

beforeEach(() => {
    details = pending();
    deletes = pending();
    react.mockClear();
    (SheetManager.show as any).mockClear();
    const remove = thunk(({ ids }: any) => deletes.request(ids[0]));
    ['Moment', 'Event', 'Space'].forEach((kind) => {
        jest.spyOn(MapActions as any, `get${kind}Details`).mockImplementation(thunk(details.request));
        jest.spyOn(MapActions as any, `delete${kind}`).mockImplementation(remove);
        jest.spyOn(ContentActions as any, `createOrUpdate${kind}Reaction`).mockImplementation(thunk(react));
    });
    jest.spyOn(UsersActions as any, 'getThoughtDetails').mockImplementation(thunk(details.request));
    jest.spyOn(UsersActions as any, 'deleteThought').mockImplementation(remove);
    jest.spyOn(ContentActions as any, 'createOrUpdateThoughtReaction').mockImplementation(thunk(react));
    jest.spyOn(ReactionsService, 'getEventReactions').mockResolvedValue({ data: {} } as any);
    jest.spyOn(MapsService, 'getSpaceMoments').mockResolvedValue({ data: {} } as any);
    jest.spyOn(MapsService, 'getSpacePairings').mockResolvedValue({ data: {} } as any);
});

afterEach(async () => {
    await act(async () => { tree.unmount(); });
    jest.restoreAllMocks();
});

const kinds: any[] = [
    { kind: 'moment', name: 'ViewMoment', Connected: ConnectedViewMoment, Screen: ViewMoment, hasTitle: true },
    { kind: 'event', name: 'ViewEvent', Connected: ConnectedViewEvent, Screen: ViewEvent, hasTitle: true },
    { kind: 'space', name: 'ViewSpace', Connected: ConnectedViewSpace, Screen: ViewSpace, hasTitle: true },
    { kind: 'thought', name: 'ViewThought', Connected: ConnectedViewThought, Screen: ViewThought, hasTitle: false },
];

describe.each(kinds)('a push about another $kind', ({
    kind, name, Connected, Screen, hasTitle,
}) => {
    const params = (id: string) => ({ [kind]: { id, fromUserId: 'me' }, isMyContent: true, previousView: 'Map' });
    const answer = (id: string) => act(async () => {
        details.answers[id].resolve({ [kind]: { id, fromUserId: 'me', message: `about ${id}`, notificationMsg: `Title ${id}` } });
    });
    const shown = () => {
        const display = tree.root.findAllByType(kind === 'thought' ? 'ThoughtDisplay' : 'AreaDisplay')[0];
        return display.props[kind === 'thought' ? 'thought' : 'area'];
    };
    const confirmDelete = () => act(async () => { tree.root.findByType('ConfirmModal').props.onConfirm(); });

    it('shows the new one, with its own details', async () => {
        const ref = await open(name, Connected, params('a'));
        await answer('a');
        expect(shown()).toEqual(expect.objectContaining({ id: 'a', message: 'about a' }));

        await act(async () => { ref.navigate(name, params('b')); });
        expect(shown().id).toBe('b');
        expect(shown().message).toBeUndefined();

        await answer('b');
        expect(shown()).toEqual(expect.objectContaining({ id: 'b', message: 'about b' }));
        if (hasTitle) {
            expect(title).toBe('Title b');
        }
    });

    it('ignores a late answer for the first one', async () => {
        const ref = await open(name, Connected, params('a'));
        await act(async () => { ref.navigate(name, params('b')); });
        await answer('b');
        const titleOfB = title;
        await answer('a');

        expect(title).toBe(titleOfB);
        expect(shown()).toEqual(expect.objectContaining({ id: 'b', message: 'about b' }));
    });

    it('stays on the new one when deleting the first one finishes late', async () => {
        const ref = await open(name, Connected, params('a'));
        await answer('a');
        await confirmDelete();
        await act(async () => { ref.navigate(name, params('b')); });
        await act(async () => { deletes.answers.a.resolve(); });

        expect(ref.getCurrentRoute().name).toBe(name);
        expect(ref.getCurrentRoute().params[kind].id).toBe('b');
    });

    it('still leaves the screen once the item on it is deleted', async () => {
        const ref = await open(name, Connected, params('a'));
        await answer('a');
        await confirmDelete();
        await act(async () => { deletes.answers.a.resolve(); });

        expect(ref.getCurrentRoute().name).not.toBe(name);
    });

    it('reacts to the first one from a sheet left open, without going back to it', async () => {
        const ref = await open(name, Connected, params('a'));
        await answer('a');
        const display = tree.root.findAllByType(kind === 'thought' ? 'ThoughtDisplay' : 'AreaDisplay')[0];
        const toggle = display.props.toggleAreaOptions || display.props.toggleThoughtOptions;
        await act(async () => { toggle(shown()); });
        const { onSelect } = (SheetManager.show as any).mock.calls[0][1].payload;

        await act(async () => { ref.navigate(name, params('b')); });
        await act(async () => { onSelect('like'); });

        expect(react.mock.calls.map(([id]: any) => id)).toEqual(['a']);
        expect(ref.getCurrentRoute().params[kind].id).toBe('b');
    });

    it('does not start over when the push is about the one already on screen', async () => {
        const ref = await open(name, Connected, params('a'));
        await answer('a');
        const before = tree.root.findByType(Screen);
        await act(async () => { ref.navigate(name, params('a')); });

        expect(tree.root.findByType(Screen)).toBe(before);
        expect(shown().message).toBe('about a');
    });
});

describe('a moment frozen behind two other screens', () => {
    const navigation: any = {
        setOptions: jest.fn(),
        navigate: jest.fn(),
        setParams: jest.fn(),
        addListener: () => () => undefined,
    };
    const props: any = {
        navigation,
        route: { params: { moment: { id: 'a', fromUserId: 'me' }, isMyContent: true } },
        user: state.user,
        content: state.content,
        getMomentDetails: () => details.request('a'),
        deleteMoment: () => deletes.request('a'),
        createOrUpdateMomentReaction: react,
    };
    const screen = (isFrozen: boolean) => (
        <PaperProvider><Freeze freeze={isFrozen}><ViewMoment {...props} /></Freeze></PaperProvider>
    );
    const setFrozen = (isFrozen: boolean) => act(async () => { tree.update(screen(isFrozen)); });

    beforeEach(async () => {
        navigation.navigate.mockClear();
        navigation.setOptions.mockClear();
        await act(async () => { tree = renderer.create(screen(false)); });
    });

    it('still names itself and deletes after coming back', async () => {
        await setFrozen(true);
        await setFrozen(false);
        await act(async () => { details.answers.a.resolve({ moment: { id: 'a', notificationMsg: 'Title a' } }); });
        expect(navigation.setOptions).toHaveBeenLastCalledWith({ title: 'Title a' });

        await act(async () => { tree.root.findByType('ConfirmModal').props.onConfirm(); });
        await act(async () => { deletes.answers.a.resolve(); });
        expect(navigation.navigate).toHaveBeenCalledWith('Map', { shouldShowPreview: false });
    });
});

describe('a thought that fails to load after another was opened', () => {
    it('shows no error over the new one', async () => {
        (showToast.error as any).mockClear();
        const ref = await open('ViewThought', ConnectedViewThought, { thought: { id: 'a' } });
        await act(async () => { ref.navigate('ViewThought', { thought: { id: 'b' } }); });
        await act(async () => { details.answers.a.reject(new Error('offline')); });
        expect(showToast.error).not.toHaveBeenCalled();

        await act(async () => { details.answers.b.reject(new Error('offline')); });
        expect(showToast.error).toHaveBeenCalledTimes(1);
    });
});

describe('an unsent reply', () => {
    const replyInput = () => tree.root.findByType(TextInput);

    it('stays behind when a push opens another thought', async () => {
        const ref = await open('ViewThought', ConnectedViewThought, { thought: { id: 'a' } });
        await act(async () => { replyInput().props.onChangeText('for a only'); });
        expect(replyInput().props.value).toBe('for a only');

        await act(async () => { ref.navigate('ViewThought', { thought: { id: 'b' } }); });

        expect(replyInput().props.value).toBe('');
    });

    describe('once sent', () => {
        let replies: ReturnType<typeof pending>;
        const type = (text: string) => act(async () => { replyInput().props.onChangeText(text); });
        const send = () => act(async () => { replyInput().props.right.props.onPress(); });

        beforeEach(async () => {
            replies = pending();
            (showToast.error as any).mockClear();
            jest.spyOn(UsersActions as any, 'createThought').mockImplementation(thunk(({ parentId }: any) => replies.request(parentId)));
        });

        it('leaves the box empty when it was saved', async () => {
            await open('ViewThought', ConnectedViewThought, { thought: { id: 'a' } });
            await type('hello');
            await send();
            await act(async () => { replies.answers.a.resolve({ id: 'r', message: 'hello' }); });

            expect(replyInput().props.value).toBe('');
            expect(showToast.error).not.toHaveBeenCalled();
        });

        it('keeps what was typed while it was on its way', async () => {
            await open('ViewThought', ConnectedViewThought, { thought: { id: 'a' } });
            await type('hello');
            await send();
            await type('hello again');
            await act(async () => { replies.answers.a.resolve({ id: 'r', message: 'hello' }); });

            expect(replyInput().props.value).toBe('hello again');
            expect(replyInput().props.right.props.disabled).toBe(false);
        });

        it('stays in the box, with an error, when it was not (#3764)', async () => {
            await open('ViewThought', ConnectedViewThought, { thought: { id: 'a' } });
            const closeKeyboard = jest.spyOn(Keyboard, 'dismiss');
            await type('hello');
            await send();
            await act(async () => { replies.answers.a.reject(new Error('Network Error')); });

            expect(closeKeyboard).toHaveBeenCalledTimes(1); // it would cover the toast on Android
            expect(replyInput().props.value).toBe('hello');
            expect(replyInput().props.right.props.disabled).toBe(false);
            expect((showToast.error as any).mock.calls[0][0].text2).toBe('Your reply wasn\'t sent. Please try again.');
        });

        describe('and refused as a duplicate', () => {
            const saved = { id: 'r', message: 'hello', fromUserId: 'me', createdAt: '2026-12-25T00:00:00Z' };
            const duplicate = { statusCode: 400, errorCode: 'DuplicatePost', message: 'Duplicate posts are not allowed' };
            const sendAgain = async (thought: any, onReload: () => void) => {
                await open('ViewThought', ConnectedViewThought, { thought: { id: 'a', ...thought } });
                await type('hello');
                await send();
                await act(async () => { replies.answers.a.reject(duplicate); });
                await act(async () => { onReload(); });
            };

            it('shows the reply when the first answer was lost (#3768)', async () => {
                await sendAgain({}, () => details.answers.a.resolve({ thought: { id: 'a', replies: [saved] } }));

                expect(replyInput().props.value).toBe('');
                expect(showToast.error).not.toHaveBeenCalled();
                expect(tree.root.findAllByType('ThoughtDisplay').filter((n: any) => n.props.thought?.id === 'r')).toHaveLength(1);
            });

            it('keeps the text and says why when the same reply is already on screen', async () => {
                await sendAgain({ replies: [saved] }, () => undefined);

                expect(replyInput().props.value).toBe('hello');
                expect((showToast.error as any).mock.calls[0][0].text2).toBe(duplicate.message);
            });

            it('keeps the text and says why when the reply can\'t be found', async () => {
                await sendAgain({}, () => details.answers.a.reject(new Error('offline')));

                expect(replyInput().props.value).toBe('hello');
                expect(replyInput().props.right.props.disabled).toBe(false);
                expect(showToast.error).toHaveBeenCalled();
            });
        });

        it('still reports the failure after another thought was opened', async () => {
            const ref = await open('ViewThought', ConnectedViewThought, { thought: { id: 'a' } });
            await type('hello');
            await send();
            await act(async () => { ref.navigate('ViewThought', { thought: { id: 'b' } }); });
            await type('for b');
            const closeKeyboard = jest.spyOn(Keyboard, 'dismiss');
            await act(async () => { replies.answers.a.reject(new Error('Network Error')); });

            expect(showToast.error).toHaveBeenCalledTimes(1);
            expect(closeKeyboard).not.toHaveBeenCalled();
            expect(replyInput().props.value).toBe('for b');
        });
    });
});
