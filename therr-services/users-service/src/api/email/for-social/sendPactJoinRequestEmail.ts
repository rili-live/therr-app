import sendEmail from '../sendEmail';
import { getHostContext } from '../../../constants/hostContext';
import translate from '../../../utilities/translator';

export interface ISendPactJoinRequestEmailConfig {
    charset?: string;
    locale?: string;
    toAddresses: string[];
    agencyDomainName: string;
    brandVariation: string;
}

export interface IPactJoinRequestEmailItem {
    requesterUserName: string;
    habitName: string;
}

export interface ITemplateParams {
    toName?: string;
    /** Empty when the creator was already emailed about every request, and this is only the warning. */
    requests: IPactJoinRequestEmailItem[];
    /**
     * Pacts that may pass to someone else because the creator has gone quiet (#3872), each with the
     * earliest date it can happen, already formatted. Never empty when `requests` is.
     */
    mayPassOn?: { habitName: string; date: string }[];
}

/**
 * The email fallback for join requests the creator has not answered after a day
 * (handlers/helpers/joinRequestEmailDigest.ts). One email covers every request claimed for that
 * creator in the run, so several people asking at once is one email, not several. It points them
 * into the app, where the pact holds the approve/decline buttons — there is no web surface for it.
 *
 * It also carries the warning that a quiet creator's pact may pass on, or is that warning alone. It says
 * "may" because nothing moves without somebody active to host it, and names only what reliably stops
 * the handoff: opening the app does not always count as activity.
 *
 * Usernames only, never real names: the requester is someone outside the creator's contacts.
 */
export default (emailParams: ISendPactJoinRequestEmailConfig, templateParams: ITemplateParams) => {
    const locale = emailParams.locale || 'en-us';
    const contextConfig = getHostContext(emailParams.agencyDomainName, emailParams.brandVariation);
    const appUrl = contextConfig.emailTemplates.appHostFull || contextConfig.parentHomepageUrl;
    const { requests, mayPassOn = [] } = templateParams;
    const [first] = requests;
    const [firstPact] = mayPassOn;
    const { brandName } = contextConfig;

    let headline: string;
    if (!requests.length) {
        headline = mayPassOn.length === 1
            ? translate(locale, 'emails.pactJoinRequest.subjectWarningOne', { habitName: firstPact.habitName })
            : translate(locale, 'emails.pactJoinRequest.subjectWarningMany', { count: mayPassOn.length });
    } else {
        headline = requests.length === 1
            ? translate(locale, 'emails.pactJoinRequest.subjectOne', {
                requesterName: first.requesterUserName,
                habitName: first.habitName,
            })
            : translate(locale, 'emails.pactJoinRequest.subjectMany', { count: requests.length });
    }

    const requestParagraphs = !requests.length ? [] : [
        requests.length === 1
            ? translate(locale, 'emails.pactJoinRequest.body1One', {
                requesterName: first.requesterUserName,
                habitName: first.habitName,
            })
            : translate(locale, 'emails.pactJoinRequest.body1Many', {
                count: requests.length,
                requestList: requests.map((request) => `${request.requesterUserName} (${request.habitName})`).join(', '),
            }),
        translate(locale, 'emails.pactJoinRequest.body2', { brandName }),
    ];
    const warningParagraphs = !mayPassOn.length ? [] : [
        `${mayPassOn.length === 1
            ? translate(locale, 'emails.pactJoinRequest.warningOne', { ...firstPact })
            : translate(locale, 'emails.pactJoinRequest.warningMany', {
                pactList: mayPassOn.map(({ habitName, date }) => `${habitName} (${date})`).join(', '),
            })} ${translate(locale, 'emails.pactJoinRequest.warningHowToKeep')}`,
    ];
    const [body1, body2, body3] = [...requestParagraphs, ...warningParagraphs];

    const htmlConfig = {
        header: headline,
        dearUser: translate(locale, 'emails.pactJoinRequest.dearUser', { toName: templateParams.toName || '' }),
        body1,
        body2,
        body3,
        buttonHref: appUrl,
        buttonText: translate(locale, 'emails.pactJoinRequest.buttonText', { brandName }),
        postBody1: translate(locale, `emails.pactJoinRequest.${mayPassOn.length ? 'postBodyWarning' : 'postBody1'}`),
        fromEmailTitle: brandName,
        headerImageVariant: 'social' as const,
    };

    return sendEmail({
        ...emailParams,
        subject: headline,
    }, htmlConfig);
};
