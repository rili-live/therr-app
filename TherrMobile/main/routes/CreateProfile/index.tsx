import React from 'react';
import { Share, View, Text, Platform } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import { connect } from 'react-redux';
import { bindActionCreators } from 'redux';
import {
    BrandVariations, Content, ErrorCodes, getPhoneAccountType,
} from 'therr-js-utilities/constants';
import { sanitizeUserName } from 'therr-js-utilities/sanitizers';
import { IUserState } from 'therr-react/types';
import LottieView from 'lottie-react-native';
import { getAnalytics, logEvent } from '@react-native-firebase/analytics';
import UsersActions from '../../redux/actions/UsersActions';
import translator from '../../utilities/translator';
import { buildInviteUrl } from '../../utilities/shareUrls';
import { buildStyles } from '../../styles';
import { buildStyles as buildAlertStyles } from '../../styles/alerts';
import { buildStyles as buildFTUIStyles } from '../../styles/first-time-ui';
import { buildStyles as buildFormStyles } from '../../styles/forms';
import { buildStyles as buildMenuStyles } from '../../styles/navigation/buttonMenu';
import { buildStyles as buildSettingsFormStyles } from '../../styles/forms/settingsForm';
import CreateProfileDetails from '../../components/0_First_Time_UI/onboarding-stages/CreateProfileDetails';
import CreateProfilePhoneVerify from '../../components/0_First_Time_UI/onboarding-stages/CreateProfilePhoneVerify';
import CreateProfilePicture from '../../components/0_First_Time_UI/onboarding-stages/CreateProfilePicture';
import CreateProfileInterests from '../../components/0_First_Time_UI/onboarding-stages/CreateProfileInterests';
import InterestsLoadError from '../../components/0_First_Time_UI/onboarding-stages/InterestsLoadError';
import InviteFriends from '../../components/0_First_Time_UI/onboarding-stages/InviteFriends';
import SyncContacts from '../../components/0_First_Time_UI/onboarding-stages/SyncContacts';
import StageProgressBar from '../../components/0_First_Time_UI/StageProgressBar';
import BaseStatusBar from '../../components/BaseStatusBar';
import { DEFAULT_FIRSTNAME, DEFAULT_LASTNAME } from '../../constants';
import { getApiErrorDetail } from '../../utilities/apiErrorMessage';
import { getImagePreviewPath } from '../../utilities/areaUtils';
import { getUserImageUri } from '../../utilities/content';
import { synceMobileContacts } from '../../utilities/contacts';
import { bypassInterestsRedirect } from '../../utilities/interestsRedirectGuard';
import { loadInterests } from '../../utilities/loadInterests';
import { showToast } from '../../utilities/toasts';
import { showPermissionSettingsToast } from '../../utilities/permissionSettings';
import { markContactsSkipped, markContactsSynced, markInterestsSelected } from '../../utilities/profileCompletion';
import { CURRENT_BRAND_VARIATION } from '../../config/brandConfig';
import { getHabitsLandingRouteName } from '../../utilities/brandLandingRoute';

const verifyPhoneLoader = require('../../assets/verify-phone-shield.json');

interface ICreateProfileDispatchProps {
    updateUser: Function;
    updateUserInterests: Function;
}

interface IStoreProps extends ICreateProfileDispatchProps {
    user: IUserState;
}

// Regular component props
export interface ICreateProfileProps extends IStoreProps {
    navigation: any;
    route?: any;
}

type StageType = 'details' | 'picture' | 'phone' | 'interests' | 'contacts' | 'invite';

/**
 * Order the guided flow walks through. Also drives the progress bar, so the
 * user always sees how much of the profile is left. `invite` is a closing
 * flourish rather than a profile field, so it is excluded from the count.
 *
 * HABITS drops two stages. Interests feed Therr's content discovery and nothing
 * in Habits reads them. Phone verification was the single largest measured
 * drop-off in the Habits funnel (~70% of users who reached it left), and the
 * only thing it gates is texting invites to people not yet on the app — so it
 * is asked just-in-time there instead (PhoneContacts routes a 403 back to the
 * `phone` stage). Both stages stay reachable by `route.params.stage`.
 *
 * HABITS also drops `contacts` (#3014 C7). Asked here, the permission came before the user had
 * any reason to share their address book. The pact wizard's partner step offers it instead,
 * where the user is choosing who to invite. The stage stays reachable from the profile
 * checklist through `route.params.stage`.
 * See docs/niche-sub-apps/habits/ONBOARDING_FRICTION_AUDIT.md.
 */
export const getStageOrder = (brandVariation: BrandVariations = CURRENT_BRAND_VARIATION): StageType[] => (
    brandVariation === BrandVariations.HABITS
        ? ['details', 'picture']
        : ['details', 'interests', 'picture', 'phone', 'contacts']
);

const STAGE_ORDER: StageType[] = getStageOrder();

/**
 * Order the back arrow walks, which is STAGE_ORDER plus `invite`. Kept separate because
 * STAGE_ORDER defines the progress *denominator* and must not count the invite prompt —
 * but back from `invite` should still return to the last tracked stage rather than falling
 * through to navigation.goBack() and leaving the flow entirely.
 */
const STAGE_BACK_ORDER: StageType[] = [...STAGE_ORDER, 'invite'];

interface ICreateProfileState {
    croppedImageDetails: any;
    errorMsg: string;
    hasInterestsLoadError: boolean;
    inputs: any;
    isLoadingInterests: boolean;
    isPhoneNumberValid: boolean;
    isSubmitting: boolean;
    isSyncingContacts: boolean;
    stage: StageType;
    interests: any;
}

const mapStateToProps = (state) => ({
    user: state.user,
});

const mapDispatchToProps = (dispatch: any) => bindActionCreators({
    updateUser: UsersActions.update,
    updateUserInterests: UsersActions.updateUserInterests,
}, dispatch);

export class CreateProfile extends React.Component<ICreateProfileProps, ICreateProfileState> {
    private scrollViewRef;
    private translate: Function;
    private theme = buildStyles();
    private themeAlerts = buildAlertStyles();
    private themeFTUI = buildFTUIStyles();
    private themeForms = buildFormStyles();
    private themeMenu = buildMenuStyles();
    private themeSettingsForm = buildSettingsFormStyles();

    constructor(props) {
        super(props);

        this.state = {
            croppedImageDetails: {},
            errorMsg: '',
            hasInterestsLoadError: false,
            inputs: {
                // Seeded from the account rather than defaulted, because sign-up now sets the
                // type up-front when the phone number already has an account. Leaving this
                // blank would submit `personal` on the next Save and quietly demote a creator
                // or business account into a duplicate type on that number.
                accountType: getPhoneAccountType(props.user.details),
                email: props.user.details.email,
                firstName: Platform.OS === 'ios' ? (props.user.details.firstName || DEFAULT_FIRSTNAME) : props.user.details.firstName,
                lastName: Platform.OS === 'ios' ? (props.user.details.lastName || DEFAULT_LASTNAME) : props.user.details.lastName,
                userName: props.user.details.userName,
                phoneNumber: props.user.details.phoneNumber,
            },
            interests: {},
            isLoadingInterests: true,
            isPhoneNumberValid: false,
            isSubmitting: false,
            isSyncingContacts: false,
            stage: props.route?.params?.stage || 'details',
        };

        this.theme = buildStyles(props.user.settings?.mobileThemeName);
        this.themeFTUI = buildFTUIStyles(props.user.settings?.mobileThemeName);
        this.themeForms = buildFormStyles(props.user.settings?.mobileThemeName);
        this.themeForms = buildFormStyles(props.user.settings?.mobileThemeName);
        this.themeMenu = buildMenuStyles(props.user.settings?.mobileThemeName);
        this.translate = (key: string, params: any) =>
            translator(props.user.settings?.locale || 'en-us', key, params);
    }

    componentDidMount() {
        const { user } = this.props;
        this.props.navigation.setOptions({
            title: this.translate('pages.createProfile.headerTitle'),
        });
        logEvent(getAnalytics(),'profile_create_start', {
            userId: user.details.id,
        }).catch((err) => console.log(err));

        this.requestInterests();
    }

    requestInterests = () => {
        this.setState({
            hasInterestsLoadError: false,
            isLoadingInterests: true,
        });

        loadInterests().then((interests) => {
            this.setState({
                interests,
            });
        }).catch((err) => {
            console.log(err);
            this.setState({
                hasInterestsLoadError: true,
            });
        }).finally(() => {
            this.setState({
                isLoadingInterests: false,
            });
        });
    };

    isFormUserDetailsDisabled() {
        const { inputs, isSubmitting } = this.state;

        // First/last name are intentionally optional during onboarding to reduce
        // friction; we prompt users to add their name later. Only a valid username
        // is required to advance. See onboarding friction review (2026-06).
        return (
            !inputs.userName ||
            inputs.userName?.length < 3 ||
            isSubmitting
        );
    }

    isFormInterestsDisabled() {
        const { isSubmitting } = this.state;

        // Whether at least one interest is selected is enforced by
        // CreateProfileInterests itself (it owns that selection state); here we
        // only block while a submit is in flight.
        return isSubmitting;
    }

    isFormPhoneDisabled() {
        const { inputs, isPhoneNumberValid, isSubmitting } = this.state;

        return (
            !inputs.phoneNumber ||
            !isPhoneNumberValid ||
            isSubmitting
        );
    }

    requestUserUpdate = (imageUploadResponse) => {
        const { user } = this.props;

        return this.props.updateUser(user.details?.id, {
            media: {
                profilePicture: {
                    altText: `${user.details?.firstName} ${user.details?.lastName}`,
                    type: Content.mediaTypes.USER_IMAGE_PUBLIC,
                    path: imageUploadResponse.path,
                },
            },
        });
    };

    onCropComplete = (croppedImageDetails) => {
        this.setState({
            croppedImageDetails,
        });
    };

    onContinue = () => {
        this.advanceFrom('picture');
    };

    /**
     * Move to the stage after `stage` in this brand's STAGE_ORDER.
     *
     * The last tracked stage goes on to the invite prompt, the same way `contacts` does
     * through `advancePastLastStage` (HABITS' order now ends on `picture`, #3014 C7). A stage
     * outside the order (HABITS' `phone`, opened just-in-time from an SMS invite) has nowhere
     * further to go, so hand back to whoever opened this screen.
     */
    advanceFrom = (stage: StageType) => {
        const index = STAGE_ORDER.indexOf(stage);
        const nextStage = index === -1 ? undefined : STAGE_ORDER[index + 1];

        if (index !== -1 && index === STAGE_ORDER.length - 1) {
            this.advancePastLastStage();
            return;
        }

        if (nextStage) {
            this.setState({
                errorMsg: '',
                stage: nextStage,
            });
            return;
        }

        const { navigation } = this.props;
        if (navigation.canGoBack?.()) {
            navigation.goBack();
            return;
        }

        this.onFinishOnboarding();
    };

    onSubmitInterests = (stage: StageType, interests: any) => {
        const { user } = this.props;

        this.setState({
            isSubmitting: true,
        });
        this.props.updateUserInterests({
            interests,
        })
            .then(() => {
                markInterestsSelected(user.details?.id);
                this.advanceFrom('interests');
            }).catch((error: any) => {
                // A toast, because this step has no place for `errorMsg`
                showToast.error({
                    text1: this.translate('pages.managePreferences.alertTitles.accountError'),
                    text2: getApiErrorDetail(error) || this.translate('forms.settings.backendErrorMessage'),
                });
            }).finally(() => {
                this.setState({
                    isSubmitting: false,
                });
            });
    };

    /** Offered only when the interests could not be loaded. Like the skip in ManagePreferences, it holds until logout or an app restart. */
    onSkipInterests = () => {
        bypassInterestsRedirect();
        this.advanceFrom('interests');
    };

    onSubmit = (stage: StageType, shouldSkipAdvance: boolean = false, verifiedPhoneNumber?: string) => {
        const { isPhoneNumberValid } = this.state;
        const {
            firstName,
            lastName,
            userName,
            phoneNumber,
            accountType,
        } = this.state.inputs;
        const { user } = this.props;

        const updateArgs: any = {
            email: user.details.email,
            // The profile can hold another number, or the placeholder Apple sign-in writes. Saving that
            // over the number just verified would count as a phone change and undo the verification.
            // An unfinished number, or only a dialing code after picking a country, is left out: the
            // server refuses it, and the whole save with it.
            phoneNumber: verifiedPhoneNumber || user.details.phoneNumber || (isPhoneNumberValid ? phoneNumber : undefined),
            firstName,
            lastName,
            userName,
        };

        if (CURRENT_BRAND_VARIATION !== BrandVariations.HABITS) {
            updateArgs.isBusinessAccount = accountType === 'business';
            updateArgs.isCreatorAccount = accountType === 'creator';
        }

        if (stage === 'phone' && !isPhoneNumberValid) {
            this.setState({
                errorMsg: this.translate('forms.createConnection.errorMessages.invalidPhoneNumber'),
            });
            return;
        }

        const isDisabled = (stage === 'details' && this.isFormUserDetailsDisabled()) || (stage === 'phone' && this.isFormPhoneDisabled());

        if (!isDisabled) {
            this.setState({
                errorMsg: '',
                isSubmitting: true,
            });
            this.props
                .updateUser(user.details.id, updateArgs)
                .then(() => {
                    if (phoneNumber) {
                        logEvent(getAnalytics(),'profile_create_update_phone', {
                            userId: user.details.id,
                        }).catch((err) => console.log(err));
                    }
                    if (!shouldSkipAdvance) {
                        this.advanceFrom(stage);
                    }
                })
                .catch((error: any) => {
                    // The account type or phone number collides with another account on the
                    // same number. The service's message is English-only, so translate here.
                    if (error?.errorCode === ErrorCodes.TOO_MANY_ACCOUNTS) {
                        this.setState({
                            errorMsg: this.translate('alertMessages.phoneNumberAlreadyInUse'),
                        });
                    } else if (
                        error.statusCode === 400 ||
                        error.statusCode === 401 ||
                        error.statusCode === 404
                    ) {
                        this.setState({
                            errorMsg: `${error.message}${
                                error.parameters
                                    ? '(' + error.parameters.toString() + ')'
                                    : ''
                            }`,
                        });
                    } else if (!error.statusCode || error.statusCode >= 500) {
                        this.setState({
                            errorMsg: this.translate('forms.settings.backendErrorMessage'),
                        });
                    }
                })
                .finally(() => {
                    this.scrollViewRef?.scrollTo({ x: 0, y: 0, animated: true });
                    this.setState({
                        isSubmitting: false,
                    });
                });
        }
    };

    onInputChange = (name: string, value: string) => {
        const { inputs } = this.state;
        let sanitizedValue = value;
        if (name === 'userName') {
            sanitizedValue = sanitizeUserName(value);
        }
        const newInputChanges = {
            [name]: sanitizedValue,
        };

        this.setState({
            inputs: {
                ...inputs,
                ...newInputChanges,
            },
            errorMsg: '',
            isSubmitting: false,
        });
    };

    onPickerChange = (name: string, value: boolean) => {
        const { inputs } = this.state;

        const newInputChanges = {
            [name]: value,
        };

        this.setState({
            inputs: {
                ...inputs,
                ...newInputChanges,
            },
            errorMsg: '',
            isSubmitting: false,
        });
    };

    onPhoneInputChange = (name: string, value: string, isValid: boolean) => {
        this.setState({
            isPhoneNumberValid: isValid,
        }, () => this.onInputChange(name, value));
    };

    onFinishOnboarding = () => {
        const { navigation, route, user } = this.props;

        // Entered from the "Finish your profile" checklist: return the user to
        // where they were rather than dumping them on the map mid-session.
        if (route?.params?.isGuidedStep && navigation.canGoBack?.()) {
            navigation.goBack();
            return;
        }

        logEvent(getAnalytics(), 'onboarding_complete', {
            userId: user.details?.id,
        }).catch((err) => console.log(err));

        // HABITS has no Map route — it is filtered out of the navigator, so
        // navigate('Map') silently did nothing and stranded the user on the last
        // onboarding stage until they restarted the app.
        if (CURRENT_BRAND_VARIATION === BrandVariations.HABITS) {
            getHabitsLandingRouteName().then((routeName) => {
                navigation.reset({
                    index: 0,
                    routes: [{ name: routeName }],
                });
            });
            return;
        }

        navigation.navigate('Map');
    };

    /** Index of the current stage in the guided flow, 1-based for display. */
    getStageStepNumber = (stage: StageType) => {
        const index = STAGE_ORDER.indexOf(stage);

        // `invite` sits past the tracked stages — show the bar as full.
        return index === -1 ? STAGE_ORDER.length : index + 1;
    };

    onGoBackStage = () => {
        const { navigation } = this.props;
        const { stage } = this.state;
        const currentIndex = STAGE_BACK_ORDER.indexOf(stage);

        if (currentIndex > 0) {
            this.setState({
                errorMsg: '',
                stage: STAGE_BACK_ORDER[currentIndex - 1],
            });
            return;
        }

        // Only the first stage falls out of the flow entirely.
        if (navigation.canGoBack?.()) {
            navigation.goBack();
        }
    };

    onSkipContactsSync = () => {
        const { user } = this.props;

        markContactsSkipped(user.details?.id);
        this.advancePastLastStage();
    };

    /**
     * Leaves the last tracked stage (`contacts` for Therr, `picture` for HABITS) or the contacts
     * stage opened from the checklist. The invite stage is a bonus prompt during first-run
     * onboarding. When the user arrived from the profile checklist, finish instead of tacking
     * on another ask.
     */
    advancePastLastStage = () => {
        const { route } = this.props;

        if (route?.params?.isGuidedStep) {
            this.onFinishOnboarding();
            return;
        }

        this.setState({
            errorMsg: '',
            stage: 'invite',
        });
    };

    onShareInviteLink = () => {
        const { user } = this.props;
        const locale = user.settings?.locale || 'en-us';
        const shareUrl = buildInviteUrl(locale, user.details.userName);
        Share.share({
            message: this.translate('forms.createConnection.shareLink.message', {
                inviteCode: user.details.userName,
                shareUrl,
            }),
            url: shareUrl,
            title: this.translate('forms.createConnection.shareLink.title'),
        }).catch((err) => console.error(err));
    };

    onSyncContacts = () => {
        const { navigation, user } = this.props;
        const storePermissions = () => {};

        this.setState({
            errorMsg: '',
            isSyncingContacts: true,
        });

        return synceMobileContacts({
            storePermissions,
            user,
        }).then((result) => {
            // A failed lookup (offline, server error) resolves with no matches. Listing every contact as
            // someone to invite would put friends already on the app in that list, so treat it as an error
            // and leave the step open for a retry.
            if (result?.isMatchingFailed) {
                throw new Error('contacts-matching-failed');
            }
            // Recorded before navigating so the profile checklist and the
            // people list both see the step as done on their next read.
            markContactsSynced(user.details?.id);
            navigation.navigate('PhoneContacts', {
                allContacts: result.contacts,
                matchedUsers: result.matchedUsers,
            });
        }).catch((err) => {
            console.log('Sync contacts error:', err);
            if (err?.isDeniedByOS) {
                showPermissionSettingsToast(this.translate, 'contacts');
                return;
            }
            this.setState({
                errorMsg: this.translate(
                    err?.message === 'permissions-denied'
                        ? 'pages.createProfile.syncContacts.permissionsDenied'
                        : 'pages.createProfile.syncContacts.errorMessage'
                ),
            });
        }).finally(() => {
            this.setState({
                isSyncingContacts: false,
            });
        });
    };

    render() {
        const { user } = this.props;
        const {
            hasInterestsLoadError,
            isLoadingInterests,
            interests,
            croppedImageDetails,
            errorMsg,
            inputs,
            isPhoneNumberValid,
            isSubmitting,
            isSyncingContacts,
            stage,
        } = this.state;
        const pageHeaderDetails = this.translate('pages.createProfile.pageHeaderDetails');
        const pageSubHeaderDetails = this.translate('pages.createProfile.pageSubHeaderDetails');
        // On HABITS this stage is only reached just-in-time, from texting an invite, so the
        // copy says why the number is needed there rather than framing it as account security.
        const isHabits = CURRENT_BRAND_VARIATION === BrandVariations.HABITS;
        const pageHeaderPhone = this.translate(isHabits ? 'pages.createProfile.pageHeaderPhoneHabits' : 'pages.createProfile.pageHeaderPhone');
        const pageSubHeaderPhone = this.translate(isHabits ? 'pages.createProfile.pageSubHeaderPhoneHabits' : 'pages.createProfile.pageSubHeaderPhone');
        const pageHeaderPicture = this.translate('pages.createProfile.pageHeaderPicture');
        const pageSubHeaderPicture = this.translate('pages.createProfile.pageSubHeaderPicture');
        const pageHeaderInterests = this.translate('pages.createProfile.pageHeaderInterests');
        const pageSubHeaderInterests = this.translate('pages.createProfile.pageSubHeaderInterests');
        const currentUserImageUri = getUserImageUri(user, 200);
        const userImageUri = getImagePreviewPath(croppedImageDetails.path) || currentUserImageUri;

        return (
            <>
                <BaseStatusBar therrThemeName={this.props.user.settings?.mobileThemeName}/>
                <SafeAreaView edges={[]}  style={this.theme.styles.safeAreaView}>
                    <StageProgressBar
                        currentStep={this.getStageStepNumber(stage)}
                        totalSteps={STAGE_ORDER.length}
                        onBack={this.onGoBackStage}
                        canGoBack={stage !== STAGE_BACK_ORDER[0]}
                        translate={this.translate as any}
                        theme={this.theme}
                    />
                    <KeyboardAwareScrollView
                        // Keeps the next field and the button above the keyboard while typing
                        bottomOffset={112}
                        // Without this the first tap on the button only closes the keyboard
                        keyboardShouldPersistTaps="handled"
                        contentInsetAdjustmentBehavior="automatic"
                        ref={(component) => (this.scrollViewRef = component)}
                        // style={this.theme.styles.scrollViewFull}
                        style={[this.theme.styles.bodyFlex, { padding: 0 }]}
                        contentContainerStyle={[this.theme.styles.bodyScroll, { minHeight: '100%' }]}
                    >
                        <View style={this.theme.styles.body}>
                            <View style={this.theme.styles.sectionContainer}>
                                {
                                    stage === 'details' &&
                                    <>
                                        <Text style={this.themeFTUI.styles.title}>
                                            {pageHeaderDetails}
                                        </Text>
                                        <Text style={this.themeFTUI.styles.subtitleCenter}>
                                            {pageSubHeaderDetails}
                                        </Text>
                                    </>
                                }
                                {
                                    stage === 'interests' &&
                                    <>
                                        <Text style={this.themeFTUI.styles.title}>
                                            {pageHeaderInterests}
                                        </Text>
                                        <Text style={this.themeFTUI.styles.subtitleCenter}>
                                            {pageSubHeaderInterests}
                                        </Text>
                                    </>
                                }
                                {
                                    stage === 'picture' &&
                                    <>
                                        <Text style={this.themeFTUI.styles.title}>
                                            {pageHeaderPicture}
                                        </Text>
                                        <Text style={this.themeFTUI.styles.subtitleCenter}>
                                            {pageSubHeaderPicture}
                                        </Text>
                                    </>
                                }
                                {
                                    stage === 'phone' &&
                                    <>
                                        <Text style={this.themeFTUI.styles.title}>
                                            {pageHeaderPhone}
                                        </Text>
                                        <Text style={this.themeFTUI.styles.subtitleCenter}>
                                            {pageSubHeaderPhone}
                                        </Text>
                                    </>
                                }
                                {
                                    stage === 'contacts' &&
                                    <>
                                        <Text style={this.themeFTUI.styles.title}>
                                            {this.translate('pages.createProfile.pageHeaderContacts')}
                                        </Text>
                                        <Text style={this.themeFTUI.styles.subtitleCenter}>
                                            {this.translate('pages.createProfile.pageSubHeaderContacts')}
                                        </Text>
                                    </>
                                }
                                {
                                    stage === 'invite' &&
                                    <>
                                        <Text style={this.themeFTUI.styles.title}>
                                            {this.translate('pages.createProfile.pageHeaderInvite')}
                                        </Text>
                                        <Text style={this.themeFTUI.styles.subtitleCenter}>
                                            {this.translate('pages.createProfile.pageSubHeaderInvite')}
                                        </Text>
                                    </>
                                }
                            </View>
                            {
                                (stage === 'details' || stage === 'phone') &&
                                <View style={[this.theme.styles.sectionContainer, { height: 50, marginBottom: 20 }]}>
                                    { stage === 'phone' &&
                                        <LottieView
                                            source={verifyPhoneLoader}
                                            style={this.themeFTUI.styles.formBGraphic}
                                            resizeMode="contain"
                                            autoPlay
                                            loop
                                        />
                                    }
                                </View>
                            }
                            {
                                stage === 'details' &&
                                <CreateProfileDetails
                                    errorMsg={errorMsg}
                                    inputs={inputs}
                                    isFormDisabled={this.isFormUserDetailsDisabled()}
                                    onInputChange={this.onInputChange}
                                    onPickerChange={this.onPickerChange}
                                    onSubmit={(shouldSkipAdvance) => this.onSubmit(stage, shouldSkipAdvance)}
                                    translate={this.translate}
                                    theme={this.theme}
                                    themeAlerts={this.themeAlerts}
                                    themeForms={this.themeForms}
                                    themeSettingsForm={this.themeSettingsForm}
                                />
                            }
                            {
                                stage === 'interests' && hasInterestsLoadError &&
                                <InterestsLoadError
                                    onRetry={this.requestInterests}
                                    onSkip={this.onSkipInterests}
                                    translate={this.translate}
                                    theme={this.theme}
                                    themeForms={this.themeForms}
                                    themeSettingsForm={this.themeSettingsForm}
                                />
                            }
                            {
                                stage === 'interests' && !hasInterestsLoadError &&
                                <CreateProfileInterests
                                    availableInterests={interests}
                                    isLoading={isLoadingInterests}
                                    isDisabled={this.isFormInterestsDisabled()}
                                    onSubmit={(selectedInterests) => this.onSubmitInterests(stage, selectedInterests)}
                                    translate={this.translate}
                                    theme={this.theme}
                                    themeForms={this.themeForms}
                                    themeSettingsForm={this.themeSettingsForm}
                                    submitButtonText={this.translate(
                                        'forms.createProfile.buttons.submit'
                                    )}
                                />
                            }
                            {
                                stage === 'picture' &&
                                <CreateProfilePicture
                                    user={user}
                                    errorMsg={errorMsg}
                                    isDisabled={isSubmitting}
                                    onCropComplete={this.onCropComplete}
                                    requestUserUpdate={this.requestUserUpdate}
                                    onInputChange={this.onPhoneInputChange}
                                    onContinue={() => this.onContinue()}
                                    translate={this.translate}
                                    theme={this.theme}
                                    themeAlerts={this.themeAlerts}
                                    themeForms={this.themeForms}
                                    themeSettingsForm={this.themeSettingsForm}
                                    userImageUri={userImageUri}
                                />
                            }
                            {
                                stage === 'phone' &&
                                <CreateProfilePhoneVerify
                                    user={user}
                                    errorMsg={errorMsg}
                                    // Only a number entered here: the profile can hold a placeholder instead of one
                                    initialPhoneNumber={isPhoneNumberValid ? inputs.phoneNumber : undefined}
                                    isFormDisabled={this.isFormPhoneDisabled()}
                                    onInputChange={this.onPhoneInputChange}
                                    onSubmit={() => this.onSubmit(stage)}
                                    onVerified={(verifiedPhoneNumber) => this.onSubmit(stage, false, verifiedPhoneNumber)}
                                    translate={this.translate}
                                    theme={this.theme}
                                    themeAlerts={this.themeAlerts}
                                    themeForms={this.themeForms}
                                    themeSettingsForm={this.themeSettingsForm}
                                />
                            }
                            {
                                stage === 'contacts' &&
                                <SyncContacts
                                    isSyncing={isSyncingContacts}
                                    errorMsg={errorMsg}
                                    onSyncContacts={this.onSyncContacts}
                                    onSkip={this.onSkipContactsSync}
                                    translate={this.translate}
                                    theme={this.theme}
                                    themeForms={this.themeForms}
                                    themeSettingsForm={this.themeSettingsForm}
                                />
                            }
                            {
                                stage === 'invite' &&
                                <InviteFriends
                                    onSkip={this.onFinishOnboarding}
                                    onShareLink={this.onShareInviteLink}
                                    // HABITS asks for contacts in the pact wizard instead (#3014 C7).
                                    onSyncContacts={CURRENT_BRAND_VARIATION === BrandVariations.HABITS ? undefined : this.onSyncContacts}
                                    translate={this.translate}
                                    theme={this.theme}
                                    themeForms={this.themeForms}
                                    themeSettingsForm={this.themeSettingsForm}
                                />
                            }
                        </View>
                    </KeyboardAwareScrollView>
                </SafeAreaView>
            </>
        );
    }
}

export default connect(mapStateToProps, mapDispatchToProps)(CreateProfile);
