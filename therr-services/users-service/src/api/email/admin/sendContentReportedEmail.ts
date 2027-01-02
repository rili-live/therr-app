import sendEmail from '../sendEmail';
import { getHostContext } from '../../../constants/hostContext';

export interface ISendContentReportedEmailConfig {
    charset?: string;
    agencyDomainName: string;
    brandVariation: string;
}

export interface ITemplateParams {
    contentType: string;
    contentId: string;
    reportedByUserId: string;
    reportedUserId?: string;
    reason?: string;
}

/**
 * Tells the admins that someone reported a person or something they posted.
 *
 * Ids only, never the text: a direct message is private, so it is read in the database by whoever
 * reviews the report (main."messageReports" holds the copy).
 */
export default (emailParams: ISendContentReportedEmailConfig, templateParams: ITemplateParams) => {
    const therrAdminEmails = (process.env.AWS_NOTIFY_ADMIN_EMAIL_ADDRESSES || '').split(',');
    const { brandName } = getHostContext(emailParams.agencyDomainName, emailParams.brandVariation);

    return sendEmail({
        ...emailParams,
        subject: `[${brandName}] Report to review: ${templateParams.contentType}`,
        toAddresses: [process.env.AWS_FEEDBACK_EMAIL_ADDRESS || '', ...therrAdminEmails],
    }, {
        header: `${brandName}: report to review`,
        dearUser: `Someone reported a ${templateParams.contentType}.`,
        body1: `Reported ${templateParams.contentType}: ${templateParams.contentId}. Reason: ${templateParams.reason || 'not given'}.`,
        body2: `Reported by user ${templateParams.reportedByUserId}.`
            + `${templateParams.reportedUserId ? ` Written by user ${templateParams.reportedUserId}.` : ''}`,
    });
};
