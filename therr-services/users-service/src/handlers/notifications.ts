import { RequestHandler } from 'express';
import { Notifications } from 'therr-js-utilities/constants';
import { getBrandContext, getSearchQueryArgs, parseHeaders } from 'therr-js-utilities/http';
import handleHttpError from '../utilities/handleHttpError';
import Store from '../store';
import translate from '../utilities/translator';
import notifyUserOfUpdate from '../utilities/notifyUserOfUpdate';
import TherrEventEmitter from '../api/TherrEventEmitter';
import { DISTRIBUTOR_MIN_SECONDS_BETWEEN_RUNS } from '../utilities/distributorGate';
// import * as globalConfig from '../../../../global-config';

const CONNECTION_MESSAGE_KEYS: string[] = [
    Notifications.MessageKeys.CONNECTION_REQUEST_ACCEPTED,
    Notifications.MessageKeys.CONNECTION_REQUEST_RECEIVED,
];

// Params are stored as they came, so one that is not text must not fail the whole list
const toName = (value: any): string => (typeof value === 'string' ? value.trim() : '');

/**
 * First and last names are optional, and the translator prints a missing one as "null" or leaves the
 * placeholder in. Falls back to the username, then to "Someone".
 */
const withConnectionName = (params: any, locale: string) => {
    const firstName = toName(params?.firstName);
    const lastName = toName(params?.lastName);
    if (firstName || lastName) {
        return { ...params, firstName, lastName };
    }

    return { ...params, firstName: toName(params?.userName) || translate(locale, 'notifications.unknownSender'), lastName: '' };
};

export const translateNotification = (notification?: {
    messageLocaleKey: string;
    messageParams?: any;
}, locale = 'en-us') => {
    if (!notification) {
        return {
            message: '',
        };
    }
    let { messageParams } = notification;
    if (typeof messageParams === 'string') {
        try {
            messageParams = JSON.parse(messageParams);
        } catch (e) {
            // noop
        }
    }
    if (messageParams && typeof messageParams === 'object') {
        // Normalize: some notifications store fromUserName but templates use {userName}
        if (!messageParams.userName && messageParams.fromUserName) {
            messageParams.userName = messageParams.fromUserName;
        }
    }
    // A row can be stored with an empty sender name (an account with no username), which rendered
    // " asked to join your pact". Only the copy gets the fallback; the returned params stay as stored.
    const copyParams = messageParams && typeof messageParams === 'object' && !toName(messageParams.fromUserName)
        ? { ...messageParams, fromUserName: translate(locale, 'notifications.unknownSender') }
        : messageParams;
    if (CONNECTION_MESSAGE_KEYS.includes(notification.messageLocaleKey)) {
        return {
            ...notification,
            message: translate(locale, notification.messageLocaleKey, withConnectionName(copyParams, locale))
                // The space beside a name that is missing
                .replace(/ {2,}/g, ' ')
                .trim(),
        };
    }
    return {
        ...notification,
        message: translate(locale, notification.messageLocaleKey, copyParams),
    };
};

/**
 * The websocket-service shows this response to the recipient as it is, so the message is written in
 * their language, not in that of the person whose action caused it.
 */
const getRecipientLocale = (recipientId: string, callerId: string, callerLocale: string): Promise<string> => {
    if (!recipientId || recipientId === callerId) {
        return Promise.resolve(callerLocale);
    }

    return Store.users.findUser({ id: recipientId }, ['settingsLocale'])
        .then(([recipient]) => recipient?.settingsLocale || callerLocale)
        // The notification is already saved, and its text is translated again on every read
        .catch(() => callerLocale);
};

// CREATE
const createNotification = (req, res) => {
    const {
        locale,
        userId,
        whiteLabelOrigin,
        brandVariation,
    } = parseHeaders(req.headers);

    return notifyUserOfUpdate(req.headers, {
        userId: req.body.userId,
        type: req.body.type, // DB Notification type
        associationId: req.body.associationId,
        isUnread: req.body.isUnread,
        messageLocaleKey: req.body.messageLocaleKey,
        messageParams: req.body.messageParams,
    }, {
        toUserId: req.body.userId,
        fromUser: {
            userName: req.body.fromUserName,
            name: req.body.fromUserName,
            id: req.headers['x-userid'],
        },
    }, {
        shouldCreateDBNotification: true,
        shouldSendPushNotification: false,
        shouldSendEmail: false,
    })
        .then(async (notification) => {
            const recipientLocale = notification
                ? await getRecipientLocale(req.body.userId, userId, locale)
                : locale;

            return res.status(202).send(translateNotification(notification, recipientLocale));
        })
        .catch((err) => handleHttpError({ err, res, message: 'SQL:NOTIFICATIONS_ROUTES:ERROR' }));
};

// READ
// Only the person a notification is addressed to may read or change it. Anyone else gets the same
// 404 as for an id that does not exist.
const getNotification = (req, res) => {
    const { brandVariation } = getBrandContext(req.headers);
    return Store.notifications.getNotifications(brandVariation, {
        id: req.params.notificationId,
        userId: req.headers['x-userid'],
    })
        .then((results) => {
            const locale = req.headers['x-localecode'] || 'en-us';

            if (!results.length) {
                return handleHttpError({
                    res,
                    message: `No notification found with id, ${req.params.notificationId}.`,
                    statusCode: 404,
                });
            }
            return res.status(200).send(translateNotification(results[0], locale));
        })
        .catch((err) => handleHttpError({ err, res, message: 'SQL:NOTIFICATIONS_ROUTES:ERROR' }));
};

const searchNotifications: RequestHandler = (req: any, res: any) => {
    const userId = req.headers['x-userid'];
    const locale = req.headers['x-localecode'] || 'en-us';
    const { brandVariation } = getBrandContext(req.headers);
    const {
        filterBy,
        query,
        itemsPerPage,
        pageNumber,
    } = req.query;
    const integerColumns = ['id'];
    const searchArgs = getSearchQueryArgs(req.query, integerColumns);
    const searchPromise = Store.notifications.searchNotifications(brandVariation, userId, searchArgs[0]);

    /**
     * This is simply an event trigger. It could be triggered by a user logging in, or any other common event.
     * Deferred via setImmediate to avoid blocking notification response.
     *
     * This fires on every notifications poll, so it used to scale with polling frequency
     * rather than with users or content. The gate below caps it to one run per user per
     * window, turning O(polls) into roughly O(sessions). Login (handlers/auth.ts) is
     * deliberately ungated so a new session always seeds the stream immediately.
     */
    setImmediate(() => {
        TherrEventEmitter.runThoughtDistributorAlgorithm(req.headers, [userId], 'updatedAt', 0, DISTRIBUTOR_MIN_SECONDS_BETWEEN_RUNS);
    });

    // const countPromise = Store.notifications.countRecords({
    //     filterBy,
    //     query,
    // });
    const countPromise = Promise.resolve();

    return Promise.all([searchPromise, countPromise]).then(([results, countResult]) => {
        const response = {
            results: results.map((r) => translateNotification(r, locale)),
            pagination: {
                // totalItems: Number(countResult[0].count),
                totalItems: 100, // arbitrary number because count is slow and not needed
                itemsPerPage: Number(itemsPerPage),
                pageNumber: Number(pageNumber),
            },
        };

        res.status(200).send(response);
    })
        .catch((err) => handleHttpError({ err, res, message: 'SQL:NOTIFICATIONS_ROUTES:ERROR' }));
};

// UPDATE
const updateNotification = (req, res) => {
    const { brandVariation } = getBrandContext(req.headers);
    const conditions = {
        id: req.params.notificationId,
        userId: req.headers['x-userid'],
    };

    return Store.notifications.getNotifications(brandVariation, conditions)
        .then((getResults) => {
            const locale = req.headers['x-localecode'] || 'en-us';
            const {
                isUnread,
            } = req.body;

            if (!getResults.length) {
                return handleHttpError({
                    res,
                    message: `No notification found with id, ${req.params.notificationId}.`,
                    statusCode: 404,
                });
            }

            return Store.notifications
                .updateNotification(brandVariation, conditions, {
                    isUnread,
                })
                .then((results) => res.status(202).send(translateNotification(results[0], locale)));
        })
        .catch((err) => handleHttpError({ err, res, message: 'SQL:NOTIFICATIONS_ROUTES:ERROR' }));
};

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_OPEN_ACTION_LENGTH = 100;

// Push open tracking. The device reports a tap on a queued push by echoing the
// `notificationQueueId` it carried; see docs/NOTIFICATION_QUEUE_DESIGN.md → "Open tracking".
//
// Always 204 for a well-formed request, recorded or not. The id comes from the device, and
// answering 404 for an id that is not the caller's would be an oracle for ids that exist. A
// repeat tap, a second listener reporting the same tap, and a row already pruned by
// retention are all the same non-event.
const recordPushOpen = (req, res) => {
    const { userId } = parseHeaders(req.headers);
    const { brandVariation } = getBrandContext(req.headers);
    const { notificationQueueId, pressActionId } = req.body || {};

    if (!userId || typeof notificationQueueId !== 'string' || !UUID_PATTERN.test(notificationQueueId)) {
        return handleHttpError({
            res,
            message: 'A valid notificationQueueId is required.',
            statusCode: 400,
        });
    }

    const openAction = typeof pressActionId === 'string' && pressActionId.length
        ? pressActionId.slice(0, MAX_OPEN_ACTION_LENGTH)
        : null;

    return Store.notificationQueue.markOpened(brandVariation, userId as string, notificationQueueId, openAction)
        .then(() => res.status(204).send())
        .catch((err) => handleHttpError({ err, res, message: 'SQL:NOTIFICATIONS_ROUTES:ERROR' }));
};

export {
    createNotification,
    getNotification,
    recordPushOpen,
    searchNotifications,
    updateNotification,
};
