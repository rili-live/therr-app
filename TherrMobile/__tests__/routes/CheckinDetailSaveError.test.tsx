import React from 'react';
import renderer, { act } from 'react-test-renderer';
import {
    it, describe, expect, jest, beforeEach, afterEach,
} from '@jest/globals';

/**
 * A check-in with a photo fails in two places: the photo upload, or the save after it. The message
 * has to name the one that failed (#3819), and saving again must not send a stored photo twice (#3820).
 */

const mockUpload = jest.fn<any>();
const mockToastError = jest.fn<any>();

jest.mock('therr-react/redux/actions', () => ({ HabitActions: {} }));
jest.mock('therr-react/services', () => ({
    HabitCheckinsService: { getTodayCheckins: () => Promise.resolve({ data: [] }) },
}));
jest.mock('react-native-keyboard-controller', () => ({
    KeyboardAwareScrollView: 'KeyboardAwareScrollView',
    KeyboardStickyView: 'KeyboardStickyView',
}));
jest.mock('react-native-safe-area-context', () => ({
    SafeAreaView: 'SafeAreaView',
    useSafeAreaInsets: () => ({
        top: 0, bottom: 0, left: 0, right: 0,
    }),
}));
jest.mock('../../main/components/BaseStatusBar', () => 'BaseStatusBar');
jest.mock('../../main/components/Habits/CheckinDetailForm', () => 'CheckinDetailForm');
jest.mock('../../main/utilities/checkinProofUpload', () => ({
    __esModule: true,
    default: (...args: any[]) => mockUpload(...args),
}));
jest.mock('../../main/utilities/analyticsEvents', () => ({ isFirstCompletionResponse: () => false, logAppEvent: jest.fn() }));
jest.mock('../../main/utilities/streakRepair', () => ({ rememberStreakBroken: jest.fn() }));
jest.mock('../../main/utilities/habitCheckinMoments', () => ({ onHabitCheckinCompleted: jest.fn() }));
jest.mock('../../main/utilities/toasts', () => ({
    showToast: { error: (...args: any[]) => mockToastError(...args), success: jest.fn() },
}));

import { CheckinDetail } from '../../main/routes/Habits/CheckinDetail';
import translator from '../../main/utilities/translator';

const UPLOAD_FAILED = translator('en-us', 'pages.habits.checkinProof.uploadFailed');
const SAVE_FAILED = translator('en-us', 'pages.habits.checkinError');
const photo = { path: 'file:///photo.jpg', mime: 'image/jpeg', size: 10 };

describe('a check-in detail that fails to save', () => {
    const createCheckin = jest.fn<any>();
    let tree: any;

    const pressSave = async () => {
        // Cancel comes first, Save last.
        const buttons = tree.root.findAll((node: any) => typeof node.props.onPress === 'function');
        await act(async () => { buttons[buttons.length - 1].props.onPress(); });
    };

    const changeDraft = (image: any, notes = 'Done') => act(() => {
        tree.root.findByType('CheckinDetailForm').props.onChange({ notes, image, sharePublicly: false });
    });

    const save = async (image: any) => {
        await act(async () => {
            tree = renderer.create(
                <CheckinDetail
                    navigation={{ setOptions: jest.fn(), goBack: jest.fn() }}
                    route={{ params: { habitGoalId: 'goal-1' } }}
                    user={{ settings: { locale: 'en-us' }, details: { id: 'me' } } as any}
                    habits={{ todayCheckins: [] } as any}
                    createCheckin={createCheckin}
                    shareCheckin={jest.fn()}
                    getActiveStreaks={() => Promise.resolve()}
                />,
            );
        });
        changeDraft(image);
        await pressSave();
        return mockToastError.mock.calls.map(([toast]: any) => toast.text2);
    };

    beforeEach(() => {
        mockToastError.mockReset();
        mockUpload.mockReset().mockResolvedValue({ path: 'stored.jpg', type: 'image' });
        createCheckin.mockReset().mockResolvedValue({});
    });

    afterEach(() => {
        act(() => { tree.unmount(); });
    });

    it('names the check-in when the photo uploaded and the save got no answer', async () => {
        createCheckin.mockRejectedValue(new Error('timeout'));
        expect(await save(photo)).toEqual([SAVE_FAILED]);
        expect(mockUpload).toHaveBeenCalledTimes(1);
    });

    it('names the photo when the upload failed', async () => {
        mockUpload.mockRejectedValue(new Error('refused'));
        expect(await save(photo)).toEqual([UPLOAD_FAILED]);
        expect(createCheckin).not.toHaveBeenCalled();
    });

    it('names the check-in when there is no photo', async () => {
        createCheckin.mockRejectedValue(new Error('timeout'));
        expect(await save(null)).toEqual([SAVE_FAILED]);
    });

    it('sends the stored photo again without uploading it, even when the note changed', async () => {
        createCheckin.mockRejectedValueOnce(new Error('timeout'));
        await save(photo);
        changeDraft(photo, 'Done, and longer');
        await pressSave();

        expect(mockUpload).toHaveBeenCalledTimes(1);
        expect(createCheckin).toHaveBeenCalledTimes(2);
        expect(createCheckin).toHaveBeenLastCalledWith(expect.objectContaining({
            notes: 'Done, and longer',
            proofMedias: [{ path: 'stored.jpg', type: 'image' }],
        }));
    });

    it('names the check-in when saving the stored photo again fails too', async () => {
        createCheckin.mockRejectedValue(new Error('timeout'));
        await save(photo);
        await pressSave();

        expect(mockToastError.mock.calls.map(([toast]: any) => toast.text2)).toEqual([SAVE_FAILED, SAVE_FAILED]);
    });

    it('uploads another photo picked in between, even from the same file path', async () => {
        createCheckin.mockRejectedValueOnce(new Error('timeout'));
        await save(photo);
        mockUpload.mockResolvedValue({ path: 'second.jpg', type: 'image' });
        const otherPhoto = { ...photo };
        changeDraft(otherPhoto);
        await pressSave();

        expect(mockUpload).toHaveBeenCalledTimes(2);
        expect(mockUpload.mock.calls[1][1]).toBe(otherPhoto);
        expect(createCheckin).toHaveBeenLastCalledWith(expect.objectContaining({
            proofMedias: [{ path: 'second.jpg', type: 'image' }],
        }));
    });

    it('sends no photo when it was removed before saving again', async () => {
        createCheckin.mockRejectedValueOnce(new Error('timeout'));
        await save(photo);
        changeDraft(null);
        await pressSave();

        expect(createCheckin.mock.calls[1][0].proofMedias).toBeUndefined();
    });

    it('uploads a photo again when its upload failed', async () => {
        mockUpload.mockRejectedValueOnce(new Error('refused'));
        await save(photo);
        await pressSave();

        expect(mockUpload).toHaveBeenCalledTimes(2);
        expect(createCheckin).toHaveBeenCalledTimes(1);
    });
});
