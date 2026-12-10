import React from 'react';
import { connect } from 'react-redux';
import { View, Text, Platform } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import Image from '../../components/BaseImage';
import 'react-native-gesture-handler';
import { IUserState } from 'therr-react/types';
import { buildStyles } from '../../styles';
import { buildStyles as buildFTUIStyles } from '../../styles/first-time-ui';
import { buildStyles as buildAuthFormStyles } from '../../styles/forms/authenticationForms';
import { buildStyles as buildAlertStyles } from '../../styles/alerts';
import { buildStyles as buildFormStyles } from '../../styles/forms';
import mixins from '../../styles/mixins';
import LoginForm, { LoginMode } from './LoginForm';
import { bindActionCreators } from 'redux';
import UsersActions from '../../redux/actions/UsersActions';
import setPreLoginLocale from '../../redux/actions/setPreLoginLocale';
import translator from '../../utilities/translator';
import BaseStatusBar from '../../components/BaseStatusBar';
import LanguageSelector from '../../components/LanguageSelector';
import { getUserImageUri } from '../../utilities/content';

interface ILoginDispatchProps {
    login: Function;
    loginWithPhone: Function;
    selectPhoneLoginAccount: Function;
    setPreLoginLocale: Function;
}

interface IStoreProps extends ILoginDispatchProps {
    user: IUserState;
}

// Regular component props
export interface ILoginProps extends IStoreProps {
    navigation: any;
    route: any;
}

interface ILoginState {
    isAuthenticating: boolean;
    /** Mirrors `LoginForm`'s step so the screen can hide chrome mid-sign-in. */
    loginMode: LoginMode;
}

const mapStateToProps = (state: any) => ({
    user: state.user,
});

const mapDispatchToProps = (dispatch: any) =>
    bindActionCreators(
        {
            login: UsersActions.login,
            loginWithPhone: UsersActions.loginWithPhone,
            selectPhoneLoginAccount: UsersActions.selectPhoneLoginAccount,
            setPreLoginLocale,
        },
        dispatch
    );

class LoginComponent extends React.Component<ILoginProps, ILoginState> {
    private translate;
    private cachedUserDetails;
    private theme = buildStyles();
    private themeAlerts = buildAlertStyles();
    private themeAuthForm = buildAuthFormStyles();
    private themeFTUI = buildFTUIStyles();
    private themeForms = buildFormStyles();

    constructor(props) {
        super(props);

        this.state = {
            isAuthenticating: false,
            loginMode: 'password',
        };

        this.theme = buildStyles(props.user?.settings?.mobileThemeName);
        this.themeAlerts = buildAlertStyles(props.user.settings?.mobileThemeName);
        this.themeAuthForm = buildAuthFormStyles(props.user.settings?.mobileThemeName);
        this.themeFTUI = buildFTUIStyles(props.user.settings?.mobileThemeName);
        this.themeForms = buildFormStyles(props.user.settings?.mobileThemeName);
        // Read from `this.props` (not the captured constructor `props`) so the translation
        // re-renders live when the pre-login locale changes via the LanguageSelector.
        this.translate = (key: string, params: any): string =>
            translator(this.props.user.settings?.locale || 'en-us', key, params);
        this.cachedUserDetails = props.user?.details;
    }

    // TODO: On logout, ignore any deep link logic
    componentDidMount() {
        const { navigation, route } = this.props;
        const isVerifySuccess = route.params?.isVerifySuccess;

        if (!isVerifySuccess) {
            navigation.setOptions({
                title: this.translate('pages.login.headerTitle'),
            });
        }
    }

    componentDidUpdate(prevProps: ILoginProps) {
        const { navigation, route, user } = this.props;
        if (prevProps.user.settings?.locale !== user.settings?.locale && !route.params?.isVerifySuccess) {
            navigation.setOptions({
                title: this.translate('pages.login.headerTitle'),
            });
        }
    }

    onChangeLocale = (locale: string) => {
        this.props.setPreLoginLocale(locale);
    };

    onLoginModeChange = (loginMode: LoginMode) => {
        this.setState({ loginMode });
    };

    render() {
        const { route, user } = this.props;
        const { loginMode } = this.state;
        const { userMessage } = route?.params || '';
        const pageTitle = this.translate('pages.login.pageTitle');
        const pageSubtitle = this.translate('pages.login.pageSubtitle');
        const iPadDynamicStyles: any = (Platform.OS === 'ios' && Platform.isPad)
            ? { paddingHorizontal: '10%', paddingBottom: 20 }
            : { paddingBottom: 20 };

        return (
            <>
                <BaseStatusBar therrThemeName={this.props.user.settings?.mobileThemeName}/>
                <SafeAreaView edges={[]}  style={this.theme.styles.safeAreaView}>
                    <KeyboardAwareScrollView
                        // Keeps the password field and the sign-in button above the keyboard while typing the username
                        bottomOffset={170}
                        // Without this the first tap on "Sign In" only closes the keyboard
                        keyboardShouldPersistTaps="handled"
                        contentInsetAdjustmentBehavior="automatic"
                        style={this.theme.styles.bodyFlex}
                        contentContainerStyle={this.theme.styles.bodyScroll}
                    >
                        <View style={iPadDynamicStyles}>
                            {
                                this.cachedUserDetails?.media ?
                                    <View style={[mixins.flexCenter, mixins.marginMediumBot, mixins.marginMediumTop]}>
                                        <Image source={{ uri: getUserImageUri({ details: this.cachedUserDetails }, 200) }}
                                            loaderSize="large"
                                            theme={this.theme}
                                        />
                                    </View> :
                                    <View style={this.theme.styles.sectionContainerWide}>
                                        <Text style={this.themeFTUI.styles.titleWithNoSpacing}>
                                            {pageTitle}
                                        </Text>
                                        <Text style={this.themeFTUI.styles.subtitle}>
                                            {pageSubtitle}
                                        </Text>
                                    </View>
                            }
                            <LoginForm
                                login={this.props.login}
                                loginWithPhone={this.props.loginWithPhone}
                                selectPhoneLoginAccount={this.props.selectPhoneLoginAccount}
                                navigation={this.props.navigation}
                                themeAlerts={this.themeAlerts}
                                themeAuthForm={this.themeAuthForm}
                                themeForms={this.themeForms}
                                prefillIdentifier={route?.params?.prefillIdentifier}
                                onModeChange={this.onLoginModeChange}
                                userMessage={userMessage}
                                userSettings={user?.settings || {}} />
                            {
                                // Only offered on the identifier step. Changing the locale remounts
                                // the whole navigator (Layout keys its NavigationContainer on locale
                                // so routes re-translate), which throws away the form's in-memory
                                // state — the texted code, the number it was sent to, and the
                                // verification token behind the account picker. Mid-flow that reads
                                // as being kicked back to the start of sign-in, so the picker is
                                // taken down until the user is back on a step with nothing to lose.
                                loginMode === 'password'
                                    ? (
                                        <LanguageSelector
                                            locale={user?.settings?.locale || 'en-us'}
                                            onChangeLocale={this.onChangeLocale}
                                            translate={this.translate}
                                            theme={this.theme}
                                            containerStyle={this.theme.styles.sectionContainerWide}
                                        />
                                    )
                                    : null
                            }
                        </View>
                    </KeyboardAwareScrollView>
                </SafeAreaView>
            </>
        );
    }
}

export default connect(mapStateToProps, mapDispatchToProps)(LoginComponent);
