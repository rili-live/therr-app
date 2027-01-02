import { internalRestRequest } from 'therr-js-utilities/internal-rest-request';
import logSpan from 'therr-js-utilities/log-or-update-span';
import * as globalConfig from '../../../../global-config';
import { ReactionKind } from './pickReactionWriteFields';

/**
 * Has users-service email the admins when someone reports a post. Only on the change to reported:
 * every later like or view of the same post goes through the same handlers.
 *
 * Not awaited by the callers, and never rejects: the reaction row is the report.
 */
const notifyContentReported = (
    req: any,
    contentType: ReactionKind,
    contentId: string,
    existingReaction?: { userHasReported?: boolean },
): Promise<void> => {
    if (req.body?.userHasReported !== true || existingReaction?.userHasReported) {
        return Promise.resolve();
    }

    return Promise.resolve()
        .then(() => internalRestRequest({
            headers: req.headers,
        }, {
            method: 'post',
            url: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}/users/internal/content-reported`,
            data: { contentType, contentId },
        }))
        .then(() => undefined)
        .catch((err) => {
            logSpan({
                level: 'error',
                messageOrigin: 'API_SERVER',
                messages: ['Post reported, but the admins were not told'],
                traceArgs: {
                    'error.message': err?.message,
                    'report.contentType': contentType,
                    'report.contentId': contentId,
                    source: 'reactions-service',
                },
            });
        });
};

export default notifyContentReported;
