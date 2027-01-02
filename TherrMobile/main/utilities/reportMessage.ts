import { Alert } from 'react-native';
import { MessagesService } from 'therr-react/services';
import { showToast } from './toasts';

export type ReportableMessageKind = 'direct' | 'group';

/**
 * Asks why, then reports one message. Same two reasons as reporting a group: Android shows at most
 * three dialog buttons, and the server accepts more for future clients.
 */
const reportMessage = (kind: ReportableMessageKind, messageId: string, translate: (key: string) => string) => {
    const submit = (reason: 'spam' | 'offensive') => {
        const request = kind === 'direct'
            ? MessagesService.reportDirectMessage(messageId, { reason })
            : MessagesService.reportForumMessage(messageId, { reason });

        return request
            .then(() => showToast.success({ text1: translate('actionSheets.message.report.success') }))
            .catch(() => showToast.error({ text1: translate('actionSheets.message.report.error') }));
    };

    Alert.alert(
        translate('actionSheets.message.report.title'),
        translate('actionSheets.message.report.message'),
        [
            { text: translate('actionSheets.message.report.cancel'), style: 'cancel' },
            { text: translate('actionSheets.message.report.offensive'), onPress: () => { submit('offensive'); } },
            { text: translate('actionSheets.message.report.spam'), style: 'destructive', onPress: () => { submit('spam'); } },
        ],
    );
};

export default reportMessage;
