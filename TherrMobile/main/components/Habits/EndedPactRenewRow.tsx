import React from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';

interface IEndedPactRenewRowProps {
    /** Other members of the pact that ended, by display name. May be empty. */
    partnerNames: string[];
    durationDays: number;
    isRenewing: boolean;
    onRenew: () => void;
    themeHabits: { styles: any };
    translate: (key: string, params?: any) => string;
}

/**
 * "Your pact with Sam ended — keep going together", with one-tap renew, on the Habits tab (#3271).
 *
 * The renew button used to exist only on the Pacts tab, so the day a pact ended the habit simply
 * turned solo on the screen people check in from, and nobody renewed. Rendered above the habit's
 * card for ENDED_PACT_RENEW_WINDOW_DAYS after the end (`getRecentlyEndedPact`).
 */
const EndedPactRenewRow: React.FC<IEndedPactRenewRowProps> = ({
    partnerNames,
    durationDays,
    isRenewing,
    onRenew,
    themeHabits,
    translate,
}) => {
    const title = partnerNames.length
        ? translate('pages.habits.endedPact.title', { partners: partnerNames.join(', ') })
        : translate('pages.habits.endedPact.titleNoName');
    const cta = translate('pages.pacts.renew.cta', { days: durationDays });

    return (
        <View style={themeHabits.styles.dashboardSection} testID="ended-pact-renew-row">
            <Text style={themeHabits.styles.dashboardSectionTitle}>{title}</Text>
            <Text style={themeHabits.styles.dashboardSectionBody}>
                {translate('pages.habits.endedPact.body')}
            </Text>
            <Pressable
                accessibilityRole="button"
                accessibilityLabel={cta}
                accessibilityState={{ disabled: isRenewing, busy: isRenewing }}
                disabled={isRenewing}
                onPress={onRenew}
                testID="ended-pact-renew-button"
                style={themeHabits.styles.dashboardSectionAction}
            >
                {isRenewing
                    ? <ActivityIndicator size="small" />
                    : <Text style={themeHabits.styles.dashboardSectionActionText}>{cta}</Text>}
            </Pressable>
        </View>
    );
};

export default EndedPactRenewRow;
