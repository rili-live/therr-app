import { randomBytes, randomUUID } from 'crypto';
import { BrandVariations } from 'therr-js-utilities/constants';
import logSpan from 'therr-js-utilities/log-or-update-span';
import { isSmsDestinationAllowed } from 'therr-js-utilities/sms-destination-policy';
import { isTestAccount } from 'therr-js-utilities/http';
import Store from '../store';
import sendPactInvitationEmail from '../api/email/for-social/sendPactInvitationEmail';
import twilioClient from '../api/twilio';
import translate from './translator';
import { getHostContext } from '../constants/hostContext';

// Unambiguous base32 alphabet (no 0/O, 1/I) so users can read the code off
// an email without misreading characters.
const CLAIM_CODE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const CLAIM_CODE_LENGTH = 4;
const CLAIM_TOKEN_TTL_DAYS = 14;
// 32^4 ≈ 1M live codes worst-case; with a 14-day TTL collisions on the
// partial unique index will eventually fire. Retry a handful of times before
// giving up — caller falls back to the long token-only deep link.
const CLAIM_CODE_MAX_ATTEMPTS = 5;
const PG_UNIQUE_VIOLATION = '23505';

export const generateClaimCode = (): string => {
    const bytes = randomBytes(CLAIM_CODE_LENGTH);
    let code = '';
    for (let i = 0; i < CLAIM_CODE_LENGTH; i += 1) {
        code += CLAIM_CODE_ALPHABET[bytes[i] % CLAIM_CODE_ALPHABET.length];
    }
    return `PACT-${code}`;
};

// Read env at call time, not module load. Otherwise import order vs dotenv
// (or unset env in test) silently produces undefined senders. A destination outside
// the SMS allowlist also gets no sender, which the caller already reports as undeliverable.
export const getSmsSender = (toPhoneNumber: string): string | undefined => {
    if (!isSmsDestinationAllowed(toPhoneNumber)) return undefined;
    if (toPhoneNumber.startsWith('+44')) return process.env.TWILIO_SENDER_PHONE_NUMBER_GB;
    return process.env.TWILIO_SENDER_PHONE_NUMBER;
};

export const isOnHabits = (brandVariationsJson: any): boolean => {
    if (!Array.isArray(brandVariationsJson)) return false;
    return brandVariationsJson.some((entry) => entry
        && entry.brand === BrandVariations.HABITS
        && entry.isActive !== false);
};

/**
 * The link a claim-token invite sends, shared with the seat-expiry reminder
 * (handlers/helpers/onboardingNurtureDigest.ts) so a reminder can never point somewhere the
 * original invite did not.
 */
export const buildPactClaimUrl = (whiteLabelOrigin: string, brandVariation: string, claimToken: string): string => {
    const contextConfig = getHostContext(whiteLabelOrigin, brandVariation);
    const baseHost = contextConfig.emailTemplates.appHostFull
        || contextConfig.parentHomepageUrl;
    return `${baseHost}/claim-pact/${claimToken}`;
};

export interface IDispatchPactInvitationArgs {
    pactMemberId: string;
    partnerUserId: string;
    fromUserName: string;
    habitName: string;
    brandVariation: string;
    whiteLabelOrigin: string;
    locale: string;
    /**
     * The inviter is a store-review / QA account (`isTestAccount(req.headers)`). Such an account
     * must never cause an SMS, email or push to a real user (#3073), so its invites reach only
     * other test accounts.
     */
    isActorTestAccount?: boolean;
}

export interface IDispatchPactInvitationResult {
    isOnBrand: boolean;
    claimToken?: string;
    claimCode?: string;
    invitedVia?: 'email' | 'sms' | 'push';
    /**
     * Set only when nothing was dispatched. `isOnBrand: false` on its own is ambiguous — it is
     * returned both for a successful off-brand invite and for a partner we cannot reach at all —
     * so callers that report an outcome to the user must read this (or `invitedVia`) rather than
     * treating every non-throwing call as a delivery. See `pactNudgeOutcome.classifyDispatchResult`.
     */
    undeliverableReason?: 'partnerNotFound' | 'noContactMethod' | 'testAccount' | 'accountDeactivated';
}

/**
 * Routes a pact invitation to the right channel for the recipient.
 *
 * If the partner has actively used the Habits app (brandVariations contains
 * an active 'habits' entry) the caller should fall through to the existing
 * brand-scoped push notification — this helper returns isOnBrand=true and
 * does not touch the pact_members row.
 *
 * Otherwise the partner is a Therr-only connection: we mint a claim
 * token + short code on the pact_members row and send install + claim
 * instructions via email (and SMS when a phone is on file). The brand-scoped
 * push is intentionally skipped to avoid misrouting via the Therr Firebase
 * project when the user has no Habits-scoped device token.
 */
export const dispatchPactInvitation = async (
    args: IDispatchPactInvitationArgs,
): Promise<IDispatchPactInvitationResult> => {
    const partnerRows = await Store.users.findUser(
        { id: args.partnerUserId },
        [
            'id', 'email', 'phoneNumber', 'firstName', 'isUnclaimed', 'settingsEmailInvites', 'settingsLocale', 'brandVariations', 'accessLevels',
            'settingsIsAccountSoftDeleted',
        ],
    );
    const partner: any = partnerRows?.[0];
    if (!partner) {
        return { isOnBrand: false, undeliverableReason: 'partnerNotFound' };
    }

    // Checked before any channel is chosen: a reviewer who invites a made-up phone number that
    // belongs to a stranger would otherwise send that stranger a paid SMS. The pact row is still
    // created, so the reviewer's flow completes; only the outreach is dropped.
    if (args.isActorTestAccount && !isTestAccount(partner.accessLevels)) {
        return { isOnBrand: false, undeliverableReason: 'testAccount' };
    }

    // Before the on-brand return, so a nudge is reported as not sent and its 7-day cooldown doesn't
    // start. The invite itself stands: they find it in the app if they sign in again (#3850).
    if (partner.settingsIsAccountSoftDeleted) {
        return { isOnBrand: false, undeliverableReason: 'accountDeactivated' };
    }

    if (isOnHabits(partner.brandVariations)) {
        return { isOnBrand: true };
    }

    const claimToken = randomUUID();
    const claimTokenExpiresAt = new Date(Date.now() + CLAIM_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000);

    const hasEmail = !!partner.email && !partner.isUnclaimed;
    const hasPhone = !!partner.phoneNumber;
    if (!hasEmail && !hasPhone) {
        return { isOnBrand: false, undeliverableReason: 'noContactMethod' };
    }

    const invitedVia: 'email' | 'sms' = hasEmail ? 'email' : 'sms';

    // Resolved here, before anything is persisted, because `getSmsSender` returns undefined
    // whenever no Twilio number is configured for the recipient's country. The SMS branch below
    // then sends nothing at all, and returning `invitedVia: 'sms'` regardless would report a
    // delivery that never happened — exactly the ambiguity `undeliverableReason` exists to close.
    const smsSender = invitedVia === 'sms' ? getSmsSender(partner.phoneNumber) : undefined;
    if (invitedVia === 'sms' && !smsSender) {
        return { isOnBrand: false, undeliverableReason: 'noContactMethod' };
    }

    let claimCode = generateClaimCode();
    let attempt = 0;
    let persisted = false;
    while (!persisted && attempt < CLAIM_CODE_MAX_ATTEMPTS) {
        try {
            // eslint-disable-next-line no-await-in-loop
            await Store.pactMembers.update(args.pactMemberId, {
                claimToken,
                claimCode,
                claimTokenExpiresAt,
                invitedVia,
            });
            persisted = true;
        } catch (err: any) {
            if (err?.code !== PG_UNIQUE_VIOLATION) {
                throw err;
            }
            attempt += 1;
            claimCode = generateClaimCode();
        }
    }
    if (!persisted) {
        // Token-only fallback: write the row without a code so the deep-link
        // path still works, even if the human-readable code path is unavailable
        // for this invite.
        await Store.pactMembers.update(args.pactMemberId, {
            claimToken,
            claimCode: null,
            claimTokenExpiresAt,
            invitedVia,
        });
        claimCode = '';
    }

    const partnerLocale = partner.settingsLocale || args.locale || 'en-us';
    const contextConfig = getHostContext(args.whiteLabelOrigin, args.brandVariation);
    const claimUrl = buildPactClaimUrl(args.whiteLabelOrigin, args.brandVariation, claimToken);
    const hasCode = !!claimCode;

    // Single-channel delivery: email is preferred, SMS is the fallback only
    // when the partner has no email on file. Sending both on every invite
    // doubles cost and feels spammy; the chosen channel matches `invitedVia`.
    if (invitedVia === 'email') {
        sendPactInvitationEmail({
            subject: translate(partnerLocale, 'emails.pactInvitation.header', { fromName: args.fromUserName }),
            locale: partnerLocale,
            toAddresses: [partner.email],
            agencyDomainName: args.whiteLabelOrigin,
            brandVariation: args.brandVariation,
        }, {
            fromName: args.fromUserName,
            toName: partner.firstName || '',
            habitName: args.habitName,
            claimUrl,
            claimCode,
        }).catch((err) => {
            logSpan({
                level: 'error',
                messageOrigin: 'API_SERVER',
                messages: ['Failed to send pact invitation email'],
                traceArgs: {
                    'error.message': err?.message,
                    pactMemberId: args.pactMemberId,
                },
            });
        });
    } else if (invitedVia === 'sms') {
        const smsBody = translate(
            partnerLocale,
            hasCode ? 'invites.pact.sms' : 'invites.pact.smsTokenOnly',
            hasCode
                ? {
                    fromName: args.fromUserName,
                    habitName: args.habitName,
                    brandName: contextConfig.brandName,
                    claimUrl,
                    claimCode,
                }
                : {
                    fromName: args.fromUserName,
                    habitName: args.habitName,
                    brandName: contextConfig.brandName,
                    claimUrl,
                },
        );
        twilioClient.messages.create({
            body: smsBody,
            to: partner.phoneNumber,
            from: smsSender,
        }).catch((err: any) => {
            logSpan({
                level: 'error',
                messageOrigin: 'API_SERVER',
                messages: ['Failed to send pact invitation SMS'],
                traceArgs: {
                    'error.message': err?.message,
                    pactMemberId: args.pactMemberId,
                },
            });
        });
    }

    return {
        isOnBrand: false,
        claimToken,
        claimCode,
        invitedVia,
    };
};

export default dispatchPactInvitation;
