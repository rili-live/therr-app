import React from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { IPact } from 'therr-react/types';

interface IPactInviteBannerProps {
    /** The invite to answer: the oldest waiting, so none is buried under newer ones. */
    invite: IPact;
    /** Who sent it, when the list response carried member rows; absent on most pending invites. */
    inviterName?: string;
    /** All invites waiting on this user, this one included. */
    totalCount: number;
    isResponding: boolean;
    onJoin: () => void;
    onNotNow: () => void;
    onOpen: () => void;
    onSeeAll: () => void;
    themeHabits: { styles: any; colors: any };
    translate: (key: string, params?: any) => string;
}

/**
 * An invite waiting on this user, at the top of the habit list.
 *
 * Invites used to have a segment of their own ("Invites"), equal in weight to the habit list and
 * easy to never open. An invite is the one thing on the screen that needs an answer, so it is a
 * card with the answer on it. "Not now" only hides it until the dashboard is next opened; the
 * invite itself stays in the Pacts view and on the badge, and declining stays a deliberate step
 * there, behind its confirmation.
 */
const PactInviteBanner = ({
    invite,
    inviterName,
    totalCount,
    isResponding,
    onJoin,
    onNotNow,
    onOpen,
    onSeeAll,
    themeHabits,
    translate,
}: IPactInviteBannerProps) => {
    const { styles, colors } = themeHabits;
    const title = inviterName
        ? translate('pages.habits.inviteBanner.title', { name: inviterName })
        : translate('pages.habits.inviteBanner.titleNoName');
    const habitName = invite.habitGoalName || translate('pages.pacts.defaultTitle');
    const detail = translate('pages.habits.inviteBanner.detail', {
        habitName,
        days: invite.durationDays || 30,
    });

    return (
        <View style={styles.inviteBanner} testID="dashboard-invite-banner">
            <Pressable
                accessibilityRole="button"
                accessibilityLabel={`${title}. ${detail}`}
                onPress={onOpen}
                style={({ pressed }) => pressed && styles.pressedOpacity}
            >
                <Text style={styles.inviteBannerTitle}>{title}</Text>
                <Text style={styles.inviteBannerDetail} numberOfLines={1}>{detail}</Text>
            </Pressable>
            <View style={styles.inviteBannerActions}>
                <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={translate('pages.habits.inviteBanner.notNow')}
                    onPress={onNotNow}
                    disabled={isResponding}
                    style={({ pressed }) => [styles.inviteBannerSecondary, pressed && styles.pressedOpacity]}
                >
                    <Text style={styles.inviteBannerSecondaryText}>
                        {translate('pages.habits.inviteBanner.notNow')}
                    </Text>
                </Pressable>
                <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={translate('pages.habits.inviteBanner.join')}
                    accessibilityState={{ busy: isResponding, disabled: isResponding }}
                    onPress={onJoin}
                    disabled={isResponding}
                    testID="dashboard-invite-banner-join"
                    style={({ pressed }) => [styles.inviteBannerPrimary, pressed && styles.pressedOpacity]}
                >
                    {isResponding
                        ? <ActivityIndicator size="small" color={colors.onBrand} />
                        : (
                            <Text style={styles.inviteBannerPrimaryText}>
                                {translate('pages.habits.inviteBanner.join')}
                            </Text>
                        )}
                </Pressable>
            </View>
            {totalCount > 1 && (
                <Pressable
                    accessibilityRole="button"
                    onPress={onSeeAll}
                    hitSlop={8}
                    style={({ pressed }) => [styles.inviteBannerMore, pressed && styles.pressedOpacity]}
                >
                    <Text style={styles.inviteBannerMoreText}>
                        {translate('pages.habits.inviteBanner.seeAll', { count: totalCount })}
                    </Text>
                </Pressable>
            )}
        </View>
    );
};

export default React.memo(PactInviteBanner);
