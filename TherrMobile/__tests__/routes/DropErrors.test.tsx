import 'react-native';
import React from 'react';

// Note: test renderer must be required after react-native.
import renderer, { act } from 'react-test-renderer';

// Note: import explicitly to use the types shipped with jest.
import { it, describe, beforeEach, expect } from '@jest/globals';

const mockGetById = jest.fn();
const mockOpen = jest.fn();
const mockCreate = jest.fn();
const mockShowToast = { success: jest.fn(), warn: jest.fn(), error: jest.fn() };

jest.mock('therr-react/services', () => ({
    DropsService: {
        getById: (...args: any[]) => mockGetById(...args),
        open: (...args: any[]) => mockOpen(...args),
        create: (...args: any[]) => mockCreate(...args),
    },
    UserConnectionsService: { search: () => Promise.resolve({ data: { results: [] } }) },
}));
jest.mock('react-redux', () => ({ connect: () => (component: any) => component }));
jest.mock('react-native-geolocation-service', () => ({
    __esModule: true,
    default: {
        getCurrentPosition: (onSuccess: any) => onSuccess({ coords: { latitude: 41.88, longitude: -87.63, accuracy: 5 } }),
    },
}));
jest.mock('react-native-image-crop-picker', () => ({ __esModule: true, default: {} }));
jest.mock('react-native-blob-util', () => ({ __esModule: true, default: {} }));
jest.mock('react-native-vector-icons/MaterialIcons', () => 'MaterialIcon');
jest.mock('../../main/components/BaseStatusBar', () => 'BaseStatusBar');
jest.mock('../../main/components/BaseButton', () => ({ Button: 'Button' }));
jest.mock('../../main/utilities/content', () => ({ signImageUrl: jest.fn() }));
jest.mock('../../main/utilities/getDirections', () => ({ __esModule: true, default: jest.fn() }));
jest.mock('../../main/utilities/toasts', () => ({
    showToast: {
        success: (...args: any[]) => mockShowToast.success(...args),
        warn: (...args: any[]) => mockShowToast.warn(...args),
        error: (...args: any[]) => mockShowToast.error(...args),
    },
}));

import { CreateDrop } from '../../main/routes/Drops/CreateDrop';
import { ViewDrop } from '../../main/routes/Drops/ViewDrop';
import es from '../../main/locales/es/dictionary.json';

const copy = es as any;
const user: any = { details: { id: 'me' }, settings: { locale: 'es', mobileThemeName: 'light' } };
const navigation = { setOptions: jest.fn(), replace: jest.fn(), navigate: jest.fn(), goBack: jest.fn() };
const lockedDrop = {
    id: 'drop-1', isSender: false, status: 'locked', latitude: 41.9, longitude: -87.6, fromUser: { id: 'ana', userName: 'ana' },
};

// The gateway's rate limiter, which answers in English whatever the locale.
const rateLimited = { statusCode: 429, errorCode: 'UnknownError', message: 'Too many requests, please try again later.' };

const press = async (component: renderer.ReactTestRenderer, title: string) => {
    await act(async () => {
        component.root.findAll((node) => (node.type as any) === 'Button' && node.props.title === title)[0].props.onPress();
    });
};

const openRejectedWith = async (error: any) => {
    mockOpen.mockRejectedValue(error);
    let component: renderer.ReactTestRenderer;
    await act(async () => {
        component = renderer.create(
            <ViewDrop navigation={navigation} route={{ params: { dropId: 'drop-1' } }} user={user} location={{}} />,
        );
    });
    await press(component!, copy.pages.viewDrop.buttons.open);
    expect(mockOpen).toHaveBeenCalledTimes(1);
};

const createRejectedWith = async (error: any) => {
    mockCreate.mockRejectedValue(error);
    let component: renderer.ReactTestRenderer;
    await act(async () => {
        component = renderer.create(
            <CreateDrop
                navigation={navigation}
                route={{ params: { recipient: { id: 'ana', userName: 'ana' } } }}
                user={user}
                location={{}}
            />,
        );
    });
    await act(async () => {
        component!.root.findAllByProps({ placeholder: copy.pages.createDrop.placeholders.message })[0].props.onChangeText('hola');
    });
    await press(component!, copy.pages.createDrop.buttons.submit);
    expect(mockCreate).toHaveBeenCalledTimes(1);
};

// The response interceptor rejects with the response body, never an axios error (#3637), so
// these reject with the bodies the server sends.
describe('drop errors', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        mockGetById.mockResolvedValue({ data: { drop: lockedDrop } });
    });

    describe('opening a drop', () => {
        it('says how far away it is', async () => {
            await openRejectedWith({
                statusCode: 403, errorCode: 'tooFar', distanceMeters: 1609.344, message: 'Aún no estás cerca.',
            });

            const toast = mockShowToast.warn.mock.calls[0][0] as any;
            expect(toast.text1).toBe(copy.pages.viewDrop.alerts.tooFarTitle);
            expect(toast.text2).toMatch(/^Estás a unos 1(\.0)? mi/);
            expect(mockShowToast.error).not.toHaveBeenCalled();
        });

        it('says it expired and loads it again', async () => {
            await openRejectedWith({ statusCode: 410, errorCode: 'expired', message: 'Este drop caducó.' });

            expect(mockShowToast.error).toHaveBeenCalledWith({
                text1: copy.pages.viewDrop.alerts.openFailedTitle,
                text2: 'Este drop caducó.',
            });
            expect(mockGetById).toHaveBeenCalledTimes(2);
        });

        it.each([
            ['offline', new Error('Network Error')],
            ['rate limited in English', rateLimited],
            ['a server failure', { statusCode: 500, errorCode: 'UnknownError', message: 'SQL:DROPS_ROUTES:ERROR' }],
        ])('shows the translated generic message when %s', async (_label, error) => {
            await openRejectedWith(error);

            expect(mockShowToast.error).toHaveBeenCalledWith({
                text1: copy.pages.viewDrop.alerts.openFailedTitle,
                text2: copy.alertMessages.backendErrorMessage,
            });
        });
    });

    describe('leaving a drop', () => {
        it('shows why the server refused', async () => {
            await createRejectedWith({ statusCode: 429, errorCode: 'NotPermitted', message: 'Has dejado muchos drops hoy.' });

            expect(mockShowToast.error).toHaveBeenCalledWith({
                text1: copy.pages.createDrop.alerts.errorTitle,
                text2: 'Has dejado muchos drops hoy.',
            });
        });

        it.each([
            ['offline', new Error('Network Error')],
            ['rate limited in English', rateLimited],
        ])('shows the translated generic message when %s', async (_label, error) => {
            await createRejectedWith(error);

            expect(mockShowToast.error).toHaveBeenCalledWith({
                text1: copy.pages.createDrop.alerts.errorTitle,
                text2: copy.alertMessages.backendErrorMessage,
            });
        });
    });
});
