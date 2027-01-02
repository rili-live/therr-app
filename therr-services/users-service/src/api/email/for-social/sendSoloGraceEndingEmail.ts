import sendEmail from '../sendEmail';
import { getHostContext } from '../../../constants/hostContext';
import translate from '../../../utilities/translator';

export interface ISendSoloGraceEndingEmailConfig {
    charset?: string;
    locale?: string;
    subject: string;
    toAddresses: string[];
    agencyDomainName: string;
    brandVariation: string;
}

export interface ITemplateParams {
    toName?: string;
    habitName?: string;
}

/**
 * The email half of the solo-grace day-6 reminder (handlers/helpers/soloGraceReminderDigest.ts),
 * for a user the digest cannot reach by push. One ask: invite one friend before the solo week ends.
 */
export default (emailParams: ISendSoloGraceEndingEmailConfig, templateParams: ITemplateParams) => {
    const locale = emailParams.locale || 'en-us';
    const contextConfig = getHostContext(emailParams.agencyDomainName, emailParams.brandVariation);
    const appUrl = contextConfig.emailTemplates.appHostFull || contextConfig.parentHomepageUrl;
    const habitName = templateParams.habitName || '';

    const htmlConfig = {
        header: translate(locale, 'emails.soloGraceEnding.header'),
        dearUser: translate(locale, 'emails.soloGraceEnding.dearUser', { toName: templateParams.toName || '' }),
        body1: translate(locale, 'emails.soloGraceEnding.body1', { habitName }),
        body2: translate(locale, 'emails.soloGraceEnding.body2'),
        buttonHref: appUrl,
        buttonText: translate(locale, 'emails.soloGraceEnding.buttonText'),
        postBody1: translate(locale, 'emails.soloGraceEnding.postBody1'),
        fromEmailTitle: contextConfig.brandName,
        headerImageVariant: 'social' as const,
    };

    return sendEmail({
        ...emailParams,
        shouldRejectOnFailure: true,
    }, htmlConfig);
};
