import { BrandVariations, PushNotifications } from 'therr-js-utilities/constants';
import { isTestAccount } from 'therr-js-utilities/http';
import logSpan from 'therr-js-utilities/log-or-update-span';
import Store from '../../store';
import { IHandedOverChallenge, IHandedOverPact } from '../../store/handOverSharedHabitsSql';
import enqueueNotification from '../../utilities/enqueueNotification';
import { resolveHabitDisplayName, resolveUserDisplayName } from '../../utilities/notificationNames';
import { pactHandedOverDedupeKey } from '../../utilities/openPacts';

/**
 * Tells people that a pact or challenge passed to another member. Either its host left: they deleted
 * their account (handlers/users.ts), or had taken it over themselves and moved on (handlers/pacts.ts,
 * handlers/challenges.ts). Or a pact's host chose who runs it next and stayed (`isHostStaying`). The
 * digest's handoff of a quiet creator's pact tells its own people (openPactHandoff.ts).
 *
 * Nothing here throws. The handover is already saved, and a push must not fail it.
 */

/**
 * The locale of each person who may be told. The queue worker sends without the leaving person's
 * access levels, so the rule that a test account never reaches a real person (#3073) applies here.
 */
const getRecipientLocales = async (userIds: string[], isFromTestAccount: boolean): Promise<Map<string, string>> => {
    const rows = await Store.users.findUsers({ ids: userIds }, ['id', 'settingsLocale', 'accessLevels']);
    return new Map(rows
        .filter((row: any) => !isFromTestAccount || isTestAccount(row.accessLevels))
        .map((row: any) => [row.id, row.settingsLocale || 'en-us']));
};

const logFailure = (err: any, message: string, traceArgs: Record<string, string>) => logSpan({
    level: 'error',
    messageOrigin: 'API_SERVER',
    messages: [message],
    traceArgs: { 'error.message': err?.message, ...traceArgs },
});

/** The new host is told what is theirs now, and everyone else still in the pact who hosts it. */
export const notifyPactHandedOver = async (
    pact: IHandedOverPact,
    formerHostId: string,
    isFromTestAccount: boolean,
    now: Date = new Date(),
    { isHostStaying = false }: { isHostStaying?: boolean } = {},
): Promise<void> => {
    if (pact.status !== 'active') {
        return;
    }
    const hostId = pact.creatorUserId;

    try {
        const members = await Store.pactMembers.getByPactId(pact.id);
        const partnerIds: string[] = members
            .filter((member: any) => member.status === 'active' && member.userId !== hostId && member.userId !== formerHostId)
            .map((member: any) => member.userId);
        const [hostName, habitName, locales, formerHostName] = await Promise.all([
            resolveUserDisplayName(hostId),
            resolveHabitDisplayName(pact.habitGoalId),
            getRecipientLocales([hostId, ...partnerIds], isFromTestAccount),
            isHostStaying ? resolveUserDisplayName(formerHostId) : '',
        ]);
        // A host who is still in the pact is named to whoever they chose. Everyone else hears who hosts now.
        const newHost = { id: hostId, userName: hostName };
        const hostNotice = isHostStaying
            ? { reason: 'hostPassed', fromUser: { id: formerHostId, userName: formerHostName } }
            : { reason: partnerIds.length ? 'hostLeft' : 'partnerLeft', fromUser: newHost };
        const queue = (
            audience: 'host' | 'partner',
            toUserId: string,
            { reason, fromUser }: { reason: string; fromUser: { id: string; userName: string } },
        ) => locales.has(toUserId) && enqueueNotification({
            // Pacts exist only in Friends with Habits. An account can be deleted from the Therr app too.
            brandVariation: BrandVariations.HABITS,
            toUserId,
            type: PushNotifications.Types.pactJoinApproved,
            dedupeKey: pactHandedOverDedupeKey(audience, pact.id, pact.handedOverAt || now),
            payload: {
                pactId: pact.id,
                habitName,
                fromUser,
                pactJoinApprovedReason: reason,
                locale: locales.get(toUserId),
            },
        });

        await Promise.all([
            queue('host', hostId, hostNotice),
            ...partnerIds.map((partnerId) => queue('partner', partnerId, { reason: 'handoffPartner', fromUser: newHost })),
        ]);
    } catch (err: any) {
        logFailure(err, 'Failed to tell the members of a pact who hosts it now', { 'pact.id': pact.id });
    }
};

/** Only the new host is told: for everyone else on the board nothing changes. */
export const notifyChallengeHandedOver = async (
    challenge: IHandedOverChallenge,
    formerHostId: string,
    isFromTestAccount: boolean,
    now: Date = new Date(),
): Promise<void> => {
    if (!challenge.isRunning) {
        return;
    }
    const hostId = challenge.creatorUserId;

    try {
        const [habitName, locales] = await Promise.all([
            challenge.title || resolveHabitDisplayName(challenge.habitGoalId),
            getRecipientLocales([hostId], isFromTestAccount),
        ]);
        if (!locales.has(hostId)) {
            return;
        }
        await enqueueNotification({
            brandVariation: BrandVariations.HABITS,
            toUserId: hostId,
            type: PushNotifications.Types.challengeJoined,
            // The day, because a former host can rejoin, host it again and leave again.
            dedupeKey: `challenge-handed-over:${challenge.id}:${formerHostId}:${now.toISOString().slice(0, 10)}`,
            payload: {
                habitName,
                joinToken: challenge.joinToken,
                challengeJoinedReason: 'handoffHost',
                locale: locales.get(hostId),
            },
        });
    } catch (err: any) {
        logFailure(err, 'Failed to tell a challenge\'s new host', { 'challenge.id': challenge.id });
    }
};
