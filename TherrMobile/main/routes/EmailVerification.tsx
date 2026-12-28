import React from 'react';
import { View, Text } from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import { SafeAreaView } from 'react-native-safe-area-context';
import { CommonActions } from '@react-navigation/native';
import { Button } from '../components/BaseButton';
import 'react-native-gesture-handler';
import FontAwesomeIcon from 'react-native-vector-icons/FontAwesome5';
import { connect } from 'react-redux';
import { bindActionCreators } from 'redux';
import { IUserState } from 'therr-react/types';
import { buildStyles, addMargins } from '../styles';
import { buildStyles as buildAlertStyles } from '../styles/alerts';
import { buildStyles as buildFormStyles } from '../styles/forms';
import { buildStyles as buildAuthFormStyles } from '../styles/forms/authenticationForms';
import translator from '../utilities/translator';
import UsersActions from '../redux/actions/UsersActions';
import Alert from '../components/Alert';
import VerificationCodesService from '../utilities/VerificationCodesService';
import RoundInput from '../components/Input/Round';
import EarthLoader from '../components/Loaders/EarthLoader';
import BaseStatusBar from '../components/BaseStatusBar';

interface IEmailVerificationDispatchProps {
    updateUser: Function;
}

interface IStoreProps extends IEmailVerificationDispatchProps {}

// Regular component props
export interface IEmailVerificationProps extends IStoreProps {
    navigation: any;
    route: any;
    user: IUserState;
}

interface IEmailVerificationState {
    email: string;
    errorReason: string;
    isSubmitting: boolean;
    verificationStatus: string;
}

const mapStateToProps = (state: any) => ({
    user: state.user,
});

const mapDispatchToProps = (dispatch: any) => bindActionCreators({
    updateUser: UsersActions.update,
}, dispatch);

class EmailVerification extends React.Component<IEmailVerificationProps, IEmailVerificationState> {
    private translate: Function;
    private theme = buildStyles();
    private themeAlerts = buildAlertStyles();
    private themeForms = buildFormStyles();
    private themeAuthForms = buildAuthFormStyles();

    constructor(props) {
        super(props);

        this.state = {
            email: '',
            errorReason: '',
            isSubmitting: false,
            verificationStatus: 'pending',
        };

        this.theme = buildStyles(props.user.settings?.mobileThemeName);
        this.themeAlerts = buildAlertStyles(props.user.settings?.mobileThemeName);
        this.themeForms = buildFormStyles(props.user.settings?.mobileThemeName);
        this.themeAuthForms = buildAuthFormStyles(props.user.settings?.mobileThemeName);
        this.translate = (key: string, params: any) =>
            translator(props.user.settings?.locale || 'en-us', key, params);
    }

    componentDidMount() {
        const { route, navigation } = this.props;
        let verificationToken;

        navigation.setOptions({
            title: this.translate('pages.emailVerification.headerTitle'),
        });

        if (route.params) {
            verificationToken = route.params.verificationToken;

            VerificationCodesService.verifyEmail(verificationToken)
                .then(() => {
                    this.setState({
                        verificationStatus: 'success',
                    }, () => this.goToLogin('pages.emailVerification.successVerifiedMessage'));
                })
                .catch((error) => {
                    // The link was opened twice (in the browser first, or tapped again), so the first
                    // open already did the job: this person can sign in.
                    if (error?.message === 'Email already verified') {
                        this.goToLogin('pages.emailVerification.failedMessageAlreadyVerified');
                        return;
                    }

                    this.setState({
                        errorReason: error?.message === 'Token has expired' ? 'TokenExpired' : '',
                        verificationStatus: 'failed',
                    });
                });
        }
    }

    goToLogin = (messageKey: string, params?: any) => {
        this.props.navigation.dispatch(
            CommonActions.reset({
                index: 1,
                routes: [
                    {
                        name: 'Login',
                        params: {
                            userMessage: this.translate(messageKey, params),
                            isVerifySuccess: true,
                        },
                    },
                ],
            })
        );
    };

    isFormDisabled() {
        const { email, isSubmitting } = this.state;

        return !email || isSubmitting;
    }

    onSubmit = () => {
        const email = this.state.email.trim();

        if (!email || this.state.isSubmitting) {
            return;
        }

        this.setState({ isSubmitting: true });

        VerificationCodesService.resendVerification(email)
            .then(() => {
                // Nothing is verified yet: the person still has to open the link in the new e-mail
                this.goToLogin('pages.emailVerification.failedMessageVerificationResent', { email });
            })
            .catch((error) => {
                if (error?.message === 'Email already verified') {
                    this.goToLogin('pages.emailVerification.failedMessageAlreadyVerified');
                    return;
                }

                this.setState({
                    errorReason: error?.message === 'User not found' ? 'UserNotFound' : 'ResendFailed',
                    isSubmitting: false,
                    verificationStatus: 'failed',
                });
            });
    };

    onInputChange = (name: string, value: string) => {
        this.setState({
            email: value,
        });
    };

    getErrorMessage = () => {
        const { errorReason, verificationStatus } = this.state;

        if (verificationStatus === 'pending') {

        } else if (verificationStatus === 'failed') {
            if (errorReason === 'TokenExpired') {
                return this.translate('pages.emailVerification.failedMessageExpired');
            }
            if (errorReason === 'UserNotFound') {
                return this.translate('pages.emailVerification.failedMessageUserNotFound');
            }
            if (errorReason === 'ResendFailed') {
                return this.translate('pages.emailVerification.failedMessageResend');
            }

            return this.translate('pages.emailVerification.failedMessage');
        }

        return false;
    };

    render() {
        const { email, verificationStatus } = this.state;
        const pageHeader = this.translate('pages.emailVerification.pageHeader');

        if (verificationStatus === 'pending') {
            return (
                <EarthLoader
                    visible={true}
                    speed={1.25}
                />
            );
        }

        return (
            <>
                <BaseStatusBar therrThemeName={this.props.user.settings?.mobileThemeName}/>
                <SafeAreaView edges={[]}  style={this.theme.styles.safeAreaView}>
                    {/*
                      * Keyboard-aware, not a plain ScrollView: `bodyScrollSmall` centers the form,
                      * so the email field sits mid-screen and the Android keyboard covers it. The
                      * window does not resize under edge-to-edge (API 36), so only scrolling the
                      * focused input into view keeps it visible.
                      */}
                    <KeyboardAwareScrollView
                        contentInsetAdjustmentBehavior="automatic"
                        style={this.theme.styles.bodyFlex}
                        contentContainerStyle={this.theme.styles.bodyScrollSmall}
                        keyboardShouldPersistTaps="handled"
                    >
                        <View style={this.theme.styles.sectionContainerAlt}>
                            <Text style={this.theme.styles.sectionTitle}>
                                {pageHeader}
                            </Text>
                        </View>
                        <View style={this.themeAuthForms.styles.inputsContainer}>
                            <RoundInput
                                autoCapitalize="none"
                                autoComplete="email"
                                placeholder={this.translate(
                                    'forms.emailVerification.labels.email'
                                )}
                                value={email}
                                onChangeText={(text) =>
                                    this.onInputChange('email', text)
                                }
                                onSubmitEditing={this.onSubmit}
                                rightIcon={
                                    <FontAwesomeIcon
                                        name="envelope"
                                        size={22}
                                        color={this.theme.colors.primary3}
                                    />
                                }
                                themeForms={this.themeForms}
                            />
                            <Alert
                                containerStyles={addMargins({
                                    marginBottom: 24,
                                })}
                                isVisible={!!this.getErrorMessage()}
                                message={this.getErrorMessage()}
                                type={'error'}
                                themeAlerts={this.themeAlerts}
                            />
                        </View>
                        <View style={this.themeAuthForms.styles.submitButtonContainer}>
                            <Button
                                buttonStyle={this.themeForms.styles.button}
                                title={this.translate(
                                    'forms.emailVerification.buttons.send'
                                )}
                                onPress={this.onSubmit}
                                disabled={this.isFormDisabled()}
                            />
                        </View>
                    </KeyboardAwareScrollView>
                </SafeAreaView>
            </>
        );
    }
}

export default connect(mapStateToProps, mapDispatchToProps)(EmailVerification);
