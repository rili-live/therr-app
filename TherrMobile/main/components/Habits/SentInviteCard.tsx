import React from 'react';
import {
    View, Text, Pressable, Share, ActivityIndicator,
} from 'react-native';
import FontAwesome5Icon from 'react-native-vector-icons/FontAwesome5';
import { IPact } from 'therr-react/types';
import { ITherrThemeColors } from '../../styles/themes';
import { buildPactInviteShareMessage, buildPactInviteShareUrl } from '../../utilities/pactInviteShare';
import { hoursDaysOrYearsSince } from '../../utilities/formatDate';
import { getSentInviteState, isPactWithoutInvitee } from '../../utilities/pactInviteState';
import { sharePactLink } from '../../utilities/pactLinkShare';
import NudgePoke from './NudgePoke';

/** A poke older than this is history, not a moment. */
const NUDGE_POKE_FRESH_MS = 3000;

/** Where a row sits in its group, so consecutive rows render as one card. */
export type PactGroupRowPosition = 'only' | 'first' | 'middle' | 'last';

interface ISentInviteCardProps {
    pact: IPact;
    locale: string;
    currentUserId?: string;
    userName: string;
    /** Defaults to `only`: a self-contained card. The Pacts view passes each row's place in "Waiting on friends". */
    groupPosition?: PactGroupRowPosition;
    isNudging?: boolean;
    /** Partners a nudge came back undeliverable for (see `getSentInviteState`). */
    unreachableUserIds?: string[];
    onNudge?: (pact: IPact) => void;
    /**
     * `Date.now()` of a delivered nudge on this pact: plays the poke. Ignored once it is a few
     * seconds old, so a card remounted later (a tab switch) does not replay it.
     */
    nudgePokeKey?: number;
    onInviteSomeoneElse?: (pact: IPact) => void;
    themeHabits: { colors: ITherrThemeColors; styles: any };
    translate: (key: string, params?: any) => string;
    onPress?: () => void;
}

const ACTION_HIT_SLOP = { top: 4, bottom: 4, left: 4, right: 4 };

const getInitials = (label: string): string => {
    const words = label.trim().split(/\s+/).filter(Boolean);
    const letters = words.length > 1 ? `${words[0][0]}${words[1][0]}` : (words[0] || '?').slice(0, 2);
    return letters.toUpperCase();
};

/**
 * One sent invite, as a compact row in the Pacts view's "Waiting on friends" group (#3460):
 * initials, habit name, "Sam · invited 2 days ago", and one action — Nudge, or Invite someone else
 * once a nudge has gone unanswered for a day or can't be delivered — plus a share icon. Full-size cards made three sent
 * invites fill the screen and pushed "All pacts" below the fold. Tapping the row opens PactDetail.
 */
const SentInviteCard: React.FC<ISentInviteCardProps> = ({
    pact,
    locale,
    currentUserId,
    userName,
    groupPosition = 'only',
    isNudging,
    unreachableUserIds,
    onNudge,
    nudgePokeKey,
    onInviteSomeoneElse,
    themeHabits,
    translate,
    onPress,
}) => {
    const {
        partnerMember,
        invitedAt,
        nudgedAt,
        canNudge,
        nudgeSentRecently,
        showRecoveryPath,
    } = getSentInviteState(pact, currentUserId, Date.now(), unreachableUserIds);
    const partnerLabel = partnerMember?.firstName
        || partnerMember?.userName
        || translate('pages.pacts.partnerFallback');
    const habitName = pact.habitGoalName || translate('pages.pacts.defaultTitle');
    const styles = themeHabits.styles;
    const isFirst = groupPosition === 'first' || groupPosition === 'only';
    const isLast = groupPosition === 'last' || groupPosition === 'only';

    // Waiting on a share link (#3009) or a join request: there is nobody to nudge, and the link
    // worth sharing is the pact's own rather than an invite to the app.
    const hasNoInvitee = isPactWithoutInvitee(pact);

    const shareAppInvite = () => {
        const shareUrl = buildPactInviteShareUrl(locale, userName, pact.habitGoalName);
        Share.share({
            message: buildPactInviteShareMessage(translate, { habitName: pact.habitGoalName, shareUrl }),
            url: shareUrl,
            title: translate('pages.pacts.outgoing.nudgeShareTitle'),
        }).catch(() => {});
    };

    const handleShareInvite = () => {
        if (hasNoInvitee) {
            sharePactLink({ pactId: pact.id, habitName: pact.habitGoalName, locale, translate })
                .catch(() => shareAppInvite());
            return;
        }
        shareAppInvite();
    };

    const renderAction = () => {
        if (hasNoInvitee) {
            return null;
        }

        if (canNudge && !!onNudge) {
            return (
                <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={translate('pages.pacts.outgoing.sendNudge')}
                    accessibilityState={{ busy: !!isNudging, disabled: !!isNudging }}
                    disabled={isNudging}
                    hitSlop={ACTION_HIT_SLOP}
                    onPress={() => onNudge(pact)}
                    style={({ pressed }) => [
                        styles.pactGroupRowAction,
                        pressed && styles.pactCardInviteButtonPressed,
                    ]}
                >
                    {isNudging
                        ? <ActivityIndicator color={themeHabits.colors.onBrand} size="small" />
                        : (
                            <>
                                <FontAwesome5Icon name="hand-point-right" size={12} color={themeHabits.colors.onBrand} />
                                <Text style={styles.pactGroupRowActionText} numberOfLines={1}>
                                    {translate('pages.pacts.outgoing.sendNudge')}
                                </Text>
                            </>
                        )}
                </Pressable>
            );
        }

        if (showRecoveryPath && !!onInviteSomeoneElse) {
            return (
                <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={translate('pages.pacts.outgoing.inviteSomeoneElse')}
                    hitSlop={ACTION_HIT_SLOP}
                    onPress={() => onInviteSomeoneElse(pact)}
                    style={({ pressed }) => [
                        styles.pactGroupRowAction,
                        pressed && styles.pactCardInviteButtonPressed,
                    ]}
                >
                    <FontAwesome5Icon name="user-plus" size={12} color={themeHabits.colors.onBrand} />
                    <Text style={styles.pactGroupRowActionText} numberOfLines={2}>
                        {translate('pages.pacts.outgoing.inviteSomeoneElse')}
                    </Text>
                </Pressable>
            );
        }

        return null;
    };

    return (
        <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${habitName}, ${partnerLabel}`}
            style={({ pressed }) => [
                styles.pactGroupRow,
                isFirst ? styles.pactGroupRowFirst : styles.pactGroupRowDivider,
                isLast && styles.pactGroupRowLast,
                pressed && styles.pactGroupRowPressed,
            ]}
            onPress={onPress}
        >
            <View style={styles.pactGroupRowAvatar}>
                <Text style={styles.pactGroupRowAvatarText}>{getInitials(partnerLabel)}</Text>
            </View>
            <View style={styles.pactGroupRowBody}>
                <Text style={styles.pactGroupRowTitle} numberOfLines={1}>
                    {habitName}
                </Text>
                <Text style={styles.pactGroupRowSubtitle} numberOfLines={1}>
                    {partnerLabel}
                    {' · '}
                    {translate('pages.pacts.outgoing.invitedTimeAgo', {
                        timeAgo: hoursDaysOrYearsSince(invitedAt, translate),
                    })}
                </Text>
                {nudgeSentRecently && (
                    <Text style={styles.pactGroupRowNudgedText} numberOfLines={1}>
                        {'✓ '}
                        {translate('pages.pacts.outgoing.nudgeSentTimeAgo', {
                            timeAgo: hoursDaysOrYearsSince(nudgedAt as Date, translate),
                        })}
                    </Text>
                )}
            </View>
            {!!nudgePokeKey && Date.now() - nudgePokeKey < NUDGE_POKE_FRESH_MS && (
                <NudgePoke key={nudgePokeKey} color={themeHabits.colors.brand} />
            )}
            {renderAction()}
            {/* Sharing is the fallback path, so it is an icon beside the row's one filled action. */}
            <Pressable
                accessibilityRole="button"
                accessibilityLabel={translate('pages.pacts.outgoing.shareInviteButton')}
                onPress={handleShareInvite}
                style={({ pressed }) => [
                    styles.pactGroupRowIconButton,
                    pressed && styles.pactCardInviteButtonPressed,
                ]}
            >
                <FontAwesome5Icon name="share-alt" size={15} color={themeHabits.colors.brand} />
            </Pressable>
        </Pressable>
    );
};

export default SentInviteCard;
