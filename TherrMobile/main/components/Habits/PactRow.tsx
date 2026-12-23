import React from 'react';
import {
    View, Text, Pressable, ActivityIndicator, StyleSheet,
} from 'react-native';
import FontAwesome5Icon from 'react-native-vector-icons/FontAwesome5';
import { IPact } from 'therr-react/types';
import { ITherrThemeColors } from '../../styles/themes';
import {
    getOtherMemberNames, isPactRenewable, isPactSuperseded,
} from '../../routes/Habits/pactState';
import { formatUnreadCount } from '../../routes/Pacts/pactChatState';
import { getCardAccessibility } from '../../utilities/cardAccessibility';
import { isOpenPactAwaitingPartners } from '../../utilities/pactInviteState';
import { BRAND_WHITE } from '../../styles/themes/brandConstants';
import { getStatusText } from './PactCard';
import { formatSubtitleNames } from './HabitCard';
import { PactGroupRowPosition } from './SentInviteCard';

const localStyles = StyleSheet.create({
    unreadBadge: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingVertical: 2,
        paddingHorizontal: 8,
        borderRadius: 11,
        marginLeft: 4,
    },
    unreadBadgeText: {
        fontSize: 12,
        fontWeight: '700',
        color: BRAND_WHITE,
        marginLeft: 4,
    },
    lineageLink: {
        flexDirection: 'row',
        alignItems: 'center',
        alignSelf: 'flex-start',
        minHeight: 24,
        marginTop: 2,
    },
    lineageText: {
        fontSize: 12,
        marginHorizontal: 4,
    },
});

const ACTION_HIT_SLOP = { top: 4, bottom: 4, left: 4, right: 4 };

const getInitials = (label: string): string => {
    const words = label.trim().split(/\s+/).filter(Boolean);
    const letters = words.length > 1 ? `${words[0][0]}${words[1][0]}` : (words[0] || '?').slice(0, 2);
    return letters.toUpperCase();
};

interface IPactRowProps {
    pact: IPact;
    currentUserId?: string;
    /** Defaults to `only`: a self-contained card. The Pacts view passes each row's place in "All pacts". */
    groupPosition?: PactGroupRowPosition;
    onPress?: () => void;
    onRenew?: () => void;
    isRenewPending?: boolean;
    onViewSourcePact?: (sourcePactId: string) => void;
    onViewSuccessorPact?: (successorPactId: string) => void;
    themeHabits: { colors: ITherrThemeColors; styles: any };
    translate: (key: string, params?: any) => string;
}

/**
 * The subtitle: status, the renewal cycle past the first, then who else is in the pact —
 * "Active · Cycle 2 · with Sam, Jo +1".
 */
export const getPactRowSubtitle = (
    pact: IPact,
    currentUserId: string | undefined,
    translate: (key: string, params?: any) => string,
): string => {
    const parts = [getStatusText(pact.status, translate, false, isOpenPactAwaitingPartners(pact))];
    const cycleNumber = pact.renewalCycleNumber || 1;
    if (cycleNumber > 1) {
        parts.push(translate('pages.pacts.renew.cycleLabel', { number: cycleNumber }));
    }
    const names = getOtherMemberNames(pact, currentUserId);
    if (names.length) {
        parts.push(translate('pages.pacts.rowWithNames', { names: formatSubtitleNames(names) }));
    }
    return parts.join(' · ');
};

/**
 * One pact in the Pacts view's "All pacts" group, as a compact row (#3460): initials, habit name,
 * "Active · with Sam", the unread chat count, the renewal link, and Re-commit on a pact whose cycle
 * has ended. The full card's streak comparison and together badge are left to PactDetail, one tap
 * away, so the list stays a list. Tapping the row opens PactDetail.
 */
const PactRow: React.FC<IPactRowProps> = ({
    pact,
    currentUserId,
    groupPosition = 'only',
    onPress,
    onRenew,
    isRenewPending,
    onViewSourcePact,
    onViewSuccessorPact,
    themeHabits,
    translate,
}) => {
    const styles = themeHabits.styles;
    const isFirst = groupPosition === 'first' || groupPosition === 'only';
    const isLast = groupPosition === 'last' || groupPosition === 'only';
    const habitName = pact.habitGoalName || translate('pages.pacts.defaultTitle');
    const otherNames = getOtherMemberNames(pact, currentUserId);
    const subtitle = getPactRowSubtitle(pact, currentUserId, translate);
    const unreadLabel = formatUnreadCount(pact.unreadMessageCount);
    const showRenew = !!onRenew && isPactRenewable(pact);
    const cardAccessibility = getCardAccessibility(`${habitName}, ${subtitle}`, onPress);

    const renderLineageLink = () => {
        const isSuperseded = isPactSuperseded(pact);
        const targetPactId = isSuperseded ? pact.supersededByPactId : pact.renewedFromPactId;
        if (!targetPactId) {
            return null;
        }
        const onPressTarget = isSuperseded ? onViewSuccessorPact : onViewSourcePact;
        const label = translate(isSuperseded ? 'pages.pacts.renew.continuedAs' : 'pages.pacts.renew.extendedFrom');
        const content = (
            <>
                <FontAwesome5Icon name="history" size={10} color={themeHabits.colors.onSurfaceMuted} />
                <Text
                    style={[localStyles.lineageText, { color: themeHabits.colors.onSurfaceMuted }]}
                    numberOfLines={1}
                >
                    {label}
                </Text>
                {!!onPressTarget && (
                    <FontAwesome5Icon name="chevron-right" size={9} color={themeHabits.colors.onSurfaceMuted} />
                )}
            </>
        );

        if (!onPressTarget) {
            return <View style={localStyles.lineageLink}>{content}</View>;
        }

        return (
            <Pressable
                accessibilityRole="link"
                accessibilityLabel={label}
                hitSlop={ACTION_HIT_SLOP}
                // Stops the tap reaching the row's own onPress, which would open this pact instead.
                onPress={(event) => {
                    event.stopPropagation();
                    onPressTarget(targetPactId as string);
                }}
                style={localStyles.lineageLink}
            >
                {content}
            </Pressable>
        );
    };

    return (
        <Pressable
            {...cardAccessibility.card}
            style={({ pressed }) => [
                styles.pactGroupRow,
                isFirst ? styles.pactGroupRowFirst : styles.pactGroupRowDivider,
                isLast && styles.pactGroupRowLast,
                pressed && styles.pactGroupRowPressed,
            ]}
            onPress={onPress}
        >
            <View style={styles.pactGroupRowAvatar}>
                <Text style={styles.pactGroupRowAvatarText}>{getInitials(otherNames[0] || habitName)}</Text>
            </View>
            <View style={styles.pactGroupRowBody}>
                <View {...cardAccessibility.summary}>
                    <Text style={styles.pactGroupRowTitle} numberOfLines={1}>
                        {habitName}
                    </Text>
                    <Text style={styles.pactGroupRowSubtitle} numberOfLines={2}>
                        {subtitle}
                    </Text>
                </View>
                {renderLineageLink()}
            </View>
            {!!unreadLabel && (
                <View
                    accessible
                    accessibilityLabel={translate('pages.pactChat.unreadAccessibility', { count: pact.unreadMessageCount })}
                    style={[localStyles.unreadBadge, { backgroundColor: themeHabits.colors.brand }]}
                >
                    <FontAwesome5Icon name="comment" size={10} color={BRAND_WHITE} solid />
                    <Text style={localStyles.unreadBadgeText}>{unreadLabel}</Text>
                </View>
            )}
            {showRenew && (
                <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={translate('pages.pacts.renew.cta', { days: pact.durationDays })}
                    accessibilityState={{ busy: !!isRenewPending, disabled: !!isRenewPending }}
                    disabled={isRenewPending}
                    hitSlop={ACTION_HIT_SLOP}
                    onPress={onRenew}
                    style={({ pressed }) => [
                        styles.pactGroupRowAction,
                        pressed && styles.pactCardInviteButtonPressed,
                    ]}
                >
                    {isRenewPending
                        ? <ActivityIndicator color={themeHabits.colors.onBrand} size="small" />
                        : (
                            <>
                                <FontAwesome5Icon name="redo" size={12} color={themeHabits.colors.onBrand} />
                                <Text style={styles.pactGroupRowActionText} numberOfLines={1}>
                                    {translate('pages.pacts.renew.ctaShort')}
                                </Text>
                            </>
                        )}
                </Pressable>
            )}
        </Pressable>
    );
};

export default PactRow;
