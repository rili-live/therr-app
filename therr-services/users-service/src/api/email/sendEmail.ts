import Handlebars from 'handlebars';
// eslint-disable-next-line import/extensions
import emailValidator from 'therr-js-utilities/email-validator';
import logSpan from 'therr-js-utilities/log-or-update-span'; // eslint-disable-line import/order
import { awsSES } from '../aws';
import Store from '../../store';
import { getHostContext } from '../../constants/hostContext';
import translate from '../../utilities/translator';
import templateString from './template';
import { createUserEmailToken } from '../../utilities/userHelpers';

type IMessageCategories = 'marketing';

export type IHeaderImageVariant = 'social' | 'progress';

const defaultTherrEmailTemplate = Handlebars.compile(templateString);

export interface ISendEmailConfig {
    charset?: string;
    locale?: string;
    subject: string;
    toAddresses: string[];
    agencyDomainName: string;
    brandVariation: string;
    recipientIdentifiers?: {
        id: string;
        accountEmail: string;
    };
    /**
     * Reject with an `EmailNotSentError` when SES fails, instead of resolving as if it had worked.
     * For callers that handle the failure: everyone else relies on a failed e-mail changing nothing.
     */
    shouldRejectOnFailure?: boolean;
}

/** SES did not confirm an e-mail. Only thrown to callers that set `shouldRejectOnFailure`. */
export class EmailNotSentError extends Error {
    /**
     * True when SES answered that it will not send this e-mail (a 4xx: throttled, paused, rejected).
     * False when it is not known, a timeout for example: the e-mail may have gone out.
     * It describes the last of the SDK's up to three attempts. A first one that got no answer but was
     * delivered, followed by a refused one, counts as refused. Ruling that out would mean treating every
     * throttled e-mail, which is refused three times, as possibly sent.
     */
    isRefused: boolean;

    constructor(cause: any) {
        super(cause?.message || 'SES did not confirm the e-mail');
        this.name = 'EmailNotSentError';
        const status = cause?.$metadata?.httpStatusCode;
        this.isRefused = status >= 400 && status < 500;
    }
}

export interface ISendEmailHtmlConfig {
    header: string;
    preheaderText?: string;
    dearUser?: string;
    body1: string;
    body2?: string;
    body3?: string;
    bodyBold?: string;
    bodyWarning?: string;
    buttonHref?: string;
    buttonText?: string; // Should be defined if buttonHref is defined
    // Explicit header image; wins over headerImageVariant and the brand default
    headerImageRelativePath?: string;
    // Picks a brand-specific header from hostContext emailTemplates.headerImageVariants
    headerImageVariant?: IHeaderImageVariant;
    postBody1?: string;
    messageCategory?: IMessageCategories;

    // Brand/Agency Specific Params
    brandBackgroundHexDark?: string;
    brandAccentHex?: string;
    brandAccentHexDark?: string;
    contentBgDark?: string;
    textColorLight?: string;
    textColorDark?: string;
    footerTextColorLight?: string;
    warningColorLight?: string;
    warningColorDark?: string;
    homepageLinkUri?: string;
    logoAltText?: string;
    logoRelativePath?: string;
    footerImageRelativePath?: string;
    unsubscribeUrl?: string;
    legalBusinessName?: string;
    businessCopyrightYear?: string;
    shouldIncludeSocialIcons?: string;

    // Social Links
    socialFacebook?: string;
    socialTwitter?: string;
    socialInstagram?: string;
    socialLinkedin?: string;
    socialYoutube?: string;
    socialTiktok?: string;

    // HTML lang attribute
    lang?: string;

    // Localized footer text
    footerAllRightsReserved?: string;
    footerUnsubscribePrompt?: string;
    footerUnsubscribeLink?: string;
    footerUnsubscribeReply?: string;

    // E-mail Appearance in Inbox
    fromEmailTitle?: string;
}

const failsafeBlackListRequest = (email) => Promise.all([
    Store.blacklistedEmails.get({
        email,
    }),
    Store.users.getUserByEmail(email).then((results) => results?.[0]),
]).catch((err) => {
    console.log(err);
    return [];
});

/**
 * Admin notifications build their recipient list from two env lists (AWS_FEEDBACK_EMAIL_ADDRESS and
 * AWS_NOTIFY_ADMIN_EMAIL_ADDRESSES) on top of the handler's own toAddresses, which is usually
 * AWS_FEEDBACK_EMAIL_ADDRESS again. Collapse repeats (case-insensitive, trimmed) and blanks so one
 * inbox listed in several places gets one copy. Order is kept: the first address is the one
 * screened against the blacklist below.
 */
export const dedupeEmailAddresses = (addresses: Array<string | undefined | null> = []): string[] => {
    const seen = new Set<string>();
    return addresses.reduce<string[]>((acc, address) => {
        const trimmed = (address || '').trim();
        const key = trimmed.toLowerCase();
        if (trimmed && !seen.has(key)) {
            seen.add(key);
            acc.push(trimmed);
        }
        return acc;
    }, []);
};

export default (
    emailConfigInput: ISendEmailConfig,
    htmlConfig: ISendEmailHtmlConfig,
    template: Handlebars.TemplateDelegate = defaultTherrEmailTemplate,
) => new Promise((resolve, reject) => {
    const emailConfig: ISendEmailConfig = {
        ...emailConfigInput,
        toAddresses: dedupeEmailAddresses(emailConfigInput.toAddresses),
    };
    const contextConfig = getHostContext(emailConfig.agencyDomainName, emailConfig.brandVariation);
    const lang = htmlConfig.lang || (emailConfig.locale ? emailConfig.locale.split('-')[0] : 'en');
    let unsubscribeUrl = htmlConfig.unsubscribeUrl || contextConfig.emailTemplates.unsubscribeUrl;
    // TODO: Generate user email token based on host context
    const unsubscribeUrlToken = unsubscribeUrl && emailConfig.recipientIdentifiers
        ? createUserEmailToken({
            id: emailConfig.recipientIdentifiers?.id,
            email: emailConfig.recipientIdentifiers?.accountEmail,
        })
        : '';
    // TODO: User better query string param logic
    if (unsubscribeUrlToken && !unsubscribeUrl?.includes('?emailToken')) {
        unsubscribeUrl = `${unsubscribeUrl}?emailToken=${unsubscribeUrlToken}`;
    }

    const socialLinks = contextConfig.emailTemplates.socialLinks || {};
    const sanitizedHtmlConfig: ISendEmailHtmlConfig = {
        ...htmlConfig,
        lang,
        messageCategory: htmlConfig.messageCategory || 'marketing',
        brandBackgroundHexDark: htmlConfig.brandBackgroundHexDark || contextConfig.emailTemplates.brandBackgroundHexDark,
        brandAccentHex: htmlConfig.brandAccentHex || contextConfig.emailTemplates.brandAccentHex || '#1C7F8A',
        brandAccentHexDark: htmlConfig.brandAccentHexDark || contextConfig.emailTemplates.brandAccentHexDark || '#22A5B4',
        contentBgDark: htmlConfig.contentBgDark || contextConfig.emailTemplates.contentBgDark || '#1e1e1e',
        textColorLight: htmlConfig.textColorLight || contextConfig.emailTemplates.textColorLight || '#1f2937',
        textColorDark: htmlConfig.textColorDark || contextConfig.emailTemplates.textColorDark || '#E0E0E0',
        footerTextColorLight: htmlConfig.footerTextColorLight || contextConfig.emailTemplates.footerTextColorLight || '#ffffff',
        warningColorLight: htmlConfig.warningColorLight || contextConfig.emailTemplates.warningColorLight || '#dc2626',
        warningColorDark: htmlConfig.warningColorDark || contextConfig.emailTemplates.warningColorDark || '#ff6b6b',
        homepageLinkUri: htmlConfig.homepageLinkUri || contextConfig.emailTemplates.homepageLinkUri,
        logoAltText: htmlConfig.logoAltText || contextConfig.emailTemplates.logoAltText,
        logoRelativePath: htmlConfig.logoRelativePath || contextConfig.emailTemplates.logoRelativePath,
        // Brands without a header of their own fall through to the template's default (Therr) image
        headerImageRelativePath: htmlConfig.headerImageRelativePath
            || (htmlConfig.headerImageVariant && contextConfig.emailTemplates.headerImageVariants?.[htmlConfig.headerImageVariant])
            || contextConfig.emailTemplates.headerImageRelativePath,
        footerImageRelativePath: htmlConfig.footerImageRelativePath || contextConfig.emailTemplates.footerImageRelativePath,
        unsubscribeUrl,
        legalBusinessName: htmlConfig.legalBusinessName || contextConfig.emailTemplates.legalBusinessName,
        businessCopyrightYear: htmlConfig.businessCopyrightYear || contextConfig.emailTemplates.businessCopyrightYear,
        shouldIncludeSocialIcons: htmlConfig.shouldIncludeSocialIcons || contextConfig.emailTemplates.shouldIncludeSocialIcons,
        socialFacebook: htmlConfig.socialFacebook || socialLinks.facebook,
        socialTwitter: htmlConfig.socialTwitter || socialLinks.twitter,
        socialInstagram: htmlConfig.socialInstagram || socialLinks.instagram,
        socialLinkedin: htmlConfig.socialLinkedin || socialLinks.linkedin,
        socialYoutube: htmlConfig.socialYoutube || socialLinks.youtube,
        socialTiktok: htmlConfig.socialTiktok || socialLinks.tiktok,
        footerAllRightsReserved: htmlConfig.footerAllRightsReserved
            || translate(emailConfig.locale || 'en-us', 'emails.template.allRightsReserved'),
        footerUnsubscribePrompt: htmlConfig.footerUnsubscribePrompt
            || translate(emailConfig.locale || 'en-us', 'emails.template.unsubscribePrompt'),
        footerUnsubscribeLink: htmlConfig.footerUnsubscribeLink
            || translate(emailConfig.locale || 'en-us', 'emails.template.unsubscribeLink'),
        footerUnsubscribeReply: htmlConfig.footerUnsubscribeReply
            || translate(emailConfig.locale || 'en-us', 'emails.template.unsubscribeReply', {
                messageCategory: htmlConfig.messageCategory || 'marketing',
            }),
    };
    const renderedHtml = template(sanitizedHtmlConfig);
    const params = {
        Content: {
            Simple: {
                Body: {
                    Html: {
                        Data: renderedHtml,
                        Charset: emailConfig.charset || 'UTF-8',
                    },
                },
                Subject: {
                    Data: emailConfig.subject,
                    Charset: emailConfig.charset || 'UTF-8',
                },
            },
        },
        Destination: {
            // BccAddresses: [
            //     'STRING_VALUE',
            // ],
            // CcAddresses: [
            //     'STRING_VALUE',
            // ],
            ToAddresses: emailConfig.toAddresses,
        },
        FromEmailAddress: `"${htmlConfig.fromEmailTitle || contextConfig.emailTemplates.fromEmailTitle}" <${contextConfig.emailTemplates.fromEmail}>`,
    };

    if (!emailConfig.toAddresses?.length) {
        resolve({});
        return;
    }

    // TODO: Validate email before sending
    failsafeBlackListRequest(emailConfig.toAddresses[0]).then(([blacklistedEmails, userDetails]) => {
        // Skip if email is on bounce list or complaint list
        // Also skip if user account is unclaimed
        const emailIsBlacklisted = blacklistedEmails?.length || userDetails?.isUnclaimed;
        if (emailValidator.validate(emailConfig.toAddresses[0]) && !emailIsBlacklisted) {
            return awsSES.sendEmail(params).then((data) => {
                resolve(data);
            }).catch((err) => {
                logSpan({
                    level: 'error',
                    messageOrigin: 'API_SERVER',
                    messages: ['Error sending email', err?.message],
                    traceArgs: {
                        'email.toAddresses': emailConfig.toAddresses,
                        'error.code': err?.Code || err?.name,
                        'error.httpStatusCode': err?.$metadata?.httpStatusCode,
                    },
                });
                if (emailConfig.shouldRejectOnFailure) {
                    reject(new EmailNotSentError(err));
                    return;
                }
                // NOTE: Otherwise always resolve, even if there is an error to prevent the API from failing
                resolve(err);
            });
        }

        console.warn(`Email is blacklisted/invalid or account is unclaimed: ${emailConfig.toAddresses[0]}`);

        return resolve({});
    });
});
