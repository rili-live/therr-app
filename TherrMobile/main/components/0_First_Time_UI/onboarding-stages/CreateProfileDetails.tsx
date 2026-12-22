import React from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';
import { BrandVariations } from 'therr-js-utilities/constants';
import { Button } from '../../BaseButton';
import FontAwesomeIcon from 'react-native-vector-icons/FontAwesome5';
import { Picker as ReactPicker } from '@react-native-picker/picker';
import Alert from '../../Alert';
import SquareInput from '../../Input/Square';
import { CURRENT_BRAND_VARIATION } from '../../../config/brandConfig';
import { ITherrThemeColors, ITherrThemeColorVariations } from '../../../styles/themes';

interface ICreateProfileDetailsProps {
    errorMsg: string;
    inputs: any;
    isFormDisabled: boolean | undefined;
    onInputChange: Function;
    onPickerChange: Function;
    onSubmit: ((shouldSkipAdvance: boolean) => void);
    translate: Function;
    theme: {
        styles: any;
    };
    themeAlerts: {
        colorVariations: ITherrThemeColorVariations;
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

const CreateProfileDetails: React.FunctionComponent<ICreateProfileDetailsProps> = ({
    errorMsg,
    inputs,
    isFormDisabled,
    onInputChange,
    onPickerChange,
    onSubmit,
    translate,
    theme,
    themeAlerts,
    themeForms,
    themeSettingsForm,
}) => {
    const isBusiness = inputs.accountType === 'business';
    const showAccountTypePicker = CURRENT_BRAND_VARIATION !== BrandVariations.HABITS;

    // TODO: Debug and determine why we need this (Apple SSO BS?)
    // if (inputs?.firstName !== DEFAULT_FIRSTNAME
    //     && inputs?.lastName !== DEFAULT_LASTNAME
    //     && onSubmit) {
    //     onSubmit(false);
    // }

    return (
        <View style={themeSettingsForm.styles.userContainer}>
            <Alert
                containerStyles={themeSettingsForm.styles.alert}
                isVisible={errorMsg}
                message={errorMsg}
                type="error"
                themeAlerts={themeAlerts}
            />
            {showAccountTypePicker && (
                <View style={localStyles.accountTypeContainer}>
                    <Text style={theme.styles.sectionTitleSmallCenter}>
                        {translate(
                            'forms.settings.labels.accountTypeLabel'
                        )}
                    </Text>
                    <ReactPicker
                        selectedValue={inputs.accountType}
                        style={themeForms.styles.picker}
                        itemStyle={themeForms.styles.pickerItem}
                        onValueChange={(itemValue) =>
                            onPickerChange('accountType', itemValue)
                        }>
                        <ReactPicker.Item label={translate(
                            'forms.settings.labels.personalAccount'
                        )} value={'personal'} />
                        <ReactPicker.Item label={translate(
                            'forms.settings.labels.creatorAccount'
                        )} value={'creator'} />
                        <ReactPicker.Item label={translate(
                            'forms.settings.labels.businessAccount'
                        )} value={'business'} />
                    </ReactPicker>
                </View>
            )}
            <SquareInput
                placeholder={translate(
                    'forms.settings.labels.userName'
                )}
                value={inputs.userName}
                onChangeText={(text) =>
                    onInputChange('userName', text)
                }
                autoCapitalize="none"
                autoCorrect={false}
                rightIcon={
                    <FontAwesomeIcon
                        name="user"
                        size={22}
                        color={themeAlerts.colorVariations.primary3Fade}
                    />
                }
                themeForms={themeForms}
            />
            {
                Platform.OS !== 'ios' &&
                <>
                    <SquareInput
                        placeholder={translate(
                            isBusiness
                                ? 'forms.settings.labels.businessName'
                                : 'forms.settings.labels.firstName'
                        )}
                        value={inputs.firstName}
                        onChangeText={(text) =>
                            onInputChange('firstName', text)
                        }
                        rightIcon={
                            <FontAwesomeIcon
                                name={isBusiness ? 'building' : 'smile'}
                                size={22}
                                color={themeAlerts.colorVariations.primary3Fade}
                            />
                        }
                        themeForms={themeForms}
                    />
                    <SquareInput
                        placeholder={translate(
                            isBusiness
                                ? 'forms.settings.labels.businessSuffix'
                                : 'forms.settings.labels.lastName'
                        )}
                        value={inputs.lastName}
                        onChangeText={(text) =>
                            onInputChange('lastName', text)
                        }
                        rightIcon={
                            <FontAwesomeIcon
                                name="smile-beam"
                                size={22}
                                color={themeAlerts.colorVariations.primary3Fade}
                            />
                        }
                        themeForms={themeForms}
                    />
                </>
            }
            <View style={themeSettingsForm.styles.submitButtonContainer}>
                <Button
                    buttonStyle={themeForms.styles.buttonPrimary}
                    disabledStyle={themeForms.styles.buttonDisabled}
                    titleStyle={themeForms.styles.buttonTitle}
                    disabledTitleStyle={themeForms.styles.buttonTitleDisabled}
                    title={translate(
                        'forms.createProfile.buttons.submit'
                    )}
                    onPress={() => onSubmit(false)}
                    disabled={isFormDisabled}
                    raised={false}
                />
            </View>
        </View>
    );
};

const localStyles = StyleSheet.create({
    accountTypeContainer: {
        marginBottom: 50,
    },
});

export default CreateProfileDetails;
