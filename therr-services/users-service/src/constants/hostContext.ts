/**
 * See ../getHostContext.ts in therr-client-web-dashboard for similar logic
 */
import { BrandVariations } from 'therr-js-utilities/constants';
import * as globalConfig from '../../../../global-config';

const isBrandValid = (brand: string) => Object.values(BrandVariations).includes(brand as BrandVariations);

interface IBrandConfig {
    host: string;

    // Branding
    brandName: string;
    brandShortName: string;
    brandGreeting: string;
    brandGoLinkText: string;
    websiteName: string;
    contactEmail: string;
    instagramHandle: string;
    facebookHandle: string;
    twitterHandle: string;
    parentHomepageName: string;
    parentHomepageUrl: string;
    parentAboutUrl: string;
    parentBlogUrl: string;
    parentBlogName: string;
    parentAppUrl: string;
    parentAppName: string;
    parentContactUrl: string;

    // Email Context
    emailTemplates: {
        brandBackgroundHexDark: string;
        brandBackgroundLight: string;
        brandAccentHex?: string;
        brandAccentHexDark?: string;
        contentBgDark?: string;
        textColorLight?: string;
        textColorDark?: string;
        footerTextColorLight?: string;
        warningColorLight?: string;
        warningColorDark?: string;
        fromEmail: string;
        fromEmailTitle: string;
        homepageLinkUri: string;
        // When set, brand-aware email links (verify, login, etc.) prefer this host
        // over the global hostFull. Lets niche apps with their own subdomain serve
        // onboarding pages without bouncing users to therr.com.
        appHostFull?: string;
        logoRelativePath: string;
        logoAltText: string;
        headerImageRelativePath?: string; // 560 x 190
        // Per-email-kind overrides of headerImageRelativePath, selected via ISendEmailHtmlConfig.headerImageVariant
        headerImageVariants?: {
            social?: string; // invites, pacts, groups
            progress?: string; // welcome, verification
        };
        footerImageRelativePath?: string; // 560 x 190
        unsubscribeUrl?: string;
        legalBusinessName: string;
        businessCopyrightYear: string;
        shouldIncludeSocialIcons?: string;
        socialLinks?: {
            facebook?: string;
            twitter?: string;
            instagram?: string;
            linkedin?: string;
            youtube?: string;
            tiktok?: string;
        };
    }
}

interface IBrandConfigs {
    [key: string]: IBrandConfig
}

const hostContext: IBrandConfigs = {
    'therr.com': {
        host: 'therr.com',

        // Branding
        brandName: 'Therr App',
        brandShortName: 'Therr',
        brandGreeting: 'Hey Therr',
        brandGoLinkText: 'Go Therr',
        websiteName: 'Therr App',
        contactEmail: 'info@therr.com',
        instagramHandle: 'therr.app',
        facebookHandle: 'therrapp',
        twitterHandle: 'therr_app',
        parentHomepageName: 'Therr App',
        parentHomepageUrl: 'https://www.therr.app',
        parentAboutUrl: 'https://www.therr.app/why.html',
        parentBlogUrl: 'https://therr.app/blog',
        parentBlogName: 'The Official \'Therr\' Blog',
        parentAppUrl: 'https://www.therr.app/',
        parentAppName: 'Therr App',
        parentContactUrl: 'https://www.therr.app/#footer',

        // Email Context
        emailTemplates: {
            brandBackgroundHexDark: '#1C7F8A',
            brandBackgroundLight: '#ffffff',
            brandAccentHex: '#1C7F8A',
            brandAccentHexDark: '#22A5B4',
            fromEmail: process.env.AWS_SES_FROM_EMAIL || 'info@therr.com',
            fromEmailTitle: 'Therr App',
            homepageLinkUri: globalConfig[process.env.NODE_ENV].hostFull,
            logoRelativePath: 'assets/images/therr-splash-logo-200.png',
            logoAltText: 'Therr logo',
            unsubscribeUrl: 'https://therr.com/emails/unsubscribe', // TODO: Build an actual route and page for this
            legalBusinessName: 'Therr Inc.',
            businessCopyrightYear: `${new Date().getFullYear()}`,
            shouldIncludeSocialIcons: 'true',
            socialLinks: {
                facebook: 'https://www.facebook.com/therrapp',
                twitter: 'https://twitter.com/therr_app',
                instagram: 'https://www.instagram.com/therr.app/',
                linkedin: 'https://www.linkedin.com/company/therr',
                youtube: 'https://www.youtube.com/@therrapp',
                tiktok: 'https://www.tiktok.com/@therr.app',
            },
        },
    },
    'habits.therr.com': {
        host: 'habits.therr.com',

        // Branding
        brandName: 'Friends with Habits',
        brandShortName: 'Friends with Habits',
        brandGreeting: 'Hey',
        brandGoLinkText: 'Open Friends with Habits',
        websiteName: 'Friends with Habits',
        contactEmail: 'info@therr.com',
        instagramHandle: 'therr.app',
        facebookHandle: 'therrapp',
        twitterHandle: 'therr_app',
        parentHomepageName: 'Friends with Habits',
        parentHomepageUrl: 'https://habits.therr.com',
        parentAboutUrl: 'https://habits.therr.com',
        parentBlogUrl: 'https://therr.app/blog',
        parentBlogName: 'The Official \'Therr\' Blog',
        parentAppUrl: 'https://habits.therr.com/',
        parentAppName: 'Friends with Habits',
        parentContactUrl: 'https://habits.therr.com/',

        // Email Context
        emailTemplates: {
            // Plum palette, copied from therr-client-web/src/views/partials/habitsTokens.hbs so the
            // colour does not change between an email and the page it opens. Email clients have no
            // CSS variables, hence the literals; tests/unit/email-habitsPalette.test.ts keeps them
            // in step. Gold is left out on purpose: button text is always white, and white on gold
            // is unreadable.
            brandBackgroundHexDark: '#2e2140', // --fwh-plum
            brandBackgroundLight: '#fbf7f1', // --fwh-cream
            brandAccentHex: '#5b4273', // --fwh-purple
            brandAccentHexDark: '#6e5c85', // --fwh-purple-mid
            contentBgDark: '#1f1630', // --fwh-plum-deep
            textColorLight: '#3a2f4a', // --fwh-text
            fromEmail: process.env.AWS_SES_FROM_EMAIL || 'info@therr.com',
            fromEmailTitle: 'Friends with Habits',
            homepageLinkUri: 'https://habits.therr.com',
            appHostFull: 'https://habits.therr.com',
            logoRelativePath: 'assets/images/habits-splash-logo-200.png',
            logoAltText: 'Friends with Habits logo',
            headerImageRelativePath: 'assets/images/habits-email-header.jpg',
            headerImageVariants: {
                social: 'assets/images/habits-email-header-friends.jpg',
                progress: 'assets/images/habits-email-header-streak.jpg',
            },
            unsubscribeUrl: 'https://habits.therr.com/emails/unsubscribe',
            legalBusinessName: 'Therr Inc.',
            businessCopyrightYear: `${new Date().getFullYear()}`,
        },
    },
    'teem-social.com': {
        host: 'teem-social.com',

        // Branding
        brandName: 'Teem App',
        brandShortName: 'Teem',
        brandGreeting: 'Hey Teem',
        brandGoLinkText: 'Teem up!',
        websiteName: 'Teem App',
        contactEmail: 'info@teem-social.com',
        instagramHandle: 'teem.app',
        facebookHandle: 'teemapp',
        twitterHandle: 'teem_app',
        parentHomepageName: 'Teem App',
        parentHomepageUrl: 'https://www.teem-social.com',
        parentAboutUrl: 'https://www.teem-social.com/',
        parentBlogUrl: 'https://therr.app/blog',
        parentBlogName: 'The Official \'Teem\' Blog',
        parentAppUrl: 'https://www.teem-social.com/',
        parentAppName: 'Teem App',
        parentContactUrl: 'https://www.teem-social.com/',

        // Email Context
        emailTemplates: {
            brandBackgroundHexDark: '#9748FF',
            brandBackgroundLight: '#ffffff',
            brandAccentHex: '#9748FF',
            brandAccentHexDark: '#B070FF',
            fromEmail: 'info@teem-social.com',
            fromEmailTitle: 'Teem App',
            homepageLinkUri: globalConfig[process.env.NODE_ENV].hostFull,
            logoRelativePath: 'assets/images/teem-splash-logo-200.png',
            logoAltText: 'Teem logo',
            unsubscribeUrl: 'https://therr.com/emails/unsubscribe', // TODO: Build an actual route and page for this
            legalBusinessName: 'Teem app by Teem Inc.',
            businessCopyrightYear: `${new Date().getFullYear()}`,
            shouldIncludeSocialIcons: 'true',
            socialLinks: {
                facebook: 'https://www.facebook.com/teemapp',
                twitter: 'https://twitter.com/teem_app',
                instagram: 'https://www.instagram.com/teem.app/',
            },
        },
    },
    'dashboard.therr.com': {
        host: 'dashboard.therr.com',

        // Branding
        brandName: 'Therr for Business',
        brandShortName: 'Therr for Biz',
        brandGreeting: 'Hey Therr',
        brandGoLinkText: 'Go Therr',
        websiteName: 'Therr for Business',
        contactEmail: 'info@therr.com',
        instagramHandle: 'therr.for.business',
        facebookHandle: 'therr.for.business',
        twitterHandle: 'therr_app',
        parentHomepageName: 'Therr for Business',
        parentHomepageUrl: 'https://business.therr.com',
        parentAboutUrl: 'https://business.therr.com/about',
        parentBlogUrl: 'https://business.therr.com/blog',
        parentBlogName: 'The Official \'Therr For Business\' Blog',
        parentAppUrl: 'https://www.therr.app/',
        parentAppName: 'Therr App',
        parentContactUrl: 'https://business.therr.com/contact',

        // Email Context
        emailTemplates: {
            brandBackgroundHexDark: '#1C7F8A',
            brandBackgroundLight: '#ffffff',
            brandAccentHex: '#1C7F8A',
            brandAccentHexDark: '#22A5B4',
            fromEmail: process.env.AWS_SES_FROM_EMAIL || 'info@therr.com',
            fromEmailTitle: 'Therr for Business',
            homepageLinkUri: globalConfig[process.env.NODE_ENV].dashboardHostFull,
            logoRelativePath: 'assets/images/therr-splash-logo-200.png',
            logoAltText: 'Therr For Business logo',
            unsubscribeUrl: 'https://dashboard.therr.com/emails/unsubscribe',
            legalBusinessName: 'Therr Inc.',
            businessCopyrightYear: `${new Date().getFullYear()}`,
        },
    },
    'adsly.app': {
        host: 'adsly.app',

        // Branding
        brandName: 'Adsly Marketing',
        brandShortName: 'Adsly,',
        brandGreeting: 'Hello',
        brandGoLinkText: 'Go Adsly',
        websiteName: 'Adsly Marketing',
        contactEmail: 'info@therr.com',
        instagramHandle: 'therr.for.business',
        facebookHandle: 'therr.for.business',
        twitterHandle: 'therr_app',
        parentHomepageName: 'Therr for Business',
        parentHomepageUrl: 'https://business.therr.com',
        parentAboutUrl: 'https://business.therr.com/about',
        parentBlogUrl: 'https://business.therr.com/blog',
        parentBlogName: 'The Official \'Therr For Business\' Blog',
        parentAppUrl: 'https://www.therr.app/',
        parentAppName: 'Therr App',
        parentContactUrl: 'https://business.therr.com/contact',

        // Email Context
        emailTemplates: {
            brandBackgroundHexDark: '#d45d1c',
            brandBackgroundLight: '#ffffff',
            brandAccentHex: '#d45d1c',
            brandAccentHexDark: '#E87A3A',
            fromEmail: process.env.AWS_SES_FROM_EMAIL || 'info@therr.com',
            fromEmailTitle: 'Adsly',
            homepageLinkUri: globalConfig[process.env.NODE_ENV].dashboardHostFull,
            logoRelativePath: 'assets/images/adsly-logo.png',
            logoAltText: 'Adsly logo',
            unsubscribeUrl: 'https://dashboard.therr.com/emails/unsubscribe',
            legalBusinessName: 'Therr Inc.',
            businessCopyrightYear: `${new Date().getFullYear()}`,
        },
    },
    'dashboard.appymeal.com': {
        host: 'dashboard.appymeal.com',

        // Branding
        brandName: 'AppyMeal',
        brandShortName: 'AppyMeal',
        brandGreeting: 'Hey',
        brandGoLinkText: 'Get Appy',
        websiteName: 'AppyMeal Marketing',
        contactEmail: 'team@appymeal.com',
        instagramHandle: 'appy_meal',
        facebookHandle: 'AppyMealApp',
        twitterHandle: 'AppyMealApp',
        parentHomepageName: 'AppyMeal',
        parentHomepageUrl: 'https://appymeal.net',
        parentAboutUrl: 'https://appymeal.net/local-restaurants',
        parentBlogUrl: 'https://appymeal.net/category/news',
        parentBlogName: 'The Official \'AppyMeal\' Blog',
        parentAppUrl: 'https://appymeal.com/',
        parentAppName: 'AppyMeal Delivery',
        parentContactUrl: 'https://appymeal.net/contact',

        // Email Context
        emailTemplates: {
            brandBackgroundHexDark: '#bf1f2e',
            brandBackgroundLight: '#ffffff',
            brandAccentHex: '#bf1f2e',
            brandAccentHexDark: '#E03040',
            fromEmail: 'team@appymeal.com',
            fromEmailTitle: 'AppyMeal',
            homepageLinkUri: 'https://dashboard.appymeal.com',
            logoRelativePath: 'assets/images/appymeal-splash-logo-200.png', // TODO
            logoAltText: 'AppyMeal logo',
            unsubscribeUrl: 'https://dashboard.appymeal.com/emails/unsubscribe', // TODO: Build an actual route and page for this
            legalBusinessName: 'AppyMeal LLC',
            businessCopyrightYear: `${new Date().getFullYear()}`,
            socialLinks: {
                facebook: 'https://www.facebook.com/AppyMealApp',
                twitter: 'https://twitter.com/AppyMealApp',
                instagram: 'https://www.instagram.com/appy_meal/',
            },
        },
    },
};

export const getHostContext = (host: string, brandVariation?: string) => {
    // Mobile or local development
    if (!host) {
        if (brandVariation && isBrandValid(brandVariation)) {
            if (brandVariation === BrandVariations.TEEM) {
                return hostContext['teem-social.com'];
            }
            if (brandVariation === BrandVariations.HABITS) {
                return hostContext['habits.therr.com'];
            }
        }
        return hostContext['therr.com'];
    }

    // For local dev fallback
    if (host === globalConfig[process.env.NODE_ENV].host) {
        // Mobile/web requests on shared therr.com SSR pod still need brand-aware
        // email branding when the client signals a niche brand. Without this,
        // Friends with Habits users get Therr-branded onboarding emails.
        if (brandVariation === BrandVariations.HABITS) {
            return hostContext['habits.therr.com'];
        }
        if (brandVariation === BrandVariations.TEEM) {
            return hostContext['teem-social.com'];
        }
        return hostContext['therr.com'];
    }

    // For local dev fallback
    if (host === globalConfig[process.env.NODE_ENV].dashboardHost) {
        return hostContext['dashboard.therr.com'];
    }

    // For incorrect or undefined host fallback
    return (hostContext[host] || hostContext['therr.com']);
};

export default hostContext;
