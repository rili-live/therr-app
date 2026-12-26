import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Button } from '../../BaseButton';
import { ITherrThemeColors } from '../../../styles/themes';
import spacingStyles from '../../../styles/layouts/spacing';

interface IInterestsLoadErrorProps {
    onRetry: () => void;
    onSkip: () => void;
    translate: Function;
    theme: {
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

/** Takes the place of the interests form when the list could not be loaded, so the step never blocks sign-up. */
const InterestsLoadError: React.FC<IInterestsLoadErrorProps> = ({
    onRetry,
    onSkip,
    translate,
    theme,
    themeForms,
    themeSettingsForm,
}) => (
    <View style={themeSettingsForm.styles.userContainer}>
        <View style={spacingStyles.marginBotLg} accessibilityLiveRegion="polite">
            <Text style={[theme.styles.sectionDescription, localStyles.message]}>
                {translate('pages.managePreferences.alertMessages.loadInterestsError')}
            </Text>
        </View>
        <View style={themeSettingsForm.styles.submitButtonContainer}>
            <Button
                containerStyle={localStyles.buttonSpacing}
                buttonStyle={themeForms.styles.buttonPrimary}
                titleStyle={themeForms.styles.buttonTitle}
                title={translate('pages.managePreferences.buttons.retry')}
                onPress={onRetry}
                raised={false}
            />
            <Button
                buttonStyle={themeForms.styles.buttonRoundAlt}
                titleStyle={themeForms.styles.buttonTitleAlt}
                title={translate('pages.managePreferences.buttons.skipForNow')}
                type="clear"
                onPress={onSkip}
            />
        </View>
    </View>
);

const localStyles = StyleSheet.create({
    message: {
        textAlign: 'center',
    },
    buttonSpacing: {
        marginBottom: 15,
    },
});

export default InterestsLoadError;
