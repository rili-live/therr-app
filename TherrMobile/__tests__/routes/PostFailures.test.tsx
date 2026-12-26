import 'react-native';
import {
    it, describe, beforeEach, afterEach, expect, jest,
} from '@jest/globals';

/**
 * A moment, event or thought that can't be posted (#3764). The form has to say so, keep what the
 * person wrote, and let them press Post again. A failed photo upload used to leave for the map, and
 * one that storage refused was posted as a broken image (#3767).
 */

jest.mock('react-native-actions-sheet', () => ({ SheetManager: { show: jest.fn() } }));
jest.mock('react-native-youtube-iframe', () => 'YoutubePlayer');
jest.mock('react-native-blob-util', () => ({
    __esModule: true,
    default: { fetch: jest.fn(), wrap: (path: string) => path },
}));
jest.mock('@notifee/react-native', () => ({
    __esModule: true, default: {}, AndroidImportance: {}, AndroidVisibility: {},
}));
jest.mock('@react-native-firebase/analytics', () => ({ getAnalytics: jest.fn(), logEvent: jest.fn(() => Promise.resolve()) }));
jest.mock('../../main/utilities/pushNotifications', () => ({
    sendForegroundNotification: jest.fn(), sendTriggerNotification: jest.fn(),
}));
jest.mock('../../main/utilities/permissionsOrchestrator', () => ({ __esModule: true, default: { requestIfAppropriate: jest.fn() } }));
jest.mock('../../main/utilities/pickImage', () => ({ __esModule: true, default: jest.fn() }));
jest.mock('../../main/utilities/toasts', () => ({ showToast: { error: jest.fn(), success: jest.fn(), warn: jest.fn() } }));

import RNFB from 'react-native-blob-util';
import { ErrorCodes } from 'therr-js-utilities/constants';
import { MapsService } from 'therr-react/services';
import { showToast } from '../../main/utilities/toasts';
import translator from '../../main/utilities/translator';
import { EditMoment } from '../../main/routes/EditMoment';
import { EditThought } from '../../main/routes/EditThought';
import { EditEvent } from '../../main/routes/Events/EditEvent';
import { EditSpace } from '../../main/routes/EditSpace';
import EditGroup from '../../main/routes/Groups/EditGroup';

const photo = { path: '/tmp/photo.jpeg', mime: 'image/jpeg', size: 10 };
const user = { details: { id: 'me' }, settings: { locale: 'en-us', mobileThemeName: 'light' } };

/** The form's own logic, without drawing it */
const buildForm = (Form: any, send: any, params: any = {}, inputs: any = {}) => {
    const navigation: any = {
        navigate: jest.fn(), reset: jest.fn(), goBack: jest.fn(), setOptions: jest.fn(), addListener: () => () => undefined,
    };
    const form = new Form({
        navigation,
        user,
        content: { media: {} },
        map: {},
        route: { params: { latitude: 1, longitude: 1, nearbySpaces: [], ...params } },
        createMoment: send,
        createEvent: send,
        createThought: send,
        createSpace: send,
        createForum: send,
        forums: {},
    });
    form.setState = (changes: any) => { form.state = { ...form.state, ...changes }; };
    form.scrollViewRef = { scrollToEnd: jest.fn() };
    form.state.inputs = {
        ...form.state.inputs, message: 'what I wrote', notificationMsg: 'my title', ...inputs,
    };
    return { form, navigation };
};
const settle = () => new Promise((resolve) => { setImmediate(resolve); });

const eventInputs = {
    groupId: 'g',
    addressReadable: 'here',
    addressLatitude: 1,
    addressLongitude: 1,
    scheduleStartAt: new Date(2027, 0, 1),
    scheduleStopAt: new Date(2027, 0, 2),
};
const kinds: any[] = [
    { kind: 'moment', Form: EditMoment, inputs: {}, event: {} },
    { kind: 'event', Form: EditEvent, inputs: eventInputs, event: {} },
    { kind: 'thought', Form: EditThought, inputs: {}, event: { preventDefault: () => undefined } },
];

beforeEach(() => {
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    (showToast.error as any).mockClear();
    (RNFB.fetch as any).mockReset();
});

afterEach(() => {
    jest.restoreAllMocks();
});

describe.each(kinds)('a $kind the server did not accept', ({ Form, inputs, event }) => {
    it('says so, and can be sent again as it is', async () => {
        const send: any = jest.fn(() => Promise.reject(new Error('Network Error')));
        const { form, navigation } = buildForm(Form, send, {}, inputs);
        form.onSubmit(event);
        expect(form.isFormDisabled()).toBe(true);
        await settle();

        expect(!!form.state.errorMsg || (showToast.error as any).mock.calls.length > 0).toBe(true);
        expect(form.isFormDisabled()).toBe(false);
        expect(form.state.inputs.message).toBe('what I wrote');
        expect(navigation.navigate).not.toHaveBeenCalled();

        form.onSubmit(event);
        expect(form.state.errorMsg).toBe('');
        await settle();
        expect(send).toHaveBeenCalledTimes(2);
    });
});

const photoKinds: any[] = [
    ...kinds.slice(0, 2),
    { kind: 'space', Form: EditSpace, inputs: { category: 'c', addressReadable: 'here' }, event: {}, submit: 'onSubmitWithIncentives' },
    {
        kind: 'group',
        Form: (EditGroup as any).WrappedComponent,
        inputs: { title: 'Book club', description: 'Thursdays' },
        event: {},
        hasNoInlineError: true,
    },
];

describe.each(photoKinds)('a $kind whose photo does not upload', ({
    Form, inputs, event, submit = 'onSubmit', hasNoInlineError,
}) => {
    const signedUrl = (data: any) => {
        jest.spyOn(MapsService, 'getSignedUrlPublicBucket').mockResolvedValue({ data } as any);
        jest.spyOn(MapsService, 'getSignedUrlPrivateBucket').mockResolvedValue({ data } as any);
    };
    const expectKept = (form: any, navigation: any, send: any) => {
        expect(send).not.toHaveBeenCalled();
        expect(navigation.navigate).not.toHaveBeenCalled();
        expect(showToast.error).toHaveBeenCalledTimes(1);
        expect((showToast.error as any).mock.calls[0][0].text2).toBe('Your image could not be uploaded. Please try again.');
        if (!hasNoInlineError) {
            expect(form.state.errorMsg).toBe('Your image could not be uploaded. Please try again.');
        }
        expect(form.state.selectedImage).toEqual(photo);
        expect(form.isFormDisabled()).toBe(false);
    };

    it('keeps the form open when the upload fails', async () => {
        signedUrl({ url: ['https://bucket'], path: 'p' });
        (RNFB.fetch as any).mockReturnValue(Promise.reject(new Error('timeout')));
        const send = jest.fn();
        const { form, navigation } = buildForm(Form, send, { imageDetails: photo }, inputs);
        form.state.selectedImage = photo;
        form.state.isBusinessAccount = true; // only the space form reads it
        form[submit](event);
        await settle();

        expectKept(form, navigation, send);
    });

    it('keeps the form open when storage refuses the photo (#3767)', async () => {
        signedUrl({ url: ['https://bucket'], path: 'p' });
        (RNFB.fetch as any).mockReturnValue(Promise.resolve({ info: () => ({ status: 403 }) }));
        const send = jest.fn();
        const { form, navigation } = buildForm(Form, send, { imageDetails: photo }, inputs);
        form.state.selectedImage = photo;
        form.state.isBusinessAccount = true; // only the space form reads it
        form[submit](event);
        await settle();

        expectKept(form, navigation, send);
    });

    it('is posted with its photo when storage accepts it', async () => {
        signedUrl({ url: ['https://bucket'], path: 'p' });
        (RNFB.fetch as any).mockReturnValue(Promise.resolve({ info: () => ({ status: 200 }) }));
        const send: any = jest.fn(() => new Promise(() => undefined));
        const { form } = buildForm(Form, send, { imageDetails: photo }, inputs);
        form.state.selectedImage = photo;
        form.state.isBusinessAccount = true; // only the space form reads it
        form[submit](event);
        await settle();

        expect(send.mock.calls[0][0].medias).toEqual([expect.objectContaining({ path: 'p', type: expect.any(String) })]);
        expect(showToast.error).not.toHaveBeenCalled();
    });

    it('keeps the form open offline, when there is no address to upload to', async () => {
        signedUrl({});
        const send = jest.fn();
        const { form, navigation } = buildForm(Form, send, { imageDetails: photo }, inputs);
        form.state.selectedImage = photo;
        form.state.isBusinessAccount = true; // only the space form reads it
        form[submit](event);
        await settle();

        expect(RNFB.fetch).not.toHaveBeenCalled();
        expectKept(form, navigation, send);
    });
});

describe('a group the server did not accept', () => {
    it('says so when the connection is lost', async () => {
        const send: any = jest.fn(() => Promise.reject(new Error('Network Error')));
        const { form } = buildForm((EditGroup as any).WrappedComponent, send, {}, { title: 'Book club', description: 'Thursdays' });
        form.onSubmit({});
        await settle();

        expect(showToast.error).toHaveBeenCalledTimes(1);
        expect(form.isFormDisabled()).toBe(false);
    });

    it.each([
        ['en-us', 'Duplicate post'],
        ['es', 'Publicación duplicada'],
        ['fr-ca', 'Publication en double'],
    ])('says in words that the group already exists (%s)', async (locale, text) => {
        // Reachable by pressing Create again after an answer that got lost
        const send = jest.fn(() => Promise.reject({ statusCode: 400, errorCode: ErrorCodes.DUPLICATE_POST }));
        const { form } = buildForm((EditGroup as any).WrappedComponent, send, {}, { title: 'Book club', description: 'Thursdays' });
        form.translate = (key: string, params?: any) => translator(locale, key, params);
        form.onSubmit({});
        await settle();

        expect((showToast.error as any).mock.calls[0][0].text2).toBe(text);
    });
});

describe.each(kinds.slice(0, 2))('a $kind on its second step, while the draft is still being saved (#3768)', ({ Form, inputs }) => {
    const startDraft = () => {
        let answer: any = {};
        const send: any = jest.fn(() => new Promise((resolve, reject) => { answer = { resolve, reject }; }));
        const { form } = buildForm(Form, send, {}, inputs);
        form.onSubmitBaseDetails();
        return { form, send, getAnswer: () => answer };
    };

    it('waits for the draft before it can be posted, whatever is picked meanwhile', async () => {
        const { form, send, getAnswer } = startDraft();
        await settle();
        form.onInputChange('spaceId', 's');
        form.onSelectRating(5);
        form.onSubmit({});
        await settle();
        expect(form.isFormDisabled()).toBe(true);
        expect(send).toHaveBeenCalledTimes(1);

        getAnswer().resolve({ id: 'draft' });
        await settle();
        expect(form.isFormDisabled()).toBe(false);
        expect(form.state.areaId).toBe('draft');
    });

    it('can be posted after the draft failed', async () => {
        const { form, send, getAnswer } = startDraft();
        await settle();
        getAnswer().reject(new Error('Network Error'));
        await settle();
        expect(form.isFormDisabled()).toBe(false);

        form.onInputChange('spaceId', 's');
        form.onSubmit({});
        await settle();
        expect(send).toHaveBeenCalledTimes(2);
    });
});
