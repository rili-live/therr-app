import React, { useEffect } from 'react';
import { View, Text, Pressable } from 'react-native';
import Animated, {
    ReduceMotion,
    useAnimatedStyle,
    useSharedValue,
    withSequence,
    withSpring,
    withTiming,
} from 'react-native-reanimated';
import MaterialIcon from 'react-native-vector-icons/MaterialIcons';
import { getPledgeCharity } from 'therr-js-utilities/constants';
import { IPactMember } from 'therr-react/types';
import { Avatar } from '../BaseAvatar';
import { getUserImageUri } from '../../utilities/content';
import { ITherrThemeColors } from '../../styles/themes';
import {
    formatPledgeAmount, formatPledgeWeek, getValidPledge, getValidPledgeMiss,
} from '../../utilities/pactPledge';
import useReduceMotion from '../Motion/useReduceMotion';
import {
    ease, FADE_MS, POP_IN_MS, POP_SCALE, POP_SPRING,
} from '../Motion/motion';

interface IPactMemberRowProps {
    member: IPactMember;
    /** Divider above the row — omitted on the first row of the card. */
    isDivided?: boolean;
    onPress: () => void;
    /**
     * Cheers this member on (#3862). Shown only when the server said whether they were cheered today,
     * so an older one, which would accept a cheer and deliver nothing, gets no button.
     */
    onCheerPress?: () => void;
    /** A cheer to this member is on its way. */
    isCheering?: boolean;
    /** Omitted when direct messaging is unavailable for the brand. */
    onMessagePress?: () => void;
    /** Creator-only. Present makes this member removable from the pact. */
    onRemovePress?: () => void;
    /**
     * This partner's check-in is new since the user last looked (#3423): the check pops in and the
     * avatar ring fills, once. Without it a checked-in row renders settled.
     */
    isArrival?: boolean;
    locale?: string;
    themeHabits: {
        colors: ITherrThemeColors;
        styles: any;
    };
    translate: (key: string, params?: any) => string;
}

const getMemberName = (
    member: IPactMember,
    translate: (key: string, params?: any) => string,
): string => {
    const fullName = [member.firstName, member.lastName].filter(Boolean).join(' ');
    return fullName || member.userName || translate('pages.pacts.partnerFallback');
};

const getMemberInitials = (member: IPactMember): string => {
    const initials = `${member.firstName?.[0] || ''}${member.lastName?.[0] || ''}`;
    return (initials || member.userName?.[0] || '?').toUpperCase();
};

/**
 * Whether this member checked in today, when the server is new enough to say.
 *
 * Read defensively rather than off the `IPactMember` type: users-service began
 * deriving `checkedInToday` after this screen shipped, so a client talking to an
 * older service gets `undefined`. That must render as *nothing* — silently
 * treating "unknown" as `false` would show a green-dot-less row that reads as
 * "they missed today", which is the one wrong thing this indicator can say.
 */
const getCheckedInToday = (member: IPactMember): boolean | undefined => (
    member as IPactMember & { checkedInToday?: boolean }
).checkedInToday;

const getMemberMeta = (
    member: IPactMember,
    translate: (key: string, params?: any) => string,
): string => {
    const role = translate(`pages.pacts.memberRole.${member.role}`);
    // Statuses come from habits.pact_members.status. Anything unrecognized
    // falls back to the raw value rather than rendering a missing-key string.
    const knownStatuses = ['pending', 'active', 'completed', 'left', 'removed'];
    const status = knownStatuses.includes(member.status)
        ? translate(`pages.pacts.memberStatus.${member.status}`)
        : member.status;

    // The streak belongs on the row for an active member and nowhere else: on a
    // pending invite there is no shared streak yet, and on someone who left it
    // is a number about a habit they are no longer keeping with you.
    const streak = member.status === 'active' && member.currentStreak > 0
        ? translate('pages.pacts.memberStreak', { count: member.currentStreak })
        : '';

    return [role, status, streak].filter(Boolean).join(' · ');
};

const PactMemberRow: React.FC<IPactMemberRowProps> = ({
    member,
    isDivided,
    onPress,
    onCheerPress,
    isCheering = false,
    onMessagePress,
    onRemovePress,
    isArrival = false,
    locale,
    themeHabits,
    translate,
}) => {
    const isReduceMotion = useReduceMotion();
    const name = getMemberName(member, translate);
    // What `@` needs to tag them in the pact's chat. Not repeated when it already stands in for the name.
    const handle = member.userName && member.userName !== name ? `@${member.userName}` : '';
    // A partner's pledge is what makes it a pledge: someone they chose can see it. Shown only
    // while they are in the pact, like the streak.
    const pledge = member.status === 'active' ? getValidPledge(member) : null;
    // The latest missed week they gave for. Kept after the pact ends, when the answer often comes, but
    // not for someone who left or was removed.
    const honouredPledge = ['active', 'completed'].includes(member.status)
        ? getValidPledgeMiss(member.honouredPledge)
        : null;
    const checkedInToday = getCheckedInToday(member);
    // Only meaningful for someone actually in the pact today.
    const showTodayState = member.status === 'active' && checkedInToday !== undefined;
    const isCheckedInState = showTodayState && checkedInToday === true;

    // Settled at 1. An arrival starts the check and the ring from nothing and plays them in.
    const arrival = useSharedValue(1);
    const ringOpacity = useSharedValue(1);
    const shouldPlayArrival = isArrival && isCheckedInState;
    useEffect(() => {
        if (!shouldPlayArrival) {
            return;
        }
        if (isReduceMotion) {
            ringOpacity.value = 0;
            ringOpacity.value = withTiming(1, { duration: FADE_MS, reduceMotion: ReduceMotion.Never });
            return;
        }
        arrival.value = 0;
        ringOpacity.value = 0;
        arrival.value = withSequence(
            withTiming(POP_SCALE, { duration: POP_IN_MS * 2, easing: ease.outBack }),
            withSpring(1, POP_SPRING),
        );
        ringOpacity.value = withTiming(1, { duration: POP_IN_MS * 3, easing: ease.outCubic });
        // The shared values are stable refs; this plays once per arrival.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [shouldPlayArrival]);
    const badgeAnimatedStyle = useAnimatedStyle(() => ({
        transform: [{ scale: arrival.value }],
        opacity: Math.min(1, arrival.value * 2) * ringOpacity.value,
    }));
    const ringAnimatedStyle = useAnimatedStyle(() => ({
        opacity: ringOpacity.value,
        transform: [{ scale: 0.8 + 0.2 * ringOpacity.value }],
    }));

    const canCheer = !!onCheerPress && member.cheeredToday !== undefined;
    const isStacked = canCheer && !!onMessagePress && !!onRemovePress;

    return (
        <View style={[
            themeHabits.styles.pactMemberRow,
            isStacked && themeHabits.styles.pactMemberRowStacked,
            isDivided && themeHabits.styles.pactMemberRowDivided,
        ]}>
            <Pressable
                accessibilityRole="button"
                accessibilityLabel={translate('pages.pacts.viewProfileOf', { name })}
                onPress={onPress}
                style={({ pressed }) => [
                    themeHabits.styles.pactMemberRowLink,
                    isStacked && themeHabits.styles.pactMemberRowLinkStacked,
                    pressed && themeHabits.styles.pactPressedSurface,
                ]}
            >
                <View>
                    <Avatar
                        title={getMemberInitials(member)}
                        rounded
                        size="small"
                        source={{
                            uri: getUserImageUri({
                                details: { id: member.userId, media: member.userMedia },
                            }, 100),
                        }}
                    />
                    {isCheckedInState && (
                        <Animated.View
                            pointerEvents="none"
                            testID="pact-member-checked-in-ring"
                            style={[
                                themeHabits.styles.pactMemberAvatarRing,
                                { borderColor: themeHabits.colors.alertSuccess },
                                ringAnimatedStyle,
                            ]}
                        />
                    )}
                </View>
                <View style={themeHabits.styles.pactMemberDetails}>
                    <Text style={themeHabits.styles.pactMemberName}>{name}</Text>
                    {!!handle && (
                        <Text style={themeHabits.styles.pactMemberMeta} numberOfLines={1}>{handle}</Text>
                    )}
                    <Text style={themeHabits.styles.pactMemberMeta}>
                        {getMemberMeta(member, translate)}
                    </Text>
                    {pledge && (
                        <Text style={themeHabits.styles.pactMemberMeta}>
                            {translate('pages.pacts.pledge.memberPledge', {
                                amount: formatPledgeAmount(pledge.amount, locale),
                                charity: getPledgeCharity(pledge.charityKey)?.name,
                            })}
                        </Text>
                    )}
                    {honouredPledge && (
                        <Text style={themeHabits.styles.pactMemberMeta}>
                            {translate('pages.pacts.pledge.memberHonoured', {
                                amount: formatPledgeAmount(honouredPledge.amount, locale),
                                charity: getPledgeCharity(honouredPledge.charityKey)?.name,
                                date: formatPledgeWeek(honouredPledge.weekStartDate, translate),
                            })}
                        </Text>
                    )}
                </View>
                {showTodayState && (
                    <Animated.View
                        accessible
                        accessibilityLabel={translate(checkedInToday
                            ? 'pages.pacts.memberCheckedInToday'
                            : 'pages.pacts.memberNotCheckedInToday', { name })}
                        style={[
                            themeHabits.styles.pactMemberTodayBadge,
                            checkedInToday
                                ? themeHabits.styles.pactMemberTodayBadgeDone
                                : themeHabits.styles.pactMemberTodayBadgePending,
                            isCheckedInState && badgeAnimatedStyle,
                        ]}
                    >
                        <MaterialIcon
                            name={checkedInToday ? 'check' : 'schedule'}
                            size={14}
                            style={checkedInToday
                                ? themeHabits.styles.pactMemberTodayIconDone
                                : themeHabits.styles.pactMemberTodayIconPending}
                        />
                    </Animated.View>
                )}
                <MaterialIcon
                    name="chevron-right"
                    size={24}
                    color={themeHabits.colors.textGray}
                />
            </Pressable>
            <View style={themeHabits.styles.pactMemberActions}>
                {canCheer && (
                    <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={translate(member.cheeredToday
                            ? 'pages.pacts.cheer.sentLabel'
                            : 'pages.pacts.cheer.action', { name })}
                        accessibilityState={{ disabled: member.cheeredToday || isCheering, busy: isCheering }}
                        disabled={member.cheeredToday || isCheering}
                        onPress={onCheerPress}
                        style={({ pressed }) => [
                            themeHabits.styles.pactMemberAction,
                            member.cheeredToday && themeHabits.styles.pactMemberActionDone,
                            pressed && themeHabits.styles.pactPressedSurface,
                        ]}
                    >
                        <MaterialIcon
                            name={member.cheeredToday || isCheering ? 'thumb-up' : 'thumb-up-off-alt'}
                            size={20}
                            style={member.cheeredToday
                                ? themeHabits.styles.pactMemberActionIconDone
                                : themeHabits.styles.pactMemberActionIcon}
                        />
                    </Pressable>
                )}
                {onMessagePress && (
                    <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={translate('pages.pacts.messagePartner', { name })}
                        onPress={onMessagePress}
                        style={({ pressed }) => [
                            themeHabits.styles.pactMemberAction,
                            pressed && themeHabits.styles.pactPressedSurface,
                        ]}
                    >
                        <MaterialIcon
                            name="chat-bubble-outline"
                            size={20}
                            style={themeHabits.styles.pactMemberActionIcon}
                        />
                    </Pressable>
                )}
                {onRemovePress && (
                    <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={translate('pages.pacts.removeMemberAction', { name })}
                        onPress={onRemovePress}
                        style={({ pressed }) => [
                            themeHabits.styles.pactMemberAction,
                            themeHabits.styles.pactMemberActionDanger,
                            pressed && themeHabits.styles.pactPressedSurface,
                        ]}
                    >
                        <MaterialIcon
                            name="person-remove"
                            size={20}
                            style={themeHabits.styles.pactMemberActionIconDanger}
                        />
                    </Pressable>
                )}
            </View>
        </View>
    );
};

export default PactMemberRow;

export {
    getMemberName,
    getMemberInitials,
    getMemberMeta,
    getCheckedInToday,
};
