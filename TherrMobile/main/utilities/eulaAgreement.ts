import { Platform } from 'react-native';

/**
 * Whether the signed-in person still has to accept the EULA. App Store Guideline 1.2 wants the terms accepted before
 * anyone can post. Signing up records acceptance, but an account the server creates for someone invited by email
 * starts without it, and that person never sees the sign-up form.
 */
const isEulaAgreementNeeded = (user: any): boolean => Platform.OS === 'ios'
    && !!user?.isAuthenticated
    && !!user?.details?.id
    && !user.details.hasAgreedToTerms;

export {
    isEulaAgreementNeeded,
};
