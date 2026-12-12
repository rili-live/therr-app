import React from 'react';
import { Pressable, Text, View } from 'react-native';
import MaterialIcon from 'react-native-vector-icons/MaterialIcons';
import { ITherrThemeColors } from '../../styles/themes';

interface IOpenPactsEntryCardProps {
    onBrowse: () => void;
    onCreate: () => void;
    themeHabits: { colors: ITherrThemeColors; styles: any };
    translate: (key: string, params?: any) => string;
    testID?: string;
}

/**
 * The standing way into open pacts from the dashboard: browse the ones others posted, or post one.
 *
 * Before this, the open-pacts list was reachable only from a pending pact nobody had answered, the
 * digest push, and the feed's interleaved cards, and posting one meant finding the switch inside
 * the create wizard. Neither half was something a user could go looking for.
 *
 * Callers render it only once the server is known to support open pacts (utilities/openPactsSupport).
 */
const OpenPactsEntryCard: React.FC<IOpenPactsEntryCardProps> = ({
    onBrowse,
    onCreate,
    themeHabits,
    translate,
    testID,
}) => (
    <View style={themeHabits.styles.habitCardContainer} testID={testID}>
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
            <Text style={{ fontSize: 24 }}>{'🌍'}</Text>
            <View style={{ flex: 1, marginLeft: 12 }}>
                <Text style={themeHabits.styles.pactPartnerName}>
                    {translate('pages.pacts.openPact.entryTitle')}
                </Text>
                <Text style={themeHabits.styles.habitCardSubtitle}>
                    {translate('pages.pacts.openPact.entryBody')}
                </Text>
            </View>
        </View>
        <View style={themeHabits.styles.pactCardInviteActions}>
            <Pressable
                accessibilityRole="button"
                accessibilityLabel={translate('pages.pacts.openPact.entryCreate')}
                testID={testID ? `${testID}-create` : undefined}
                onPress={onCreate}
                style={({ pressed }) => [
                    themeHabits.styles.pactCardInviteButton,
                    themeHabits.styles.pactCardInviteButtonInline,
                    themeHabits.styles.pactCardInviteButtonPrimary,
                    pressed && themeHabits.styles.pactCardInviteButtonPressed,
                ]}
            >
                <MaterialIcon name="add" size={18} color={themeHabits.colors.onBrand} />
                <Text style={themeHabits.styles.pactCardInviteButtonPrimaryText} numberOfLines={1}>
                    {translate('pages.pacts.openPact.entryCreate')}
                </Text>
            </Pressable>
            <Pressable
                accessibilityRole="button"
                accessibilityLabel={translate('pages.pacts.openPact.entryBrowse')}
                testID={testID ? `${testID}-browse` : undefined}
                onPress={onBrowse}
                style={({ pressed }) => [
                    themeHabits.styles.pactCardInviteButton,
                    themeHabits.styles.pactCardInviteButtonInline,
                    themeHabits.styles.pactCardInviteButtonSecondary,
                    pressed && themeHabits.styles.pactCardInviteButtonPressed,
                ]}
            >
                <MaterialIcon name="explore" size={18} color={themeHabits.colors.onSurfaceMuted} />
                <Text style={themeHabits.styles.pactCardInviteButtonSecondaryText} numberOfLines={1}>
                    {translate('pages.pacts.openPact.entryBrowse')}
                </Text>
            </Pressable>
        </View>
    </View>
);

export default OpenPactsEntryCard;
