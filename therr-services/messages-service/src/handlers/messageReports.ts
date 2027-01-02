import { RequestHandler } from 'express';
import { ErrorCodes } from 'therr-js-utilities/constants';
import { getBrandContext, parseHeaders } from 'therr-js-utilities/http';
import handleHttpError from '../utilities/handleHttpError';
import tellAdminsOfReport from '../utilities/tellAdminsOfReport';
import translate from '../utilities/translator';
import Store from '../store';
import { MESSAGE_REPORT_REASONS, MessageReportKind } from '../store/MessageReportsStore';
import { getForumAccess } from './forumMessages';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface IReportableMessage {
    id: string;
    fromUserId: string;
    message: string;
}

/**
 * Stores the report, then has users-service add it to the sender's record and email the admins.
 * The report is saved first and a failed notice does not fail the request: the person did report it.
 */
const fileReport = async (req: any, res: any, kind: MessageReportKind, message: IReportableMessage | undefined) => {
    const { locale, userId } = parseHeaders(req.headers);

    if (!message) {
        return handleHttpError({
            res, message: translate(locale, 'errorMessages.directMessages.messageNotFound'), statusCode: 404, errorCode: ErrorCodes.NOT_FOUND,
        });
    }
    if (message.fromUserId === userId) {
        return handleHttpError({
            res, message: translate(locale, 'errorMessages.directMessages.cannotReportOwn'), statusCode: 400, errorCode: ErrorCodes.BAD_REQUEST,
        });
    }

    const reason = (MESSAGE_REPORT_REASONS as readonly string[]).includes(req.body?.reason) ? req.body.reason : undefined;
    const isNewReport = await Store.messageReports.create({
        kind,
        messageId: message.id,
        reportedUserId: message.fromUserId,
        reportedByUserId: userId as string,
        reason,
        messageText: message.message || '',
    });

    if (isNewReport) {
        await tellAdminsOfReport(req.headers, {
            contentType: kind === 'direct' ? 'direct-message' : 'group-message',
            contentId: message.id,
            reportedUserId: message.fromUserId,
            reason,
        });
    }

    return res.status(200).send({ messageId: message.id, isReported: true });
};

const getCaller = (req: any, res: any, messageId: string) => {
    const { locale, userId } = parseHeaders(req.headers);

    if (!userId) {
        handleHttpError({ res, message: translate(locale, 'errorMessages.accessDenied'), statusCode: 401 });
        return undefined;
    }
    if (!UUID_PATTERN.test(String(messageId || ''))) {
        handleHttpError({
            res, message: translate(locale, 'errorMessages.directMessages.messageNotFound'), statusCode: 404, errorCode: ErrorCodes.NOT_FOUND,
        });
        return undefined;
    }

    return userId;
};

/** Only someone in the conversation can report a message in it; anyone else is told it does not exist. */
const reportDirectMessage: RequestHandler = async (req: any, res: any) => {
    const { directMessageId } = req.params;
    const userId = getCaller(req, res, directMessageId);
    if (!userId) { return undefined; }

    try {
        const { brandVariation } = getBrandContext(req.headers);
        const message = await Store.directMessages.getParticipantMessage(brandVariation, directMessageId, userId);

        return await fileReport(req, res, 'direct', message);
    } catch (err: any) {
        return handleHttpError({ err, res, message: 'SQL:DIRECT_MESSAGES_ROUTES:ERROR' });
    }
};

/** Anyone who may read the group can report a message in it. */
const reportForumMessage: RequestHandler = async (req: any, res: any) => {
    const { forumMessageId } = req.params;
    const userId = getCaller(req, res, forumMessageId);
    if (!userId) { return undefined; }

    try {
        const { brandVariation } = getBrandContext(req.headers);
        const message = await Store.forumMessages.getMessage(brandVariation, forumMessageId);
        const access = message ? await getForumAccess(req.headers, brandVariation, message.forumId) : undefined;

        return await fileReport(req, res, 'forum', access?.canRead ? message : undefined);
    } catch (err: any) {
        return handleHttpError({ err, res, message: 'SQL:FORUM_MESSAGES_ROUTES:ERROR' });
    }
};

export {
    reportDirectMessage,
    reportForumMessage,
};
