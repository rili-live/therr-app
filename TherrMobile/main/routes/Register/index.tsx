import React from 'react';
import { connect } from 'react-redux';
import { Text, View, Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { SafeAreaView } from 'react-native-safe-area-context';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import 'react-native-gesture-handler';
import { DURATION, showToast } from '../../utilities/toasts';
import { IUserState } from 'therr-react/types';
import { UsersService } from 'therr-react/services';
import { BrandVariations } from 'therr-js-utilities/constants';
import { CURRENT_BRAND_VARIATION } from '../../config/brandConfig';
import { buildStyles } from '../../styles';
import { buildStyles as buildFormStyles } from '../../styles/forms';
import { buildStyles as buildAuthFormStyles } from '../../styles/forms/authenticationForms';
import { buildStyles as buildAlertStyles } from '../../styles/alerts';
import { buildStyles as buildButtonsStyles } from '../../styles/buttons';
import { buildStyles as buildConfirmModalStyles } from '../../styles/modal/confirmModal';
import { buildStyles as buildFTUIStyles } from '../../styles/first-time-ui';
import RegisterForm from './RegisterForm';
import PhoneSignupForm, { PhoneSignupStep } from './PhoneSignupForm';
import { getSsoInviteFields, storePendingInvite } from '../../utilities/pendingInvite';
import { bindActionCreators } from 'redux';
import UsersActions from '../../redux/actions/UsersActions';
import setPreLoginLocale from '../../redux/actions/setPreLoginLocale';
import translator from '../../utilities/translator';
import { logAppEvent } from '../../utilities/analyticsEvents';
import { rememberCurrentUser } from '../../utilities/rememberedProfiles';
import spacingStyles from '../../styles/layouts/spacing';
import BaseStatusBar from '../../components/BaseStatusBar';
import LanguageSelector from '../../components/LanguageSelector';
import ConfirmModal from '../../components/Modals/ConfirmModal';
import SSOButtons from '../../components/LoginButtons/SSOButtons';
import { getLoginErrorCopy } from '../../utilities/authErrors';
import { buildSSOUserDetails, getSsoAcquisitionFields, getSSOErrorCopy, getSSOUnverifiedEmailCopy } from '../../utilities/ssoLogin';
import { withTestDeviceFlag } from '../../utilities/registrationDeviceContext';
import eula from '../Map/EULA';

interface IRegisterDispatchProps {
    login: Function;
    register: Function;
    setPreLoginLocale: Function;
}

interface IStoreProps extends IRegisterDispatchProps {
    user: IUserState;
}

// Regular component props
export interface IRegisterProps extends IStoreProps {
    navigation: any;
    route?: any;
}

interface IRegisterState {
    isEULAVisible: boolean;
    prefillEmail: string;
    inviterName: string;
    /**
     * Which sign-up path is on screen. Phone-first is the default because it asks for one
     * thing the user knows by heart and gets them a working sign-in method immediately; the
     * classic email + password form is one tap away and is forced for invite links, whose
     * whole premise is a specific email address.
     */
    signupMethod: 'phone' | 'email';
    /** Mirrors `PhoneSignupForm`'s step so the screen can hide chrome mid-sign-up. */
    phoneSignupStep: PhoneSignupStep;
    /** A Google/Apple sign-in started from the buttons at the top of the screen is in flight. */
    isSSOSubmitting: boolean;
}

const mapStateToProps = (state: any) => ({
    user: state.user,
});

const mapDispatchToProps = (dispatch: any) =>
    bindActionCreators(
        {
            login: UsersActions.login,
            register: UsersActions.register,
            setPreLoginLocale,
        },
        dispatch
    );

export class RegisterComponent extends React.Component<IRegisterProps, IRegisterState> {
    private translate;
    private theme = buildStyles();
    private themeAlerts = buildAlertStyles();
    private themeAuthForm = buildAuthFormStyles();
    private themeButtons = buildButtonsStyles();
    private themeConfirmModal = buildConfirmModalStyles();
    private themeForms = buildFormStyles();
    private themeFTUI = buildFTUIStyles();

    constructor(props) {
        super(props);

        this.state = {
            isEULAVisible: false,
            prefillEmail: '',
            inviterName: '',
            // An invite link carries the invitee's email and grants verified access on that
            // channel — routing them through phone verification would throw that away.
            signupMethod: props.route?.params?.inviteToken ? 'email' : 'phone',
            phoneSignupStep: 'phone',
            isSSOSubmitting: false,
        };

        this.theme = buildStyles(props.user.settings?.mobileThemeName);
        this.themeAlerts = buildAlertStyles(props.user.settings?.mobileThemeName);
        this.themeAuthForm = buildAuthFormStyles(props.user.settings?.mobileThemeName);
        this.themeButtons = buildButtonsStyles(props.user.settings?.mobileThemeName);
        this.themeConfirmModal = buildConfirmModalStyles(props.user.settings?.mobileThemeName);
        this.themeForms = buildFormStyles(props.user.settings?.mobileThemeName);
        this.themeFTUI = buildFTUIStyles(props.user.settings?.mobileThemeName);
        // Read from `this.props` (not the captured constructor `props`) so the translation
        // re-renders live when the pre-login locale changes via the LanguageSelector.
        this.translate = (key: string, params: any): string =>
            translator(this.props.user.settings?.locale || 'en-us', key, params);
    }

    componentDidMount() {
        this.props.navigation.setOptions({
            title: this.translate('pages.register.headerTitle'),
        });

        // Magic invite link: resolve the token to pre-fill the invitee's known
        // email and show who invited them. Best-effort — signup still works if
        // the token can't be resolved.
        const inviteToken = this.props.route?.params?.inviteToken;
        // Keep whatever invite brought the user here through a Google/Apple detour (#3259).
        storePendingInvite(AsyncStorage, {
            inviteCode: this.props.route?.params?.inviteCode,
            inviteToken,
        });
        if (inviteToken) {
            UsersService.getInviteByToken(inviteToken)
                .then((response: any) => {
                    const invite = response?.data || {};
                    this.setState({
                        prefillEmail: invite.email || '',
                        inviterName: invite.inviterName || '',
                    });
                })
                .catch(() => { /* ignore unknown/expired token */ });
        }
    }

    componentDidUpdate(prevProps: IRegisterProps) {
        if (prevProps.user.settings?.locale !== this.props.user.settings?.locale) {
            this.props.navigation.setOptions({
                title: this.translate('pages.register.headerTitle'),
            });
        }
    }

    onChangeLocale = (locale: string) => {
        this.props.setPreLoginLocale(locale);
    };

    onSuccess = () => {
        logAppEvent('sign_up_complete', { method: 'email' });
        showToast.success({
            text1: this.translate('alertTitles.waitlistSuccess'),
            text2: this.translate('alertMessages.waitlistSuccess'),
        });
        this.props.navigation.navigate('Login', {
            userMessage: this.translate('pages.login.userAlerts.registerSuccess'),
        });
    };

    onPhoneSignupSuccess = ({ email, phoneNumber, password, isSignedIn }: {
        email?: string;
        phoneNumber: string;
        password?: string;
        isSignedIn?: boolean;
    }) => {
        logAppEvent('sign_up_complete', { method: 'phone' });

        // Registration answered with a session, so `register` has already signed the user in.
        if (isSignedIn) {
            rememberCurrentUser(phoneNumber);
            return;
        }

        // No session came back (an older server, or it failed to start one). A user who chose a
        // password can still be signed straight in; without one there is no credential to use yet
        // (the sign-up token is scoped to registration), so fall back to Login and a second code.
        if (email && password) {
            this.props.login({
                userName: email.toLowerCase().trim(),
                password,
                rememberMe: true,
            })
                .then(() => rememberCurrentUser(email))
                .catch(() => this.goToLoginAfterPhoneSignup(phoneNumber));
            return;
        }

        this.goToLoginAfterPhoneSignup(phoneNumber);
    };

    // Both sign-up forms register through here, so a Firebase Test Lab device (Play's
    // pre-launch report) is reported once for either path. See registrationDeviceContext.ts.
    registerFromDevice = (registration: any) => this.props.register(withTestDeviceFlag(registration));

    /**
     * Phone-first signups without a password land on the sign-in screen already able to get
     * in — their number is verified, so a texted code works right away. The message therefore
     * nudges them to confirm the email they just entered rather than implying they are locked out.
     */
    goToLoginAfterPhoneSignup = (phoneNumber: string) => {
        showToast.success({
            text1: this.translate('alertTitles.registerSuccess'),
            text2: this.translate('alertMessages.phoneRegisterSuccess'),
        });
        this.props.navigation.navigate('Login', {
            userMessage: this.translate('pages.login.userAlerts.phoneRegisterSuccess'),
            // The account has never signed in, so there is no remembered profile to pre-fill
            // from. Hand the number over directly, which also puts the sign-in form straight
            // into its SMS mode — one tap from a code.
            prefillIdentifier: phoneNumber,
        });
    };

    onPhoneSignupStepChange = (phoneSignupStep: PhoneSignupStep) => {
        this.setState({ phoneSignupStep });
    };

    setSignupMethod = (signupMethod: 'phone' | 'email') => {
        // Switching away unmounts the phone form, so the step it reports is stale from here on.
        this.setState({ signupMethod, phoneSignupStep: 'phone' });
    };

    goToLogin = () => {
        this.props.navigation.navigate('Login');
    };

    /**
     * SSO from the top of the screen. The same call signs an existing account in or creates
     * one, so "Continue with Google" is a complete sign-up on its own — no phone, no password.
     */
    onSSOLoginSuccess = (idToken, user, additionalUserInfo, provider = 'google') => {
        const ssoUserDetails = buildSSOUserDetails(idToken, user, additionalUserInfo, provider, Platform.OS);

        if (!ssoUserDetails) {
            const copy = getSSOUnverifiedEmailCopy(this.translate);
            // The toast is the only place this shows here, and the text is long
            showToast.error({ text1: copy.title, text2: copy.message, duration: DURATION.LONG });
            return;
        }

        this.setState({ isSSOSubmitting: true });
        // A first Google/Apple sign-in is a sign-up, so it carries the invite that brought the
        // user here (#3259) — an `/invite/<username>` link lands on this screen with the SSO
        // buttons leading, and without this the invitee is never connected to their friend.
        // It also carries the install referrer, recorded as the signup's acquisition (#3384).
        Promise.all([
            getSsoInviteFields(AsyncStorage, {
                inviteCode: this.props.route?.params?.inviteCode,
                inviteToken: this.props.route?.params?.inviteToken,
            }),
            getSsoAcquisitionFields(),
        ])
            .then(([inviteFields, acquisitionFields]) => this.props.login({ ...ssoUserDetails, ...inviteFields, ...acquisitionFields }, {
                googleSSOIdToken: ssoUserDetails.idToken,
            }))
            .catch((error: any) => {
                const { title, message } = getLoginErrorCopy(error, this.translate);

                this.setState({ isSSOSubmitting: false });
                showToast.error({ text1: title, text2: message });
            });
    };

    onSSOLoginError = (err) => {
        this.setState({ isSSOSubmitting: false });

        const copy = getSSOErrorCopy(err, this.translate);
        if (copy) {
            showToast.error({ text1: copy.title, text2: copy.message });
        }
    };

    goToMap = () => {
        this.props.navigation.navigate('Map');
    };

    toggleEULA = () => {
        const { isEULAVisible } = this.state;
        this.setState({
            isEULAVisible: !isEULAVisible,
        });
    };

    render() {
        const {
            isEULAVisible,
            isSSOSubmitting,
            phoneSignupStep,
            signupMethod,
        } = this.state;
        const isInviteSignup = !!this.props.route?.params?.inviteToken;
        // SSO leads the screen, except (a) once a phone code is in flight — an alternative
        // then is a way to lose progress — and (b) for magic invite links, whose e-mail form is
        // pre-filled from the invite, so it stays first and the buttons stay below it. Both
        // paths forward the invite on an SSO sign-up (#3259).
        const isLeadingSSOVisible = !isInviteSignup
            && (signupMethod === 'email' || phoneSignupStep === 'phone');
        // Same reasoning as the sign-in screen: a locale change remounts the navigator and wipes
        // the form's in-memory state, so the picker comes down once there is a verified number
        // (or a code in flight) to lose. The email form is a single step with nothing at stake.
        const isLanguageSelectorVisible = signupMethod === 'email' || phoneSignupStep === 'phone';
        const pageTitle = this.translate('pages.register.pageTitle');
        const pageSubtitle = this.translate('pages.register.pageSubtitle');
        const pageSubtitleMapPreviewLink = this.translate('pages.register.pageSubtitleMapPreviewLink');
        const iPadDynamicStyles: any = (Platform.OS === 'ios' && Platform.isPad)
            ? { paddingHorizontal: '10%' }
            : {};

        return (
            <>
                <BaseStatusBar therrThemeName={this.props.user.settings?.mobileThemeName}/>
                <SafeAreaView edges={[]}  style={this.theme.styles.safeAreaView}>
                    <KeyboardAwareScrollView
                        // Keeps the focused field and the "Send Code" button above the keyboard. The number pad has no
                        // return key, so a covered button left no obvious way forward.
                        bottomOffset={120}
                        // Without this the first tap on a button only closes the keyboard
                        keyboardShouldPersistTaps="handled"
                        style={this.theme.styles.bodyFlex}
                        contentContainerStyle={this.theme.styles.bodyScroll}
                    >
                        <View style={iPadDynamicStyles}>
                            <View style={this.theme.styles.sectionContainerWide}>
                                <Text style={this.themeFTUI.styles.titleWithNoSpacing}>
                                    {pageTitle}
                                </Text>
                                {
                                    // HABITS has no Map route, so the "public map" link was a dead tap.
                                    CURRENT_BRAND_VARIATION === BrandVariations.HABITS
                                        ? (
                                            <Text style={this.themeFTUI.styles.subtitle}>
                                                {this.translate('pages.register.pageSubtitleHabits')}
                                            </Text>
                                        )
                                        : (
                                            <Text style={this.themeFTUI.styles.subtitle}>
                                                {pageSubtitle}{' '}
                                                <Text onPress={this.goToMap} style={this.themeForms.styles.buttonLink}>
                                                    {pageSubtitleMapPreviewLink}
                                                </Text>
                                            </Text>
                                        )
                                }
                            </View>
                            {
                                isLanguageSelectorVisible
                                    ? (
                                        <LanguageSelector
                                            locale={this.props.user?.settings?.locale || 'en-us'}
                                            onChangeLocale={this.onChangeLocale}
                                            translate={this.translate}
                                            theme={this.theme}
                                            // Unlike Login, the selector sits *above* the form here, so it
                                            // needs real separation from the first step's heading —
                                            // otherwise "What's your number?" reads as its caption.
                                            containerStyle={[this.theme.styles.sectionContainerWide, spacingStyles.marginBotXl]}
                                        />
                                    )
                                    : null
                            }
                            {
                                isLeadingSSOVisible
                                    ? (
                                        <SSOButtons
                                            disabled={isSSOSubmitting}
                                            intent="continue"
                                            onLoginError={this.onSSOLoginError}
                                            onLoginSuccess={this.onSSOLoginSuccess}
                                            hasTrailingDivider
                                            translate={this.translate}
                                            themeAuthForm={this.themeAuthForm}
                                            themeForms={this.themeForms}
                                        />
                                    )
                                    : null
                            }
                            {
                                signupMethod === 'phone'
                                    ? (
                                        <PhoneSignupForm
                                            register={this.registerFromDevice}
                                            onSuccess={this.onPhoneSignupSuccess}
                                            onSwitchToEmailSignup={() => this.setSignupMethod('email')}
                                            onSwitchToSignIn={this.goToLogin}
                                            onStepChange={this.onPhoneSignupStepChange}
                                            initialInviteCode={this.props.route?.params?.inviteCode}
                                            theme={this.theme}
                                            themeAlerts={this.themeAlerts}
                                            themeAuthForm={this.themeAuthForm}
                                            themeForms={this.themeForms}
                                            toggleEULA={this.toggleEULA}
                                            userSettings={this.props.user?.settings || {}}
                                        />
                                    )
                                    : (
                                        <RegisterForm
                                            login={this.props.login}
                                            register={this.registerFromDevice}
                                            onSuccess={this.onSuccess}
                                            onSwitchToPhoneSignup={() => this.setSignupMethod('phone')}
                                            showSSOButtons={isInviteSignup}
                                            theme={this.theme}
                                            themeAlerts={this.themeAlerts}
                                            themeAuthForm={this.themeAuthForm}
                                            themeForms={this.themeForms}
                                            toggleEULA={this.toggleEULA}
                                            userSettings={this.props.user?.settings || {}}
                                            inviteToken={this.props.route?.params?.inviteToken}
                                            initialInviteCode={this.props.route?.params?.inviteCode}
                                            prefillEmail={this.state.prefillEmail}
                                            inviterName={this.state.inviterName}
                                        />
                                    )
                            }
                        </View>
                    </KeyboardAwareScrollView>
                </SafeAreaView>
                <ConfirmModal
                    headerText={this.translate('modals.confirmModal.header.eula')}
                    isVisible={isEULAVisible}
                    onCancel={this.toggleEULA}
                    onConfirm={this.toggleEULA}
                    text={eula}
                    textConfirm={this.translate('modals.confirmModal.agree')}
                    translate={this.translate}
                    theme={this.theme}
                    themeButtons={this.themeButtons}
                    themeModal={this.themeConfirmModal}
                />
            </>
        );
    }
}

export default connect(mapStateToProps, mapDispatchToProps)(RegisterComponent);
