import React from 'react';
import { View, Text } from 'react-native';
import { IPledgeMiss, getPledgeCharity } from 'therr-js-utilities/constants';
import { Button } from '../BaseButton';
import { ITherrThemeColors } from '../../styles/themes';
import { formatPledgeAmount, formatPledgeWeek } from '../../utilities/pactPledge';

/**
 * The viewer's own missed pledge week (WORK_IN_PROGRESS § 2.8, Phase A; #2990): a link out to the
 * charity's donation page, and "Done, I gave" to answer it. Self-reported: the app never takes or
 * checks the money.
 *
 * Only the viewer ever sees this card. The server never sends a partner's unanswered miss, and the
 * copy says so, because an unkept promise must not read as something the pact is watching.
 */

interface IPledgeMissCardProps {
    miss: IPledgeMiss;
    isSaving: boolean;
    onDonate: () => void;
    onHonour: () => void;
    locale?: string;
    themeHabits: {
        colors: ITherrThemeColors;
        styles: any;
    };
    themeButtons: {
        styles: any;
    };
    translate: (key: string, params?: any) => string;
}

const PledgeMissCard: React.FC<IPledgeMissCardProps> = ({
    miss,
    isSaving,
    onDonate,
    onHonour,
    locale,
    themeHabits,
    themeButtons,
    translate,
}) => {
    const charity = getPledgeCharity(miss.charityKey)?.name;

    return (
        <View style={themeHabits.styles.streakWidgetContainer}>
            <Text style={themeHabits.styles.streakWidgetTitle}>
                {translate('pages.pacts.pledge.missTitle')}
            </Text>
            <Text style={themeHabits.styles.habitCardSubtitle}>
                {translate('pages.pacts.pledge.missSummary', {
                    amount: formatPledgeAmount(miss.amount, locale),
                    charity,
                    date: formatPledgeWeek(miss.weekStartDate, translate),
                })}
            </Text>
            <Text style={themeHabits.styles.cadenceHint}>
                {translate('pages.pacts.pledge.missPrivacy')}
            </Text>
            <Button
                buttonStyle={[themeButtons.styles.btnLargeWithText, { marginTop: 12 }]}
                titleStyle={themeButtons.styles.btnLargeTitle}
                title={translate('pages.pacts.pledge.donate', { charity })}
                onPress={onDonate}
                disabled={isSaving}
            />
            <Button
                buttonStyle={[themeButtons.styles.btnClear, { marginTop: 8 }]}
                titleStyle={themeButtons.styles.btnTitleBlack}
                title={translate('pages.pacts.pledge.honour')}
                onPress={onHonour}
                loading={isSaving}
                disabled={isSaving}
            />
        </View>
    );
};

export default PledgeMissCard;
