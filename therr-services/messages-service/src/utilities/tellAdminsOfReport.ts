import logSpan from 'therr-js-utilities/log-or-update-span';
import { IContentReport, notifyContentReported } from '../api/usersService';

/**
 * Has users-service add the report to the author's record and email the admins. Never rejects: the
 * report is already saved, so the person who filed it should not see an error.
 */
const tellAdminsOfReport = (headers: any, report: IContentReport): Promise<void> => Promise.resolve()
    .then(() => notifyContentReported(headers, report))
    .then(() => undefined)
    .catch((err) => {
        logSpan({
            level: 'error',
            messageOrigin: 'API_SERVER',
            messages: ['Report saved, but the admins were not told'],
            traceArgs: {
                'error.message': err?.message,
                'report.contentType': report.contentType,
                'report.contentId': report.contentId,
                source: 'messages-service',
            },
        });
    });

export default tellAdminsOfReport;
