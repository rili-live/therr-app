import React from 'react';
import { StyleSheet, View } from 'react-native';
import { Button } from '../../BaseButton';
import { ApiService } from 'therr-react/services';
import { ErrorCodes } from 'therr-js-utilities/constants';
import { DURATION, showToast } from '../../../utilities/toasts';
import { getAnalytics, logEvent } from '@react-native-firebase/analytics';
import SquareInput from '../../Input/Square';
import PhoneNumberInput from '../../Input/PhoneNumberInput';
import { ITherrThemeColors, ITherrThemeColorVariations } from '../../../styles/themes';
import TherrIcon from '../../TherrIcon';

interface ICreateProfilePhoneVerifyProps {
    user: any;
    errorMsg: string;
    /** The number entered before the person left this step and came back. */
    initialPhoneNumber?: string;
    isFormDisabled: boolean | undefined;
    onInputChange: Function;
    onSubmit: (() => void) | undefined;
    /** The code was accepted for this number. */
    onVerified: (phoneNumber: string) => void;
    translate: Function;
    theme: {
        colors: ITherrThemeColors;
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

interface ICreateProfilePhoneVerifyState {
    isVerifying: boolean;
    isSubmitting: boolean;
    phoneNumber: string;
    verificationCode: string;
}

class CreateProfilePhoneVerify extends React.Component<ICreateProfilePhoneVerifyProps, ICreateProfilePhoneVerifyState> {
    constructor(props) {
        super(props);

        this.state = {
            isVerifying: false,
            isSubmitting: false,
            phoneNumber: props.initialPhoneNumber || '',
            verificationCode: '',
        };
    }

    componentDidUpdate(prevProps: ICreateProfilePhoneVerifyProps) {
        const { errorMsg } = this.props;
        if (errorMsg && errorMsg !== prevProps.errorMsg) {
            showToast.error({
                text1: errorMsg,
            });
        }
    }

    onCodeInputChange = (value: string) => {
        this.setState({
            verificationCode: value,
        });
    };

    onPhoneInputChange = (value: string, isValid: boolean) => {
        const { onInputChange } = this.props;

        this.setState({
            phoneNumber: value,
        });
        onInputChange('phoneNumber', value, isValid);
    };

    onSubmitVerifyPhone = () => {
        const { phoneNumber } = this.state;
        const { translate, user } = this.props;
        this.setState({
            isSubmitting: true,
        });
        ApiService.verifyPhone(phoneNumber)
            .then(() => {
                // Fires when the code is *sent*; `phone_verify_code_success` is the verified
                // step. Never attach the number itself — GA4 forbids PII in event params.
                logEvent(getAnalytics(),'phone_verify_success', {
                    userId: user?.details?.id,
                    platform: 'mobile',
                }).catch((err) => console.log(err));
                this.setState({
                    isVerifying: true,
                });
                showToast.success({
                    text1: translate('alertTitles.codeSent'),
                    text2: translate('alertMessages.codeSent'),
                });
            })
            .catch((error) => {
                if (error?.errorCode === ErrorCodes.USER_EXISTS) {
                    logEvent(getAnalytics(),'phone_verify_error_already_exists', {
                        userId: user?.details?.id,
                    }).catch((err) => console.log(err));
                    showToast.error({
                        text1: translate('alertTitles.phoneNumberAlreadyInUse'),
                        text2: translate('alertMessages.phoneNumberAlreadyInUse'),
                    });
                } else if (error?.errorCode === ErrorCodes.INVALID_REGION) {
                    showToast.error({
                        text1: translate('alertTitles.invalidRegionCode'),
                        text2: translate('alertMessages.invalidRegionCodeVerify'),
                        duration: DURATION.LONG,
                    });
                } else {
                    logEvent(getAnalytics(),'phone_verify_error', {
                        userId: user?.details?.id,
                    }).catch((err) => console.log(err));
                    showToast.error({
                        text1: translate('alertTitles.backendErrorMessage'),
                        text2: translate('alertMessages.backendErrorMessage'),
                    });
                }
            })
            .finally(() => {
                this.setState({
                    isSubmitting: false,
                });
            });
    };

    onSubmitCode = () => {
        const { onVerified, translate, user } = this.props;
        const { phoneNumber, verificationCode } = this.state;
        this.setState({
            isSubmitting: true,
        });
        ApiService.validateCode(verificationCode)
            .then(() => {
                logEvent(getAnalytics(),'phone_verify_code_success', {
                    userId: user?.details?.id,
                    platform: 'mobile',
                }).catch((err) => console.log(err));
                showToast.success({
                    text1: translate('alertTitles.phoneVerifiedSuccess'),
                });
                onVerified(phoneNumber);
            })
            .catch((error) => {
                if (
                    error.statusCode === 400
                ) {
                    showToast.error({
                        text1: translate('alertTitles.invalidCode'),
                        text2: translate('alertMessages.invalidCode'),
                    });
                } else {
                    showToast.error({
                        text1: translate('alertTitles.backendErrorMessage'),
                        text2: translate('alertMessages.backendErrorMessage'),
                    });
                }
            })
            .finally(() => {
                this.setState({
                    isSubmitting: false,
                });
            });
    };

    render() {
        const {
            initialPhoneNumber,
            isFormDisabled,
            onSubmit,
            translate,
            theme,
            themeAlerts,
            themeForms,
            themeSettingsForm,
        } = this.props;
        const { isSubmitting, isVerifying, verificationCode } = this.state;

        return (
            <View style={themeSettingsForm.styles.userContainer}>
                {
                    !isVerifying &&
                    <>
                        <PhoneNumberInput
                            initialValue={initialPhoneNumber}
                            onChangeText={this.onPhoneInputChange}
                            onSubmit={onSubmit}
                            placeholder={translate('forms.settings.labels.phoneNumber')}
                            translate={translate}
                            theme={theme}
                            themeForms={themeForms}
                        />
                        <View style={[themeSettingsForm.styles.submitButtonContainer, localStyles.verifyButtonContainer]}>
                            <Button
                                buttonStyle={themeForms.styles.buttonPrimary}
                                disabledStyle={themeForms.styles.buttonDisabled}
                                titleStyle={themeForms.styles.buttonTitle}
                                disabledTitleStyle={themeForms.styles.buttonTitleDisabled}
                                title={translate(
                                    'forms.createProfile.buttons.verifyNow'
                                )}
                                onPress={this.onSubmitVerifyPhone}
                                disabled={isFormDisabled || isSubmitting}
                                raised={false}
                            />
                        </View>
                        {/* <View style={themeSettingsForm.styles.submitButtonContainer}>
                            <Button
                                buttonStyle={themeForms.styles.buttonWarning}
                                titleStyle={themeForms.styles.buttonWarningTitle}
                                title={translate(
                                    'forms.createProfile.buttons.verifyLater'
                                )}
                                onPress={onSubmit}
                                disabled={isFormDisabled || isSubmitting}
                                raised={true}
                            />
                        </View> */}
                    </>
                }
                {
                    isVerifying &&
                    <>
                        <View style={themeSettingsForm.styles.submitButtonContainer}>
                            <SquareInput
                                placeholder={translate(
                                    'forms.settings.labels.code'
                                )}
                                value={verificationCode}
                                onChangeText={(text) =>
                                    this.onCodeInputChange(text)
                                }
                                rightIcon={
                                    <TherrIcon
                                        name="secure"
                                        size={26}
                                        color={themeAlerts.colorVariations.primary3Fade}
                                    />
                                }
                                themeForms={themeForms}
                                maxLength={6}
                            />
                            <Button
                                buttonStyle={[themeForms.styles.buttonPrimary, localStyles.submitCodeButton]}
                                disabledStyle={themeForms.styles.buttonDisabled}
                                titleStyle={themeForms.styles.buttonTitle}
                                disabledTitleStyle={themeForms.styles.buttonTitleDisabled}
                                title={translate(
                                    'forms.createProfile.buttons.submitCode'
                                )}
                                onPress={this.onSubmitCode}
                                disabled={isFormDisabled || isSubmitting}
                                raised={false}
                            />
                            <Button
                                type="clear"
                                containerStyle={localStyles.resendCodeButton}
                                titleStyle={themeForms.styles.buttonLink}
                                title={translate(
                                    'forms.createProfile.buttons.resendCode'
                                )}
                                onPress={this.onSubmitVerifyPhone}
                            />
                        </View>
                    </>
                }
            </View>
        );
    }
}

const localStyles = StyleSheet.create({
    verifyButtonContainer: {
        marginTop: 24,
    },
    submitCodeButton: {
        marginTop: 24,
    },
    resendCodeButton: {
        marginTop: 10,
    },
});

export default CreateProfilePhoneVerify;
