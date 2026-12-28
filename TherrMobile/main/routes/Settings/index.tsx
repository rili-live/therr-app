import React from 'react';
import { Pressable, View, Text } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { SegmentedButtons, Switch } from 'react-native-paper';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import { Button } from '../../components/BaseButton';
import { connect } from 'react-redux';
import { bindActionCreators } from 'redux';
import { Picker as ReactPicker } from '@react-native-picker/picker';
import {
    IContentAlgorithmName, IHabitsLifetimeOffer, IHabitsPremiumOffer, IMobileThemeName, IUserState,
} from 'therr-react/types';
import { HabitActions } from 'therr-react/redux/actions';
import { getApiErrorDetail } from '../../utilities/apiErrorMessage';
import {
    BrandVariations, Content, FeatureFlags, PasswordRegex,
} from 'therr-js-utilities/constants';
import getConfig from '../../utilities/getConfig';
import { getMembershipStatus, isUpgradePurchasable } from '../../utilities/upgradeNudge';
import { canManageSubscription, openManageSubscription } from '../../utilities/habitsBilling';
import { logAppEvent } from '../../utilities/analyticsEvents';
import { shouldShowFounderCta } from '../../components/Habits/founderCtaState';
import UpgradeNudgeCard from '../../components/Habits/UpgradeNudgeCard';
import { buildStyles as buildHabitStyles } from '../../styles/habits';
import { formatSeatCount } from '../Habits/paywallPresentation';
import { CURRENT_BRAND_VARIATION } from '../../config/brandConfig';
import { resolveMobileThemeName } from '../../styles/themes';
import { sanitizeUserName } from 'therr-js-utilities/sanitizers';
import FontAwesomeIcon from 'react-native-vector-icons/FontAwesome5';
import MaterialIcon from 'react-native-vector-icons/MaterialIcons';
import { showToast } from '../../utilities/toasts';
import MainButtonMenu from '../../components/ButtonMenu/MainButtonMenu';
import UsersActions from '../../redux/actions/UsersActions';
import translator from '../../utilities/translator';
import { buildStyles } from '../../styles';
import { buildStyles as buildMenuStyles } from '../../styles/navigation/buttonMenu';
import { buildStyles as buildFormStyles } from '../../styles/forms';
import { buildStyles as buildSettingsFormStyles } from '../../styles/forms/settingsForm';
import textStyles from '../../styles/text';
import BaseInput from '../../components/Input';
import PasswordInput from '../../components/Input/PasswordInput';
import PasswordRequirements from '../../components/Input/PasswordRequirements';
import BaseStatusBar from '../../components/BaseStatusBar';
import UserImage from '../../components/UserContent/UserImage';
import { getImagePreviewPath } from '../../utilities/areaUtils';
import { getUserImageUri } from '../../utilities/content';
import { reportUserImageFailure, uploadProfilePicture } from '../../utilities/userImage';
import RoundTextInput from '../../components/Input/TextInput/Round';
import spacingStyles from '../../styles/layouts/spacing';

interface ISettingsDispatchProps {
    updateUser: Function;
    getLifetimeOffer?: Function;
    getPremiumOffer?: Function;
}

interface IStoreProps extends ISettingsDispatchProps {
    user: IUserState;
    lifetimeOffer?: IHabitsLifetimeOffer | null;
    premiumOffer?: IHabitsPremiumOffer | null;
}

// Regular component props
export interface ISettingsProps extends IStoreProps {
    navigation: any;
    route: any;
}

interface ISettingsState {
    croppedImageDetails: any;
    inputs: any;
    isCropping: boolean;
    selectedLocale: string;
    selectedTheme: IMobileThemeName;
    selectedAlgorithm: IContentAlgorithmName;
    isOptedInToAds: boolean;
    isProfilePublic: boolean;
    isSubmitting: boolean;
    formErrors: IFormErrors;
}

type IFormErrors = { [fieldName: string]: string };

/**
 * Validated fields in the order they render. Drives which error the summary toast
 * reports and which section the screen scrolls to, so the user is always sent to the
 * topmost problem rather than an arbitrary key-order one.
 */
const VALIDATED_FIELDS = ['userName', 'firstName', 'lastName', 'oldPassword', 'password', 'repeatPassword'];
const PASSWORD_FIELDS = ['oldPassword', 'password', 'repeatPassword'];

const mapStateToProps = (state) => ({
    user: state.user,
    lifetimeOffer: state.habits?.lifetimeOffer,
    premiumOffer: state.habits?.premiumOffer,
});

const mapDispatchToProps = (dispatch: any) => bindActionCreators({
    updateUser: UsersActions.update,
    getLifetimeOffer: HabitActions.getLifetimeOffer,
    getPremiumOffer: HabitActions.getPremiumOffer,
}, dispatch);

export class Settings extends React.Component<ISettingsProps, ISettingsState> {
    private scrollViewRef;
    // Measured on layout rather than hardcoded: the sections above "User Profile" vary in
    // height by locale, theme, and which conditional links render for this account.
    private userSectionYOffset: number | null = null;
    private passwordSectionYOffset: number | null = null;
    private isUserSectionScrollPending = false;
    private firstNameInputRef;
    private translate: (key: string, params?: any) => string;
    private theme = buildStyles();
    private themeMenu = buildMenuStyles();
    private themeForms = buildFormStyles();
    private themeSettingsForm = buildSettingsFormStyles();
    private themeHabits = buildHabitStyles();

    constructor(props) {
        super(props);

        this.state = {
            croppedImageDetails: {},
            inputs: {
                email: props.user.details.email,
                firstName: props.user.details.firstName,
                lastName: props.user.details.lastName,
                userName: props.user.details.userName,
                phoneNumber: props.user.details.phoneNumber,
                settingsBio: props.user.settings.settingsBio,
                shouldHideMatureContent: props.user.details.shouldHideMatureContent,
            },
            isCropping: false,
            selectedLocale: props.user.settings.locale || 'en-us',
            selectedTheme: resolveMobileThemeName(props.user.settings.mobileThemeName) || 'light',
            selectedAlgorithm: props.user.settings.settingsContentAlgorithm || 'pulse',
            isOptedInToAds: props.user.settings.settingsPushBackground && props.user.settings.settingsPushMarketing,
            isProfilePublic: props.user.settings.settingsIsProfilePublic,
            isSubmitting: false,
            formErrors: {},
        };

        this.reloadTheme();
        this.translate = (key: string, params: any) =>
            translator(props.user.settings?.locale || 'en-us', key, params);
    }

    componentDidMount = () => {
        this.props.navigation.setOptions({
            title: this.translate('pages.settings.headerTitle'),
        });

        if (this.props.route?.params?.scrollToSection === 'userProfile') {
            this.isUserSectionScrollPending = true;
            this.scrollToUserSection();
        }

        // For the membership row. Fire-and-forget and flag-gated, as everywhere
        // else: the row fails closed without an offer, and Settings must never
        // wait on a purchase-offer lookup.
        if (this.isUpgradeOfferEnabled()) {
            this.props.getLifetimeOffer?.()?.catch?.(() => {});
            this.props.getPremiumOffer?.()?.catch?.(() => {});
        }
    };

    componentDidUpdate = (prevProps: ISettingsProps) => {
        // Navigating here from a screen already below Settings in the stack re-uses this
        // instance, so the request arrives as a param change rather than a mount.
        const { params } = this.props.route || {};

        if (params !== prevProps.route?.params && params?.scrollToSection === 'userProfile') {
            this.isUserSectionScrollPending = true;
            this.scrollToUserSection();
        }
    };

    isUpgradeOfferEnabled = (): boolean => getConfig()
        .featureFlags?.[FeatureFlags.ENABLE_HABITS_LIFETIME_OFFER] === true;

    /**
     * The membership section: what the account has, or the way to get it.
     *
     * Settings is where a user goes to find out what they are paying for, and
     * where an app-store reviewer looks for the subscription. An entitled
     * account gets a status row (founder number, monthly plan) that opens the
     * paywall's "you're all set" state; a free account gets the offer. With no
     * offer loaded, or nothing purchasable, the whole section is absent rather
     * than a row that opens a screen with nothing on it.
     */
    renderMembershipSection = () => {
        const { lifetimeOffer, premiumOffer, navigation, user } = this.props;

        if (!this.isUpgradeOfferEnabled()) {
            return null;
        }

        const status = getMembershipStatus(lifetimeOffer, premiumOffer);
        let row: { title: string; body: string; isStatus: boolean } | null = null;

        if (status?.kind === 'founder') {
            row = {
                title: status.founderNumber
                    ? this.translate('pages.settings.membership.founderWithNumber', { number: status.founderNumber })
                    : this.translate('pages.settings.membership.founder'),
                body: this.translate('pages.settings.membership.entitledBody'),
                isStatus: true,
            };
        } else if (status?.kind === 'premium') {
            row = {
                title: this.translate('pages.settings.membership.premium'),
                body: this.translate('pages.settings.membership.premiumBody'),
                isStatus: true,
            };
        } else if (status?.kind === 'entitled') {
            row = {
                title: this.translate('pages.settings.membership.premium'),
                body: this.translate('pages.settings.membership.entitledBody'),
                isStatus: true,
            };
        } else if (isUpgradePurchasable(lifetimeOffer, premiumOffer)) {
            row = shouldShowFounderCta(lifetimeOffer)
                ? {
                    title: this.translate('pages.settings.membership.founderOfferTitle'),
                    body: this.translate('pages.settings.membership.founderOfferBody', {
                        remaining: formatSeatCount(lifetimeOffer?.remaining, user.settings?.locale || 'en-us'),
                    }),
                    isStatus: false,
                }
                : {
                    title: this.translate('pages.settings.membership.premiumOfferTitle'),
                    body: this.translate('pages.settings.membership.premiumOfferBody'),
                    isStatus: false,
                };
        }

        if (!row) {
            return null;
        }

        return (
            <>
                <View style={this.theme.styles.sectionContainer}>
                    <Text style={this.theme.styles.sectionTitle}>
                        {this.translate('pages.settings.pageHeaderMembership')}
                    </Text>
                </View>
                <UpgradeNudgeCard
                    source="settings"
                    title={row.title}
                    body={row.body}
                    isStatus={row.isStatus}
                    onPress={() => navigation.navigate('UpgradePaywall', { source: 'settings' })}
                    themeHabits={this.themeHabits}
                />
                {!!premiumOffer?.subscription && canManageSubscription() && (
                    <Pressable
                        accessibilityRole="link"
                        style={({ pressed }) => [
                            this.themeHabits.styles.paywallTextLink,
                            pressed && this.themeHabits.styles.pressedOpacity,
                        ]}
                        onPress={this.onManageSubscription}
                    >
                        <Text style={this.themeHabits.styles.paywallTextLinkLabel}>
                            {this.translate('pages.upgrade.premium.manageSubscription')}
                        </Text>
                    </Pressable>
                )}
            </>
        );
    };

    /**
     * Play's subscription center is the only place a Plus subscriber can cancel or
     * change plan, so the membership row links there. The paywall's subscribed card
     * carries the same link.
     */
    onManageSubscription = () => {
        const { premiumOffer, user } = this.props;

        logAppEvent('habits_manage_subscription_open', {
            source: 'settings',
            userId: user.details?.id,
        });
        openManageSubscription(premiumOffer?.subscription?.productId || premiumOffer?.productId);
    };

    onUserSectionLayout = (event) => {
        this.userSectionYOffset = event.nativeEvent.layout.y;
        this.scrollToUserSection();
    };

    onPasswordSectionLayout = (event) => {
        this.passwordSectionYOffset = event.nativeEvent.layout.y;
    };

    /**
     * Scrolls to the "User Profile" section once both the request and the measurement exist.
     * Either can land first: the section may lay out before the param arrives on a re-navigate,
     * and on mount the param is known before anything has been measured.
     */
    scrollToUserSection = () => {
        if (!this.isUserSectionScrollPending || this.userSectionYOffset == null) {
            return;
        }

        this.isUserSectionScrollPending = false;
        this.props.navigation.setParams({ scrollToSection: undefined });
        this.scrollViewRef?.scrollTo({ x: 0, y: this.userSectionYOffset, animated: true });
    };

    goToManageAccount = () => {
        const { navigation } = this.props;

        navigation.push('ManageAccount');
    };

    /**
     * The "add your name" prompt renders directly above the name fields on this screen,
     * so it focuses them rather than navigating anywhere. KeyboardAwareScrollView
     * scrolls the focused input clear of the keyboard on its own.
     */
    focusFirstNameInput = () => {
        this.firstNameInputRef?.focus();
    };

    goToManageSpaces = () => {
        const { navigation } = this.props;

        navigation.push('ManageSpaces');
    };

    goToManageNotifications = () => {
        const { navigation } = this.props;

        navigation.push('ManageNotifications');
    };

    gotToManagePreferences = () => {
        const { navigation } = this.props;

        navigation.push('ManagePreferences');
    };

    goToBlockedUsers = () => {
        this.props.navigation.push('BlockedUsers');
    };

    goToMyQRCodes = () => {
        const { navigation } = this.props;

        navigation.push('MyQRCodes');
    };

    /**
     * Field-level validation keyed by input name; empty means the form can be submitted.
     *
     * The submit button intentionally stays enabled when this is non-empty. Disabling it
     * left accounts that are missing a name — a state this screen explicitly prompts users
     * to fix, and the normal state for Apple SSO sign-ups — staring at a dead button with
     * nothing on screen naming the blocking field. Validation now runs on press instead,
     * where it can say what is wrong and scroll to it.
     *
     * Phone number is not required: Apple SSO accounts are not guaranteed to have one.
     */
    getFormErrors = (): IFormErrors => {
        const { inputs } = this.state;
        const errors: IFormErrors = {};

        if (!inputs.userName) {
            errors.userName = this.translate('forms.settings.errorMessages.userNameRequired');
        }
        if (!inputs.firstName) {
            errors.firstName = this.translate('forms.settings.errorMessages.firstNameRequired');
        }
        if (!inputs.lastName) {
            errors.lastName = this.translate('forms.settings.errorMessages.lastNameRequired');
        }

        // A password change is all-or-nothing. The API needs the current password to
        // authorize the new one, so a half-filled trio previously passed validation and
        // then got silently dropped by the `oldPassword && password === repeatPassword`
        // guard below — the save reported success and the password never changed.
        if (PASSWORD_FIELDS.some((field) => inputs[field])) {
            if (!inputs.oldPassword) {
                errors.oldPassword = this.translate('forms.settings.errorMessages.oldPasswordRequired');
            }
            if (!inputs.password) {
                errors.password = this.translate('forms.settings.errorMessages.newPasswordRequired');
            } else if (!PasswordRegex.test(inputs.password)) {
                errors.password = this.translate('forms.settings.errorMessages.passwordInsecure');
            }
            if (inputs.password !== inputs.repeatPassword) {
                errors.repeatPassword = this.translate('forms.settings.errorMessages.repeatPassword');
            }
        }

        return errors;
    };

    /**
     * Scrolls to whichever section owns the given field. Both offsets are measured on
     * layout rather than hardcoded, for the same reason the user section already was:
     * the sections above vary in height by locale, theme, and account type.
     */
    scrollToFieldSection = (fieldName: string) => {
        const yOffset = PASSWORD_FIELDS.includes(fieldName)
            ? this.passwordSectionYOffset
            : this.userSectionYOffset;

        if (yOffset == null) {
            return;
        }

        this.scrollViewRef?.scrollTo({ x: 0, y: yOffset, animated: true });
    };

    reloadTheme = () => {
        const themeName = this.props.user.settings?.mobileThemeName;

        this.theme = buildStyles(themeName);
        this.themeMenu = buildMenuStyles(themeName);
        this.themeForms = buildFormStyles(themeName);
        this.themeSettingsForm = buildSettingsFormStyles(themeName);
        this.themeHabits = buildHabitStyles(themeName);
    };

    onSubmit = () => {
        const {
            firstName,
            lastName,
            oldPassword,
            userName,
            phoneNumber,
            password,
            repeatPassword,
            settingsBio,
            shouldHideMatureContent,
        } = this.state.inputs;
        const { selectedTheme, selectedLocale, selectedAlgorithm, isOptedInToAds, isProfilePublic } = this.state;
        const { user } = this.props;

        if (this.state.isSubmitting) {
            return;
        }

        const formErrors = this.getFormErrors();
        const firstErrorField = VALIDATED_FIELDS.find((field) => formErrors[field]);

        if (firstErrorField) {
            // Three channels, because each covers a gap the others leave: inline messages
            // mark every offending field, the toast surfaces the reason even when the
            // field is off screen, and the scroll puts the first one in view.
            this.setState({ formErrors });
            showToast.error({
                text1: this.translate(firstErrorField === 'password' && password
                    ? 'pages.settings.alertTitles.insecurePassword'
                    : 'pages.settings.alertTitles.incompleteForm'),
                text2: formErrors[firstErrorField],
            });
            this.scrollToFieldSection(firstErrorField);
            return;
        }

        const updateArgs: any = {
            email: user.details.email,
            phoneNumber: user.details.phoneNumber || phoneNumber,
            firstName,
            lastName,
            userName: userName?.toLowerCase(),
            settingsBio,
            settingsLocale: selectedLocale,
            settingsThemeName: selectedTheme,
            settingsPushMarketing: isOptedInToAds,
            settingsPushBackground: isOptedInToAds,
            settingsIsProfilePublic: isProfilePublic,
            shouldHideMatureContent: shouldHideMatureContent === 'false' ? false : true,
        };

        // Sent only when it actually changed, unlike the settings above. Submitting it
        // unconditionally means a device whose cached redux predates the user's choice
        // reverts it on any unrelated save — and because the server resets the stream's
        // relevance scores on a change, that silently wipes the ranking too. Comparing
        // against the same value the picker was seeded from makes a stale device send
        // nothing rather than send the wrong thing.
        if (selectedAlgorithm !== (user.settings.settingsContentAlgorithm || 'pulse')) {
            updateArgs.settingsContentAlgorithm = selectedAlgorithm;
        }

        if (oldPassword && password === repeatPassword) {
            updateArgs.password = password;
            updateArgs.oldPassword = oldPassword;
        }

        this.setState({
            formErrors: {},
            isSubmitting: true,
        });
        this.requestUserUpdate(user, updateArgs).finally(() => {
            this.setState({
                isSubmitting: false,
            });
        });
    };

    requestUserUpdate = (user, updateArgs) => this.props
        .updateUser(user.details.id, updateArgs)
        .then(() => {
            showToast.success({
                text1: this.translate('pages.settings.alertTitles.accountUpdated'),
                text2: this.translate('pages.settings.alertMessages.accountUpdated'),
                duration: 2000,
                onHide: () => {
                    console.log('TODO: LOGOUT');
                },
            });
            this.reloadTheme();
        })
        .catch((error: any) => {
            // Unconditional. The old shape showed nothing at all for a 403, a 409, a 429,
            // or a rejection that never reached the API — so a failed save of your own
            // account settings was indistinguishable from a successful one. See
            // getApiErrorDetail for which bodies are fit to show.
            showToast.error({
                text1: this.translate('forms.settings.alertTitles.backendErrorMessage'),
                text2: getApiErrorDetail(error)
                    || this.translate('forms.settings.backendErrorMessage'),
            });
        })
        .finally(() => {
            this.scrollViewRef?.scrollTo({ x: 0, y: 0, animated: true });
        });

    onInputChange = (name: string, value: string) => {
        const { inputs } = this.state;
        let sanitizedValue = value;
        if (name === 'userName') {
            sanitizedValue = sanitizeUserName(value);
        }
        const newInputChanges = {
            [name]: sanitizedValue,
        };
        const mergedInputs = {
            ...inputs,
            ...newInputChanges,
        };

        // Editing a field clears its own error: leaving a stale message under an input the
        // user is actively fixing reads as though the fix did not take.
        const formErrors = { ...this.state.formErrors };
        delete formErrors[name];

        // The confirmation mismatch is the exception that stays live rather than waiting
        // for submit — it is the only error the user cannot see from a single field.
        const hasPasswordMismatch = (mergedInputs.password || mergedInputs.repeatPassword)
            && mergedInputs.password !== mergedInputs.repeatPassword;
        if (hasPasswordMismatch) {
            formErrors.repeatPassword = this.translate('forms.settings.errorMessages.repeatPassword');
        } else {
            delete formErrors.repeatPassword;
        }

        this.setState({
            inputs: mergedInputs,
            formErrors,
        });
    };

    onLocaleChange = (value: string) => {
        this.setState({
            selectedLocale: value,
        });
    };

    onThemeChange = (value: string) => {
        this.setState({
            selectedTheme: value as IMobileThemeName,
        });
    };

    onAlgorithmChange = (value: string) => {
        this.setState({
            selectedAlgorithm: value as IContentAlgorithmName,
        });
    };

    onRewardSettingsChange = (isOptedInToAds: boolean) => {
        this.setState({
            isOptedInToAds,
        });
    };

    onProfileVisibilitySettingsChange = (isProfilePublic: boolean) => {
        this.setState({
            isProfilePublic,
        });
    };

    onDoneCropping = (croppedImageDetails) => {
        if (!croppedImageDetails.didCancel && !croppedImageDetails.errorCode) {
            const { user } = this.props;
            this.setState({
                croppedImageDetails,
                isCropping: false,
            });

            uploadProfilePicture(croppedImageDetails).then((imageUploadResponse) => {
                this.requestUserUpdate(user, {
                    media: {
                        profilePicture: {
                            altText: `${user.details.firstName} ${user.details.lastName}`,
                            type: Content.mediaTypes.USER_IMAGE_PUBLIC,
                            path: imageUploadResponse.path,
                        },
                    },
                });
            }).catch((err) => {
                // Clear the preview so the screen does not show a photo that was never saved.
                this.setState({ croppedImageDetails: {} });
                reportUserImageFailure({ stage: 'upload', err, userId: user?.details?.id, translate: this.translate });
            });
        }
    };

    handleRefresh = () => {
        console.log('refresh');
    };

    render() {
        const { navigation, user } = this.props;
        const {
            croppedImageDetails,
            inputs,
            selectedLocale,
            selectedTheme,
            selectedAlgorithm,
            isOptedInToAds,
            isProfilePublic,
            isSubmitting,
            formErrors,
        } = this.state;
        const pageHeaderUser = this.translate('pages.settings.pageHeaderUser');
        const pageHeaderPassword = this.translate('pages.settings.pageHeaderPassword');
        const pageHeaderDisplaySettings = this.translate('pages.settings.pageHeaderDisplaySettings');
        const pageHeaderRewardsSettings = this.translate('pages.settings.pageHeaderRewardsSettings');
        const pageHeaderPrivacySettings = this.translate('pages.settings.pageHeaderPrivacySettings');
        const pageHeaderContentSettings = this.translate('pages.settings.pageHeaderContentSettings');
        const pageHeaderAdvancedSettings = this.translate('pages.settings.pageHeaderAdvancedSettings');
        const pageHeaderNotificationSettings = this.translate('pages.settings.pageHeaderNotificationSettings');
        const pageHeaderLanguageSettings = this.translate('pages.settings.pageHeaderLanguageSettings');
        const currentUserImageUri = getUserImageUri(user, 200);
        const userImageUri = getImagePreviewPath(croppedImageDetails.path) || currentUserImageUri;

        return (
            <>
                <BaseStatusBar therrThemeName={this.props.user.settings?.mobileThemeName} />
                <SafeAreaView edges={[]}  style={this.theme.styles.safeAreaView}>
                    <KeyboardAwareScrollView
                        contentInsetAdjustmentBehavior="automatic"
                        ref={(component) => (this.scrollViewRef = component)}
                        style={this.theme.styles.scrollView}
                    >
                        <View style={this.theme.styles.body}>
                            {this.renderMembershipSection()}
                            <View style={this.theme.styles.sectionContainer}>
                                <Text style={this.theme.styles.sectionTitle}>
                                    {pageHeaderPrivacySettings}
                                </Text>
                            </View>
                            <View style={this.themeSettingsForm.styles.settingsContainer}>
                                <View style={this.themeForms.styles.switchContainer}>
                                    <Text
                                        style={this.themeForms.styles.switchLabel}
                                    >
                                        {this.translate('pages.settings.labels.isPublic')}
                                    </Text>
                                    <View
                                        style={this.themeForms.styles.switchSubContainer}
                                    >
                                        <Switch
                                            style={this.themeForms.styles.switchButton}
                                            color={this.theme.colors.primary3}
                                            onValueChange={this.onProfileVisibilitySettingsChange}
                                            value={isProfilePublic}
                                        />
                                        <FontAwesomeIcon
                                            name={isProfilePublic ? 'eye' : 'eye-slash'}
                                            size={22}
                                            color={isProfilePublic ? this.theme.colors.primary3 : this.theme.colorVariations.primary3Fade}
                                        />
                                    </View>
                                </View>
                            </View>
                            <View style={this.themeSettingsForm.styles.advancedContainer}>
                                <Text style={this.theme.styles.sectionDescription}>
                                    <Text
                                        style={this.themeForms.styles.buttonLink}
                                        onPress={this.goToBlockedUsers}>{this.translate('forms.settings.buttons.blockedUsers')}</Text>
                                </Text>
                            </View>
                            <View style={this.theme.styles.sectionContainer}>
                                <Text style={this.theme.styles.sectionTitle}>
                                    {pageHeaderRewardsSettings}
                                </Text>
                            </View>
                            <View style={this.themeSettingsForm.styles.settingsContainer}>
                                <View style={this.themeForms.styles.switchContainer}>
                                    <Text
                                        style={this.themeForms.styles.switchLabel}
                                    >
                                        {this.translate('pages.settings.labels.enableRewards')}
                                    </Text>
                                    <View
                                        style={this.themeForms.styles.switchSubContainer}
                                    >
                                        <Switch
                                            style={this.themeForms.styles.switchButton}
                                            color={this.theme.colors.primary3}
                                            onValueChange={this.onRewardSettingsChange}
                                            value={isOptedInToAds}
                                        />
                                        <FontAwesomeIcon
                                            name="trophy"
                                            size={22}
                                            color={isOptedInToAds ? this.theme.colors.primary3 : this.theme.colorVariations.primary3Fade}
                                        />
                                    </View>
                                </View>
                            </View>
                            <View style={this.theme.styles.sectionContainer}>
                                <Text style={this.theme.styles.sectionTitle}>
                                    {pageHeaderDisplaySettings}
                                </Text>
                            </View>
                            <View style={this.themeSettingsForm.styles.settingsContainer}>
                                <SegmentedButtons
                                    value={selectedTheme}
                                    onValueChange={this.onThemeChange}
                                    buttons={[
                                        { value: 'light', label: this.translate('pages.settings.labels.themeLight'), icon: 'white-balance-sunny' },
                                        { value: 'dark', label: this.translate('pages.settings.labels.themeDark'), icon: 'moon-waning-crescent' },
                                        ...(CURRENT_BRAND_VARIATION === BrandVariations.HABITS
                                            ? []
                                            : [{ value: 'retro', label: this.translate('pages.settings.labels.themeRetro'), icon: 'palette-outline' }]),
                                    ]}
                                />
                            </View>
                            <View style={this.theme.styles.sectionContainer}>
                                <Text style={this.theme.styles.sectionTitle}>
                                    {pageHeaderLanguageSettings}
                                </Text>
                            </View>
                            <View style={this.themeSettingsForm.styles.settingsContainer}>
                                <SegmentedButtons
                                    value={selectedLocale}
                                    onValueChange={this.onLocaleChange}
                                    buttons={[
                                        { value: 'en-us', label: 'English', icon: 'translate' },
                                        { value: 'es', label: 'Español', icon: 'translate' },
                                        { value: 'fr-ca', label: 'Français', icon: 'translate' },
                                    ]}
                                />
                            </View>
                            <View style={this.theme.styles.sectionContainer}>
                                <Text style={this.theme.styles.sectionTitle}>
                                    {pageHeaderContentSettings}
                                </Text>
                            </View>
                            <View style={this.themeSettingsForm.styles.settingsContainer}>
                                <SegmentedButtons
                                    value={selectedAlgorithm}
                                    onValueChange={this.onAlgorithmChange}
                                    buttons={[
                                        { value: 'pulse', label: this.translate('pages.settings.labels.algorithmPulse'), icon: 'pulse' },
                                        { value: 'focus', label: this.translate('pages.settings.labels.algorithmFocus'), icon: 'target' },
                                    ]}
                                />
                                <Text style={this.theme.styles.sectionDescription}>
                                    {this.translate('pages.settings.labels.contentAlgorithm')}: {this.translate(
                                        selectedAlgorithm === 'focus'
                                            ? 'pages.settings.labels.algorithmFocusDescription'
                                            : 'pages.settings.labels.algorithmPulseDescription'
                                    )}
                                </Text>
                                <Text style={[
                                    this.theme.styles.sectionDescription,
                                    spacingStyles.marginBotXl,
                                    spacingStyles.marginTopLg,
                                ]}>
                                    <Text
                                        style={this.themeForms.styles.buttonLink}
                                        onPress={this.gotToManagePreferences}>{this.translate('forms.settings.buttons.managePreferences')}</Text>
                                </Text>
                                <ReactPicker
                                    selectedValue={inputs.shouldHideMatureContent?.toString()}
                                    style={this.themeForms.styles.picker}
                                    itemStyle={this.themeForms.styles.pickerItem}
                                    onValueChange={(itemValue) =>
                                        this.onInputChange('shouldHideMatureContent', itemValue)
                                    }>
                                    <ReactPicker.Item label={this.translate(
                                        'forms.settings.labels.hideReportedContent'
                                    )} value={'true'} />
                                    <ReactPicker.Item label={this.translate(
                                        'forms.settings.labels.showReportedContent'
                                    )} value={'false'} />
                                </ReactPicker>
                            </View>
                            <View style={this.theme.styles.sectionContainer}>
                                <Text style={this.theme.styles.sectionTitle}>
                                    {pageHeaderNotificationSettings}
                                </Text>
                            </View>
                            <View style={this.themeSettingsForm.styles.advancedContainer}>
                                <Text style={this.theme.styles.sectionDescription}>
                                    <Text
                                        style={this.themeForms.styles.buttonLink}
                                        onPress={this.goToManageNotifications}>{this.translate('forms.settings.buttons.manageNotifications')}</Text>
                                </Text>
                            </View>
                            <View style={this.themeSettingsForm.styles.advancedContainer}>
                                <Text style={this.theme.styles.sectionDescription}>
                                    <Text
                                        style={this.themeForms.styles.buttonLink}
                                        onPress={this.goToMyQRCodes}>{this.translate('forms.settings.buttons.myQRCodes')}</Text>
                                </Text>
                            </View>
                            <View style={this.theme.styles.sectionContainer} onLayout={this.onUserSectionLayout}>
                                <Text style={this.theme.styles.sectionTitle}>
                                    {pageHeaderUser}
                                </Text>
                            </View>
                            {!user.details?.firstName && (
                                <View style={this.themeSettingsForm.styles.advancedContainer}>
                                    <Text style={[this.theme.styles.sectionDescription, { color: this.theme.colors.primary3 }]}>
                                        <Text
                                            style={this.themeForms.styles.buttonLink}
                                            onPress={this.focusFirstNameInput}
                                        >
                                            {this.translate('forms.settings.labels.addYourNamePrompt')}
                                        </Text>
                                    </Text>
                                </View>
                            )}
                            <View style={this.themeSettingsForm.styles.userContainer}>
                                <UserImage
                                    user={user}
                                    onImageReady={this.onDoneCropping}
                                    translate={this.translate}
                                    theme={this.theme}
                                    themeForms={this.themeForms}
                                    userImageUri={userImageUri}
                                />
                                <BaseInput
                                    variant="square"
                                    label={this.translate(
                                        'forms.settings.labels.userName'
                                    )}
                                    labelStyle={this.themeForms.styles.inputLabelLightFaded}
                                    value={inputs.userName}
                                    onChangeText={(text) =>
                                        this.onInputChange('userName', text)
                                    }
                                    errorMessage={formErrors.userName}
                                    rightIcon={
                                        <FontAwesomeIcon
                                            name="user"
                                            size={22}
                                            color={this.theme.colorVariations.primary3Fade}
                                        />
                                    }
                                    themeForms={this.themeForms}
                                />
                                <BaseInput
                                    variant="square"
                                    inputRef={(component) => (this.firstNameInputRef = component)}
                                    label={this.translate(
                                        'forms.settings.labels.firstName'
                                    )}
                                    labelStyle={this.themeForms.styles.inputLabelLightFaded}
                                    value={inputs.firstName}
                                    onChangeText={(text) =>
                                        this.onInputChange('firstName', text)
                                    }
                                    errorMessage={formErrors.firstName}
                                    rightIcon={
                                        <FontAwesomeIcon
                                            name="smile"
                                            size={22}
                                            color={this.theme.colorVariations.primary3Fade}
                                        />
                                    }
                                    themeForms={this.themeForms}
                                />
                                <BaseInput
                                    variant="square"
                                    label={this.translate(
                                        'forms.settings.labels.lastName'
                                    )}
                                    labelStyle={this.themeForms.styles.inputLabelLightFaded}
                                    value={inputs.lastName}
                                    onChangeText={(text) =>
                                        this.onInputChange('lastName', text)
                                    }
                                    errorMessage={formErrors.lastName}
                                    rightIcon={
                                        <FontAwesomeIcon
                                            name="smile-beam"
                                            size={22}
                                            color={this.theme.colorVariations.primary3Fade}
                                        />
                                    }
                                    themeForms={this.themeForms}
                                />
                                <BaseInput
                                    variant="square"
                                    disabled
                                    label={this.translate(
                                        'forms.settings.labels.email'
                                    )}
                                    labelStyle={this.themeForms.styles.inputLabelLightFaded}
                                    value={inputs.email}
                                    // onChangeText={(text) =>
                                    //     this.onInputChange('email', text)
                                    // }
                                    rightIcon={
                                        <MaterialIcon
                                            name="email"
                                            size={24}
                                            color={this.theme.colorVariations.primary3Fade}
                                        />
                                    }
                                    themeForms={this.themeForms}
                                />
                                {/* TODO: RMOBILE-26: Use react-native-phone-input */}
                                <BaseInput
                                    variant="square"
                                    disabled
                                    label={this.translate(
                                        'forms.settings.labels.phoneNumber'
                                    )}
                                    labelStyle={this.themeForms.styles.inputLabelLightFaded}
                                    value={inputs.phoneNumber}
                                    // onChangeText={(text) =>
                                    //     this.onInputChange('phoneNumber', text)
                                    // }
                                    rightIcon={
                                        <MaterialIcon
                                            name="phone"
                                            size={24}
                                            color={this.theme.colorVariations.primary3Fade}
                                        />
                                    }
                                    themeForms={this.themeForms}
                                />
                                <Text style={[this.theme.styles.sectionTitle, spacingStyles.marginTopLg]}>
                                    {this.translate('forms.settings.labels.bioHeader')}
                                </Text>
                                <RoundTextInput
                                    placeholder={this.translate(
                                        'forms.settings.labels.bio'
                                    )}
                                    value={inputs.settingsBio}
                                    onChangeText={(text) =>
                                        this.onInputChange('settingsBio', text)
                                    }
                                    minHeight={110}
                                    numberOfLines={5}
                                    themeForms={this.themeForms}
                                    maxLength={255}
                                />
                                <Text style={textStyles.textRight}>{`${inputs.settingsBio?.length}/255`}</Text>
                            </View>
                            <View style={this.theme.styles.sectionContainer}>
                                <Text style={this.theme.styles.sectionTitle}>
                                    {pageHeaderAdvancedSettings}
                                </Text>
                            </View>
                            <View style={this.themeSettingsForm.styles.advancedContainer}>
                                <Text style={this.theme.styles.sectionDescription}>
                                    <Text
                                        style={this.themeForms.styles.buttonLink}
                                        onPress={this.goToManageAccount}>{this.translate('forms.settings.buttons.manageAccount')}</Text>
                                </Text>
                            </View>
                            {user.details?.isBusinessAccount && (
                                <View style={this.themeSettingsForm.styles.advancedContainer}>
                                    <Text style={this.theme.styles.sectionDescription}>
                                        <Text
                                            style={this.themeForms.styles.buttonLink}
                                            onPress={this.goToManageSpaces}>{this.translate('forms.settings.buttons.manageSpaces')}</Text>
                                    </Text>
                                </View>
                            )}
                            <View style={this.theme.styles.sectionContainer} onLayout={this.onPasswordSectionLayout}>
                                <Text style={this.theme.styles.sectionTitle}>
                                    {pageHeaderPassword}
                                </Text>
                            </View>
                            <View style={this.themeSettingsForm.styles.passwordContainer}>
                                <PasswordRequirements translate={this.translate} password={inputs.password} themeForms={this.themeForms} />
                                <PasswordInput
                                    variant="square"
                                    placeholder={this.translate(
                                        'forms.settings.labels.password'
                                    )}
                                    placeholderTextColor={this.themeForms.styles.placeholderText.color}
                                    value={inputs.oldPassword}
                                    onChangeText={(text) =>
                                        this.onInputChange('oldPassword', text)
                                    }
                                    errorMessage={formErrors.oldPassword}
                                    translate={this.translate}
                                    iconColor={this.theme.colorVariations.primary3Fade}
                                    themeForms={this.themeForms}
                                    testID="settings-old-password"
                                />
                                <PasswordInput
                                    variant="square"
                                    placeholder={this.translate(
                                        'forms.settings.labels.newPassword'
                                    )}
                                    placeholderTextColor={this.themeForms.styles.placeholderText.color}
                                    value={inputs.password}
                                    onChangeText={(text) =>
                                        this.onInputChange('password', text)
                                    }
                                    errorMessage={formErrors.password}
                                    translate={this.translate}
                                    iconColor={this.theme.colorVariations.primary3Fade}
                                    themeForms={this.themeForms}
                                    testID="settings-new-password"
                                />
                                <PasswordInput
                                    variant="square"
                                    placeholder={this.translate(
                                        'forms.settings.labels.repeatPassword'
                                    )}
                                    placeholderTextColor={this.themeForms.styles.placeholderText.color}
                                    value={inputs.repeatPassword}
                                    onChangeText={(text) =>
                                        this.onInputChange('repeatPassword', text)
                                    }
                                    errorMessage={formErrors.repeatPassword}
                                    translate={this.translate}
                                    iconColor={this.theme.colorVariations.primary3Fade}
                                    themeForms={this.themeForms}
                                    testID="settings-repeat-password"
                                />
                                <Button
                                    type="clear"
                                    titleStyle={this.themeForms.styles.buttonLink}
                                    title={this.translate(
                                        'forms.loginForm.buttons.forgotPassword'
                                    )}
                                    containerStyle={[
                                        spacingStyles.marginTopSm,
                                        spacingStyles.marginBotSm,
                                    ]}
                                    onPress={() => navigation.navigate('ForgotPassword')}
                                />
                            </View>
                        </View>
                    </KeyboardAwareScrollView>
                </SafeAreaView>
                <View style={this.themeMenu.styles.submitButtonContainerFloat}>
                    <Button
                        buttonStyle={this.themeForms.styles.buttonPrimary}
                        disabledStyle={this.themeForms.styles.buttonDisabled}
                        titleStyle={this.themeForms.styles.buttonTitle}
                        disabledTitleStyle={this.themeForms.styles.buttonTitleDisabled}
                        title={this.translate(
                            'forms.settings.buttons.submit'
                        )}
                        onPress={this.onSubmit}
                        disabled={isSubmitting}
                        loading={isSubmitting}
                    />
                </View>
                <MainButtonMenu
                    navigation={navigation}
                    onActionButtonPress={this.handleRefresh}
                    translate={this.translate}
                    user={user}
                    themeMenu={this.themeMenu}
                />
            </>
        );
    }
}

export default connect(mapStateToProps, mapDispatchToProps)(Settings);
