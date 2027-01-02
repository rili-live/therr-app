import { Alert } from 'react-native';
import { it, describe, expect, beforeEach, afterEach } from '@jest/globals';
import { MessagesService } from 'therr-react/services';
import reportMessage from '../../main/utilities/reportMessage';
import { showToast } from '../../main/utilities/toasts';

const translate = (key: string) => key;
const flush = () => new Promise((resolve) => { setImmediate(resolve); });

describe('reportMessage', () => {
    let alert: jest.SpyInstance;
    const choose = (index: number) => alert.mock.calls[0][2][index].onPress();

    beforeEach(() => {
        alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
        jest.spyOn(showToast, 'success').mockImplementation(() => undefined as any);
        jest.spyOn(showToast, 'error').mockImplementation(() => undefined as any);
    });

    afterEach(() => {
        jest.restoreAllMocks();
    });

    it('sends nothing until a reason is chosen', async () => {
        const report = jest.spyOn(MessagesService, 'reportDirectMessage').mockResolvedValue({} as any);
        reportMessage('direct', 'dm-1', translate);
        expect(report).not.toHaveBeenCalled();

        choose(1);
        await flush();
        expect(report).toHaveBeenCalledWith('dm-1', { reason: 'offensive' });
        expect(showToast.success).toHaveBeenCalled();
    });

    it('says so when a group message report fails', async () => {
        const report = jest.spyOn(MessagesService, 'reportForumMessage').mockRejectedValue(new Error('offline'));
        reportMessage('group', 'msg-1', translate);

        choose(2);
        await flush();
        expect(report).toHaveBeenCalledWith('msg-1', { reason: 'spam' });
        expect(showToast.error).toHaveBeenCalled();
    });
});
