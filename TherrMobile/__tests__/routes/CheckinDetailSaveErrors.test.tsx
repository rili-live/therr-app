import 'react-native';
import React from 'react';
import { Text } from 'react-native';

// Note: test renderer must be required after react-native.
import renderer, { act } from 'react-test-renderer';

import {
    it, describe, beforeEach, afterEach, expect, jest,
} from '@jest/globals';

/**
 * Saving a check-in with a photo is two requests. When the second one failed without a message
 * of its own, the screen blamed the photo, which had uploaded (#3819).
 */

jest.mock('react-native-keyboard-controller', () => {
    const { View } = jest.requireActual('react-native') as any;
    return { KeyboardAwareScrollView: View, KeyboardStickyView: View };
});

jest.mock('react-native-safe-area-context', () => {
    const { View } = jest.requireActual('react-native') as any;
    return { SafeAreaView: View, useSafeAreaInsets: () => ({ bottom: 0 }) };
});

jest.mock('therr-react/redux/actions', () => ({ HabitActions: {} }));

jest.mock('therr-react/services', () => ({
    HabitCheckinsService: { getTodayCheckins: () => Promise.resolve({ data: [] }) },
}));

const mockUpload: any = jest.fn();
jest.mock('../../main/utilities/checkinProofUpload', () => ({
    __esModule: true,
    default: (...args: any[]) => mockUpload(...args),
}));

const mockToastError: any = jest.fn();
jest.mock('../../main/utilities/toasts', () => ({
    __esModule: true,
    showToast: { error: (...args: any[]) => mockToastError(...args), success: jest.fn() },
}));

jest.mock('../../main/utilities/translator', () => ({
    __esModule: true,
    default: (_locale: string, key: string) => key,
}));

jest.mock('../../main/utilities/analyticsEvents', () => ({
    isFirstCompletionResponse: () => false,
    logAppEvent: jest.fn(),
}));

jest.mock('../../main/utilities/habitCheckinMoments', () => ({ onHabitCheckinCompleted: jest.fn() }));

jest.mock('../../main/components/BaseStatusBar', () => ({ __esModule: true, default: () => null }));

let mockDraftChange: any;
jest.mock('../../main/components/Habits/CheckinDetailForm', () => ({
    __esModule: true,
    default: ({ onChange }: any) => {
        mockDraftChange = onChange;
        return null;
    },
}));

import { CheckinDetail } from '../../main/routes/Habits/CheckinDetail';

const UPLOAD_FAILED = 'pages.habits.checkinProof.uploadFailed';
const CHECKIN_FAILED = 'pages.habits.checkinError';
const photo = { path: '/tmp/proof.jpg', mime: 'image/jpeg', size: 1234 };
const media = { path: 'content/proof.jpg', type: 'image', fileSizeBytes: 1234 };

const createCheckin: any = jest.fn();
const goBack: any = jest.fn();
let component: renderer.ReactTestRenderer;

const save = async (draft: any = {}) => {
    mockDraftChange({
        notes: 'Ran 5k', image: photo, sharePublicly: false, ...draft,
    });
    let button: any = component.root.findAllByType(Text)
        .find((text) => text.props.children === 'pages.habits.checkinProof.save');
    while (button && typeof button.props.onPress !== 'function') {
        button = button.parent;
    }
    await act(async () => {
        button.props.onPress();
        await new Promise((resolve) => setImmediate(resolve));
    });
};

const shownError = () => mockToastError.mock.calls.map(([toast]: any[]) => toast.text2);

describe('CheckinDetail — the message when a save fails', () => {
    beforeEach(async () => {
        jest.clearAllMocks();
        mockUpload.mockResolvedValue(media);
        createCheckin.mockResolvedValue({ id: 'checkin' });
        await act(async () => {
            component = renderer.create(
                <CheckinDetail
                    navigation={{ setOptions: jest.fn(), goBack }}
                    route={{ params: { habitGoalId: 'goal' } }}
                    user={{ details: { id: 'me' }, settings: {} } as any}
                    habits={{ todayCheckins: [] } as any}
                    createCheckin={createCheckin}
                    shareCheckin={jest.fn()}
                    getActiveStreaks={() => Promise.resolve()}
                />,
            );
        });
    });

    afterEach(() => {
        act(() => component.unmount());
    });

    it.each([
        ['times out or loses its connection', new Error('timeout of 25000ms exceeded')],
        ['gets a server error', { statusCode: 500, message: 'SQL:HABIT_CHECKINS_ROUTES:ERROR' }],
    ])('names the check-in when the photo uploaded and the save %s', async (_case, error) => {
        createCheckin.mockRejectedValue(error);
        await save();

        expect(createCheckin).toHaveBeenCalledWith(expect.objectContaining({ proofMedias: [media] }));
        expect(shownError()).toEqual([CHECKIN_FAILED]);
        expect(goBack).not.toHaveBeenCalled();
    });

    it('names the photo when the upload fails, and does not save the check-in', async () => {
        mockUpload.mockRejectedValue(new Error('Network Error'));
        await save();

        expect(shownError()).toEqual([UPLOAD_FAILED]);
        expect(createCheckin).not.toHaveBeenCalled();
    });

    it('names the photo again when a retry fails at the upload', async () => {
        createCheckin.mockRejectedValue(new Error('Network Error'));
        await save();
        mockUpload.mockRejectedValue(new Error('Network Error'));
        await save();

        expect(shownError()).toEqual([CHECKIN_FAILED, UPLOAD_FAILED]);
    });

    it('names the check-in when there was no photo', async () => {
        createCheckin.mockRejectedValue(new Error('Network Error'));
        await save({ image: null });

        expect(mockUpload).not.toHaveBeenCalled();
        expect(shownError()).toEqual([CHECKIN_FAILED]);
    });

    it('shows the reason the server gives', async () => {
        createCheckin.mockRejectedValue({ statusCode: 400, message: 'You can only check in for today.' });
        await save();

        expect(shownError()).toEqual(['You can only check in for today.']);
    });
});
