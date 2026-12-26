import { Keyboard } from 'react-native';
import { UsersService } from 'therr-react/services';
import handleMentionPress from '../../main/utilities/handleMentionPress';
import { showToast } from '../../main/utilities/toasts';

// Note: import explicitly to use the types shipped with jest.
import { it, describe, expect, beforeEach, afterEach } from '@jest/globals';

jest.mock('therr-react/services', () => ({
    UsersService: { getByUserName: jest.fn() },
}));
jest.mock('../../main/utilities/toasts', () => ({
    showToast: { error: jest.fn() },
}));

const getByUserName = UsersService.getByUserName as jest.Mock<any>;
const translate = (key: string, params?: any) => (params ? `${key} ${JSON.stringify(params)}` : key);
const flush = async () => {
    for (let i = 0; i < 5; i += 1) {
        await Promise.resolve();
    }
};

describe('handleMentionPress', () => {
    const goToViewUser = jest.fn();

    beforeEach(() => {
        jest.useFakeTimers();
        jest.clearAllMocks();
        jest.spyOn(Keyboard, 'dismiss').mockImplementation(() => {});
    });

    afterEach(() => {
        // Lifts the double-tap guard, which outlives a test
        jest.runOnlyPendingTimers();
        jest.useRealTimers();
    });

    it('opens the profile of "sam" for a tag typed as "Sam"', async () => {
        getByUserName.mockResolvedValueOnce({ data: { id: 'u1' } });
        handleMentionPress('Sam', goToViewUser, translate);
        await flush();

        expect(getByUserName).toHaveBeenCalledWith('sam');
        expect(goToViewUser).toHaveBeenCalledWith('u1');
        expect(showToast.error).not.toHaveBeenCalled();
    });

    // The interceptor rejects with the response body, not an axios error
    it('says that nobody has the name', async () => {
        getByUserName.mockRejectedValueOnce({ statusCode: 404, message: 'No user found' });
        handleMentionPress('nobody', goToViewUser, translate);
        await flush();

        expect(showToast.error).toHaveBeenCalledWith({
            text1: 'alertTitles.mentionedUserNotFound',
            text2: 'alertMessages.mentionedUserNotFound {"userName":"nobody"}',
        });
        expect(Keyboard.dismiss).toHaveBeenCalled();
        expect(goToViewUser).not.toHaveBeenCalled();
    });

    it.each([
        ['without a connection', () => Promise.resolve({ data: {}, isOfflineFallback: true })],
        ['when the server fails', () => Promise.reject({ statusCode: 500 })],
    ])('shows a connection error, not "not found", %s', async (_, answer) => {
        getByUserName.mockImplementationOnce(answer);
        handleMentionPress('sam', goToViewUser, translate);
        await flush();

        expect(showToast.error).toHaveBeenCalledWith({
            text1: 'alertTitles.backendErrorMessage',
            text2: 'alertMessages.pleaseTryAgain',
        });
        expect(goToViewUser).not.toHaveBeenCalled();
    });

    it('ignores a second tap while the first is loading', async () => {
        getByUserName.mockResolvedValue({ data: { id: 'u1' } });
        handleMentionPress('sam', goToViewUser, translate);
        handleMentionPress('sam', goToViewUser, translate);
        await flush();

        expect(getByUserName).toHaveBeenCalledTimes(1);
    });
});
