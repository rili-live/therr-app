/* eslint-disable max-len */
import sendEmail from '../sendEmail';
import { getHostContext } from '../../../constants/hostContext';

export interface ISendNewUserAdminNotificationEmailConfig {
    charset?: string;
    subject: string;
    toAddresses: string[];
    agencyDomainName: string;
    brandVariation: string;
    platform: string;
}

export interface ITemplateParams {
    name: string;
    inviterEmail?: string;
    /** `main.users."isTestUser"`: marks the subject and body so the inbox can tell it apart. */
    isTestUser?: boolean;
}

export const TEST_ACCOUNT_MARKER = '(test account)';

export interface IAccountTypeParams {
    isBusinessAccount: boolean | undefined;
    isCreatorAccount?: boolean | undefined;
    isDashboardRegistration: boolean | undefined;

}

export default (emailParams: ISendNewUserAdminNotificationEmailConfig, templateParams: ITemplateParams, accountTypeParams: IAccountTypeParams) => {
    const contextConfig = getHostContext(emailParams.agencyDomainName, emailParams.brandVariation);

    const otherEmails = (process.env.AWS_FEEDBACK_EMAIL_ADDRESS || '').split(',').filter((email) => !!email);
    const therrAdminEmails = (process.env.AWS_NOTIFY_ADMIN_EMAIL_ADDRESSES || '').split(',').filter((email) => !!email);
    const dearUser = templateParams.inviterEmail
        ? `Welcome the new user, ${templateParams.name}, invited by ${templateParams.inviterEmail}!`
        : `Welcome the new user, ${templateParams.name}!`;
    const testMarker = templateParams.isTestUser ? ` ${TEST_ACCOUNT_MARKER}` : '';
    const htmlConfig = {
        header: `${contextConfig.brandName}: New User Registration 🎉`,
        dearUser,
        body1: `A new user${testMarker} (${emailParams.platform}, brand: ${emailParams.brandVariation || 'therr'}) signed up for the app 🎉 (${JSON.stringify(accountTypeParams)})`,
    };

    return sendEmail({
        ...emailParams,
        subject: `${emailParams.subject}${testMarker}`,
        toAddresses: [...emailParams.toAddresses, ...otherEmails, ...therrAdminEmails],
    }, htmlConfig);
};
