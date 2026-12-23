import { Share } from 'react-native';
import { PactsService } from 'therr-react/services';
import { IPact } from 'therr-react/types';
import { getNonTerminalPactMemberIds } from '../routes/Habits/pactState';
import { buildPactInviteShareMessage, buildPactLinkShareUrl } from './pactInviteShare';

/** Mirrors users-service `MAX_OPEN_PACT_MEMBERS`, which refuses a link for a full pact. */
export const MAX_PACT_MEMBERS = 6;

/** Whether the pact has a seat a link could give away. The caller checks who may share it. */
export const hasSeatForPactLink = (pact: IPact): boolean => getNonTerminalPactMemberIds(pact).length < MAX_PACT_MEMBERS;

/**
 * Shares the link that puts whoever opens it first into this pact, account or not (#3009). Creator
 * only. The server hands back the same link until somebody claims it, so sharing again is safe.
 *
 * Rejects when the server gives no link. Resolves false when the share sheet was dismissed, which
 * only iOS reports: Android answers `sharedAction` as soon as the sheet opens.
 */
export const sharePactLink = async ({
    pactId, habitName, locale, translate,
}: {
    pactId: string;
    habitName?: string | null;
    locale: string;
    translate: (key: string, params?: any) => string;
}): Promise<boolean> => {
    const { data } = await PactsService.createLinkSeat(pactId);
    if (!data?.url) {
        throw new Error('missing pact link');
    }
    const shareUrl = buildPactLinkShareUrl(data.url, locale, habitName);

    try {
        const result = await Share.share({
            message: buildPactInviteShareMessage(translate, { habitName, shareUrl }),
            url: shareUrl,
            title: translate('forms.createConnection.shareLink.title'),
        });
        return result?.action === Share.sharedAction;
    } catch {
        return false;
    }
};
