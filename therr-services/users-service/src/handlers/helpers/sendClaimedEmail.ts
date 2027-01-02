import logSpan from 'therr-js-utilities/log-or-update-span';
import Store from '../../store';
import { EmailNotSentError } from '../../api/email/sendEmail';

/**
 * Send an e-mail whose once-ever message the caller has claimed in `habits.onboarding_messages`.
 * When SES refuses it, the claim is given back, so a later run tries again for as long as the
 * message is due (#3839). Any other failure keeps the claim: the e-mail may have gone out, or it
 * could not be built and would fail again.
 *
 * Always rethrows, so the caller counts an error and not an e-mail.
 */
export default async (userId: string, messageKey: string, send: () => Promise<unknown>): Promise<void> => {
    try {
        await send();
    } catch (err: any) {
        if (err instanceof EmailNotSentError && err.isRefused) {
            await Store.onboardingMessages.releaseEmailClaim(userId, messageKey).catch((releaseErr: any) => logSpan({
                level: 'error',
                messageOrigin: 'API_SERVER',
                messages: [releaseErr?.message, 'Habits digest: failed to give back the claim of a refused email'],
                traceArgs: { 'user.id': userId, messageKey },
            }));
        }
        throw err;
    }
};
