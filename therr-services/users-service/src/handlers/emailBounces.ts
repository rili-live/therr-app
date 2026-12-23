import logSpan from 'therr-js-utilities/log-or-update-span';
import handleHttpError from '../utilities/handleHttpError';
import Store from '../store';

const ALL_EMAIL_SETTINGS_OFF = {
    settingsEmailLikes: false,
    settingsEmailInvites: false,
    settingsEmailMentions: false,
    settingsEmailMessages: false,
    settingsEmailReminders: false,
    settingsEmailBackground: false,
    settingsEmailMarketing: false,
    settingsEmailBusMarketing: false,
};

// Reports that are not a person objecting to our email: "this isn't spam", and a mail
// authentication (SPF/DKIM) failure report.
const COMPLAINTS_TO_IGNORE = ['not-spam', 'auth-failure'];

const parseSesNotification = (message: unknown): any => {
    if (typeof message !== 'string') {
        return {};
    }

    try {
        return JSON.parse(message) || {};
    } catch (err) {
        // Not an SES event: SNS's own subscription messages carry a plain sentence here
        return {};
    }
};

/**
 * The addresses to stop emailing. A bounce and a complaint each list their recipients under their
 * own key (`bounce.bouncedRecipients`, `complaint.complainedRecipients`), never the other's.
 */
export const getSuppressedAddresses = ({ notificationType, bounce, complaint }: any): string[] => {
    let recipients: any[] = [];

    if (notificationType === 'Bounce' && (bounce?.bounceType === 'Permanent' || bounce?.bounceSubType === 'MailboxFull')) {
        recipients = bounce.bouncedRecipients || [];
    } else if (notificationType === 'Complaint' && !COMPLAINTS_TO_IGNORE.includes(complaint?.complaintFeedbackType)) {
        // The type is optional: many mailbox providers report a complaint without saying which kind
        recipients = complaint?.complainedRecipients || [];
    }

    return [...new Set<string>(recipients.map((recipient) => recipient?.emailAddress).filter(Boolean))];
};

/**
 * SES bounce and complaint events, delivered by SNS. The gateway has already checked the SNS
 * signature (`authenticateSnsMessage`). The status is an ack: SNS delivers again on a 5xx.
 */
const handleBouncedEmail = (req, res) => {
    const notification = parseSesNotification(req.body?.Message);
    const addresses = getSuppressedAddresses(notification);

    return Promise.all(addresses.map((address) => Store.users.getUserByEmail(address).then(([user]) => {
        if (!user) {
            return null;
        }

        return Store.users.updateUser(ALL_EMAIL_SETTINGS_OFF, { id: user.id });
    })))
        .then(() => res.status(200).send({ message: 'Successfully handled bounced email alert' }))
        .catch((err) => {
            logSpan({
                level: 'error',
                messageOrigin: 'API_SERVER',
                messages: [err?.message, 'Failed handle bounced email'],
                traceArgs: {
                    notificationType: notification.notificationType,
                    bounceType: notification.bounce?.bounceType,
                    bounceSubType: notification.bounce?.bounceSubType,
                    complaintFeedbackType: notification.complaint?.complaintFeedbackType,
                },
            });

            return handleHttpError({
                res,
                message: 'Failed to handle bounced email alert',
                statusCode: 500,
            });
        });
};

export default handleBouncedEmail;
