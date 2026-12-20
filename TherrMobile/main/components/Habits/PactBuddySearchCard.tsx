import React from 'react';
import { ActivityIndicator, Text, View } from 'react-native';
import { IPactBuddyRequest } from 'therr-react/types';
import { Button } from '../BaseButton';
import HabitGlyph from './HabitGlyph';

interface IPactBuddySearchCardProps {
    /** The viewer's own wait on this pact. The card renders nothing without one. */
    request: IPactBuddyRequest | null;
    isCancelling: boolean;
    onCancel: (request: IPactBuddyRequest) => void;
    translate: (key: string, params?: any) => string;
    themeHabits: any;
    themeButtons: any;
}

/**
 * On a pending pact whose creator asked for a pact buddy (users-service handlers/pactBuddies.ts):
 * says the pact is waiting for the next person on the same habit, and lets them stop waiting.
 * Stopping keeps the pact — they can still invite a friend to it or open it to join requests,
 * which is what the open-pact card below offers.
 */
const PactBuddySearchCard = ({
    request,
    isCancelling,
    onCancel,
    translate,
    themeHabits,
    themeButtons,
}: IPactBuddySearchCardProps) => {
    if (!request) {
        return null;
    }

    return (
        <View style={themeHabits.styles.streakWidgetContainer} accessibilityLiveRegion="polite">
            <View style={themeHabits.styles.habitNotificationPrefsRow}>
                <HabitGlyph name="handshake" size={22} color={themeHabits.colors.brand} style={{ marginRight: 12 }} />
                <View style={themeHabits.styles.habitNotificationPrefsLabelContainer}>
                    <Text style={themeHabits.styles.habitNotificationPrefsLabel}>
                        {translate('pages.pacts.buddy.searchingTitle')}
                    </Text>
                    <Text style={themeHabits.styles.habitNotificationPrefsHint}>
                        {translate('pages.pacts.buddy.searchingHint')}
                    </Text>
                </View>
                {isCancelling ? (
                    <ActivityIndicator color={themeHabits.colors.primary3} />
                ) : (
                    <Button
                        buttonStyle={themeButtons.styles.btnClear}
                        titleStyle={themeButtons.styles.btnTitleBlack}
                        title={translate('pages.pacts.buddy.cancel')}
                        accessibilityLabel={translate('pages.pacts.buddy.cancelLabel')}
                        onPress={() => onCancel(request)}
                    />
                )}
            </View>
        </View>
    );
};

export default PactBuddySearchCard;
