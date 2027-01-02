import { getBrandContext, parseHeaders } from 'therr-js-utilities/http';
import logSpan from 'therr-js-utilities/log-or-update-span';
import sendContentReportedEmail, { ITemplateParams } from '../api/email/admin/sendContentReportedEmail';

/**
 * Emails the admins about a report. Never rejects: the report is already saved, and the person who
 * filed it should not see an error because an email failed.
 */
const notifyAdminsOfReport = (headers: any, report: Omit<ITemplateParams, 'reportedByUserId'>): Promise<void> => {
    const { userId, whiteLabelOrigin } = parseHeaders(headers);
    const { brandVariation } = getBrandContext(headers);

    return Promise.resolve()
        .then(() => sendContentReportedEmail({
            agencyDomainName: whiteLabelOrigin,
            brandVariation,
        }, {
            ...report,
            reportedByUserId: userId as string,
        }))
        .then(() => undefined)
        .catch((err) => {
            logSpan({
                level: 'error',
                messageOrigin: 'API_SERVER',
                messages: ['Report saved, but the admin email failed'],
                traceArgs: {
                    'error.message': err?.message,
                    'report.contentType': report.contentType,
                    'report.contentId': report.contentId,
                    'user.id': userId,
                    source: 'users-service',
                },
            });
        });
};

export default notifyAdminsOfReport;
