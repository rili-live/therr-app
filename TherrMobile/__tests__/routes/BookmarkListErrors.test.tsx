import { Alert } from 'react-native';
import React from 'react';

// Note: test renderer must be required after react-native.
import renderer, { act } from 'react-test-renderer';

// Note: import explicitly to use the types shipped with jest.
import { it, describe, beforeEach, expect } from '@jest/globals';

const mockDispatch = jest.fn();

jest.mock('therr-react/redux/actions', () => ({
    ContentActions: {
        createUserList: () => 'create',
        fetchUserLists: () => 'fetch',
        getListsForSpace: () => 'listsForSpace',
    },
}));
jest.mock('react-redux', () => ({
    connect: () => (component: any) => component,
    useDispatch: () => mockDispatch,
    useSelector: (selector: any) => selector({ content: { userLists: [] } }),
}));
jest.mock('react-native-actions-sheet', () => ({ SheetManager: { hide: jest.fn() } }));
jest.mock('react-native-vector-icons/MaterialIcons', () => 'MaterialIcon');
jest.mock('../../main/components/ActionSheet/BaseActionSheet', () => 'ActionSheet');
jest.mock('../../main/components/BaseButton', () => ({ Button: 'Button' }));
jest.mock('../../main/components/BaseStatusBar', () => 'BaseStatusBar');
jest.mock('../../main/utilities/postViewHelpers', () => ({ navToViewContent: jest.fn() }));

import ListPickerSheet from '../../main/components/ActionSheet/ListPickerSheet';
import BookmarkListDetail from '../../main/routes/Areas/BookmarkListDetail';
import translator from '../../main/utilities/translator';
import es from '../../main/locales/es/dictionary.json';

const copy = (es as any).pages.bookmarks.lists;
const translate = (key: string, params?: any) => translator('es', key, params);

// The response interceptor rejects with the response body, never an axios error (#3637). The
// list messages are English only, so none of them may reach the dialog.
describe('bookmark list errors', () => {
    let alertSpy: any;

    beforeEach(() => {
        jest.clearAllMocks();
        alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
        jest.spyOn(console, 'warn').mockImplementation(() => {});
    });

    const pressButton = async (component: renderer.ReactTestRenderer, title: string) => {
        await act(async () => {
            component.root.findAll((node) => (node.type as any) === 'Button' && node.props.title === title)[0].props.onPress();
        });
    };

    it.each([
        ['the name is taken', { statusCode: 409, message: 'A list with that name already exists' }, copy.nameTakenBody],
        ['the request fails', { statusCode: 400, message: 'List name is required' }, copy.createFailedBody],
        ['offline', new Error('Network Error'), copy.createFailedBody],
    ])('creating a list says so when %s', async (_label, error, expected) => {
        mockDispatch.mockImplementation((action) => (action === 'create' ? Promise.reject(error) : Promise.resolve({ lists: [] })));
        let component: renderer.ReactTestRenderer;
        await act(async () => {
            component = renderer.create(
                <ListPickerSheet {...{ sheetId: 'list-picker-sheet', payload: { spaceId: 'space-1', translate, themeForms: {} } } as any} />,
            );
        });
        await pressButton(component!, copy.newList);
        await act(async () => {
            component!.root.findAllByProps({ placeholder: copy.newListPlaceholder })[0].props.onChangeText('Cafés');
        });
        await pressButton(component!, copy.createList);

        expect(alertSpy).toHaveBeenCalledWith(copy.createFailedTitle, expected);
        act(() => component.unmount());
    });

    it.each([
        ['its share link is taken', {
            statusCode: 409,
            message: 'Another public list of yours would share the same link. Rename one of them first.',
        }, copy.publicLinkTakenBody],
        ['the list is gone', { statusCode: 404, message: 'List not found' }, copy.publicToggleErrorBody],
        ['offline', new Error('Network Error'), copy.publicToggleErrorBody],
    ])('making a list public says so when %s', async (_label, error, expected) => {
        const list = { id: 'list-1', name: 'Cafés', userId: 'me' };
        const Screen = BookmarkListDetail as any;
        let component: renderer.ReactTestRenderer;
        await act(async () => {
            component = renderer.create(
                <Screen
                    navigation={{ setOptions: jest.fn() }}
                    route={{ params: { listId: 'list-1' } }}
                    user={{ details: { id: 'me' }, settings: { locale: 'es' } }}
                    content={{ activeUserList: list }}
                    fetchUserList={() => Promise.resolve()}
                    updateUserList={() => Promise.reject(error)}
                />,
            );
        });
        await act(async () => {
            component!.root.findByType(Screen).instance.handleTogglePublic(true);
        });

        expect(alertSpy).toHaveBeenCalledWith(copy.publicToggleErrorTitle, expected);
        act(() => component.unmount());
    });
});
