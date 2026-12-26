import React from 'react';
import renderer, { act } from 'react-test-renderer';
import {
    it, describe, expect, jest, beforeEach, afterEach,
} from '@jest/globals';

/**
 * A check-in with a photo fails in two places: the photo upload, or the save after it. The message
 * has to name the one that failed (#3819).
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
        act(() => {
            tree.root.findByType('CheckinDetailForm').props.onChange({ notes: 'Done', image, sharePublicly: false });
        });
        // Cancel comes first, Save last.
        const buttons = tree.root.findAll((node: any) => typeof node.props.onPress === 'function');
        await act(async () => { buttons[buttons.length - 1].props.onPress(); });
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
});
