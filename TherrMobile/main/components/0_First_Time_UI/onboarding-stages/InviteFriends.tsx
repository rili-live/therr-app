import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { BrandVariations } from 'therr-js-utilities/constants';
import { Button } from '../../BaseButton';
import { CURRENT_BRAND_VARIATION } from '../../../config/brandConfig';
import { ITherrThemeColors } from '../../../styles/themes';
import spacingStyles from '../../../styles/layouts/spacing';

interface IInviteFriendsProps {
    onSkip: () => void;
    onShareLink: () => void;
    /** Omitted where contacts are asked for elsewhere (HABITS: the pact wizard, #3014 C7). */
    onSyncContacts?: () => void;
    translate: Function;
    theme: {
        colors: ITherrThemeColors;
        styles: any;
    };
    themeForms: {
        colors: ITherrThemeColors;
        styles: any;
    };
    themeSettingsForm: {
        styles: any;
    };
}

const InviteFriends: React.FC<IInviteFriendsProps> = ({
    onSkip,
    onShareLink,
    onSyncContacts,
    translate,
    theme,
    themeForms,
    themeSettingsForm,
}) => {
    return (
        <View style={themeSettingsForm.styles.userContainer}>
            <View style={spacingStyles.marginBotLg}>
                <Text style={[theme.styles.sectionDescription, localStyles.descriptionText]}>
                    {translate(CURRENT_BRAND_VARIATION === BrandVariations.HABITS
                        // Habits has no Socialite achievement; say what inviting actually does there.
                        ? 'pages.createProfile.inviteFriends.descriptionHabits'
                        : 'pages.createProfile.inviteFriends.description')}
                </Text>
                <Button
                    containerStyle={localStyles.buttonSpacing}
                    buttonStyle={themeForms.styles.buttonPrimary}
                    titleStyle={themeForms.styles.buttonTitle}
                    title={translate('pages.createProfile.inviteFriends.shareLink')}
                    onPress={onShareLink}
                />
                {!!onSyncContacts && (
                    <Button
                        containerStyle={localStyles.buttonSpacing}
                        buttonStyle={themeForms.styles.buttonRoundAlt}
                        titleStyle={themeForms.styles.buttonTitleAlt}
                        title={translate('pages.createProfile.inviteFriends.syncContacts')}
                        type="outline"
                        onPress={onSyncContacts}
                    />
                )}
            </View>
            <View style={themeSettingsForm.styles.submitButtonContainer}>
                <Button
                    buttonStyle={themeForms.styles.buttonRoundAlt}
                    titleStyle={themeForms.styles.buttonTitleAlt}
                    title={translate('pages.createProfile.inviteFriends.skip')}
                    type="clear"
                    onPress={onSkip}
                />
            </View>
        </View>
    );
};

const localStyles = StyleSheet.create({
    descriptionText: {
        textAlign: 'center',
        marginBottom: 20,
    },
    buttonSpacing: {
        marginBottom: 15,
    },
});

export default InviteFriends;
