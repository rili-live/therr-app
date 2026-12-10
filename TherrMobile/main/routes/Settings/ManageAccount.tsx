import React from 'react';
import { View, Text } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import { connect } from 'react-redux';
import { bindActionCreators } from 'redux';
import { IUserState } from 'therr-react/types';
import { UsersService } from 'therr-react/services';
import { showToast } from '../../utilities/toasts';
import { getAnalytics, logEvent } from '@react-native-firebase/analytics';
import MainButtonMenu from '../../components/ButtonMenu/MainButtonMenu';
import UsersActions from '../../redux/actions/UsersActions';
import translator from '../../utilities/translator';
import { buildStyles } from '../../styles';
import { buildStyles as buildButtonStyles } from '../../styles/buttons';
import { buildStyles as buildMenuStyles } from '../../styles/navigation/buttonMenu';
import { buildStyles as buildFormStyles } from '../../styles/forms';
import { buildStyles as buildSettingsFormStyles } from '../../styles/forms/settingsForm';
import { buildStyles as buildModalStyles } from '../../styles/modal';
import BaseStatusBar from '../../components/BaseStatusBar';
import DeleteAccountModal from '../../components/Modals/DeleteAccountModal';
import ConfirmModal from '../../components/Modals/ConfirmModal';

interface IManageAccountDispatchProps {
    logout: Function;
    logoutEverywhere: Function;
    updateUser: Function;
}

interface IStoreProps extends IManageAccountDispatchProps {
    user: IUserState;
}

// Regular component props
export interface IManageAccountProps extends IStoreProps {
    navigation: any;
}

interface IManageAccountState {
    croppedImageDetails: any;
    errorMsg: string;
    successMsg: string;
    inputs: any;
    isCropping: boolean;
    isDeleteAccountModalVisible: boolean;
    isDeleting: boolean;
    isLogoutAllModalVisible: boolean;
    isLoggingOutAll: boolean;
    isSubmitting: boolean;
    passwordErrorMessage: string;
}

const mapStateToProps = (state) => ({
    user: state.user,
});

const mapDispatchToProps = (dispatch: any) => bindActionCreators({
    logout: UsersActions.logout,
    logoutEverywhere: UsersActions.logoutEverywhere,
    updateUser: UsersActions.update,
}, dispatch);

export class ManageAccount extends React.Component<IManageAccountProps, IManageAccountState> {
    private scrollViewRef;
    private translate: Function;
    private theme = buildStyles();
    private themeButtons = buildButtonStyles();
    private themeMenu = buildMenuStyles();
    private themeModal = buildModalStyles();
    private themeForms = buildFormStyles();
    private themeSettingsForm = buildSettingsFormStyles();

    constructor(props) {
        super(props);

        this.state = {
            croppedImageDetails: {},
            errorMsg: '',
            successMsg: '',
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
            isDeleteAccountModalVisible: false,
            isDeleting: false,
            isLogoutAllModalVisible: false,
            isLoggingOutAll: false,
            isSubmitting: false,
            passwordErrorMessage: '',
        };

        this.reloadTheme();
        this.translate = (key: string, params: any) =>
            translator(props.user.settings?.locale || 'en-us', key, params);
    }

    componentDidMount = () => {
        this.props.navigation.setOptions({
            title: this.translate('pages.advancedSettings.headerTitle'),
        });
    };

    onDeleteAccountConfirm = () => {
        const { logout, user } = this.props;

        this.setState({ isDeleting: true });

        logEvent(getAnalytics(),'account_delete_start', {
            userId: user.details.id,
        }).catch((err) => console.log(err));

        UsersService.delete(user.details.id).then(() => {
            logEvent(getAnalytics(),'account_delete_success', {
                userId: user.details.id,
            }).catch((err) => console.log(err));

            showToast.success({
                text1: this.translate('pages.advancedSettings.alertTitles.accountDeleted'),
                text2: this.translate('pages.advancedSettings.alertMessages.accountDeleted'),
                onHide: () => {
                    logout();
                },
            });
        }).catch((error) => {
            logEvent(getAnalytics(),'account_delete_failed', {
                userId: user.details.id,
                error: error?.message,
            }).catch((err) => console.log(err));
        }).finally(() => {
            this.setState({ isDeleting: false });
        });
    };

    toggleLogoutAllModal = (shouldOpen: boolean) => {
        this.setState({
            isLogoutAllModalVisible: shouldOpen,
        });
    };

    // Signs out every device and every brand's app (#3415). On failure nothing is signed out, and
    // the user is told so rather than shown a success: the request is the only thing that ends the
    // other sessions.
    onLogoutAllConfirm = () => {
        const { logoutEverywhere, user } = this.props;

        this.setState({ isLoggingOutAll: true });

        logoutEverywhere(user.details).catch((error: any) => {
            console.log(error);
            this.setState({
                isLoggingOutAll: false,
                isLogoutAllModalVisible: false,
            });
            showToast.error({
                text1: this.translate('pages.advancedSettings.alertTitles.logoutAllDevicesError'),
                text2: this.translate('pages.advancedSettings.alertMessages.logoutAllDevicesError'),
            });
        });
    };

    isFormDisabled() {
        const { isSubmitting } = this.state;

        return isSubmitting;
    }

    reloadTheme = () => {
        const themeName = this.props.user.settings?.mobileThemeName;

        this.theme = buildStyles(themeName);
        this.themeMenu = buildMenuStyles(themeName);
        this.themeForms = buildFormStyles(themeName);
        this.themeSettingsForm = buildSettingsFormStyles(themeName);
    };

    onSubmit = (shouldDeactivateAccount?: boolean) => {
        const { user } = this.props;

        const updateArgs: any = {
            settingsIsAccountSoftDeleted: !!shouldDeactivateAccount,
        };

        if (!this.isFormDisabled()) {
            this.setState({
                isSubmitting: true,
            });
            this.requestUserUpdate(user, updateArgs).finally(() => {
                this.setState({
                    isSubmitting: false,
                });
            });
        }
    };

    requestUserUpdate = (user, updateArgs) => this.props
        .updateUser(user.details.id, updateArgs)
        .then(() => {
            showToast.success({
                text1: this.translate('pages.advancedSettings.alertTitles.accountDeactived'),
                text2: this.translate('pages.advancedSettings.alertMessages.accountDeactived'),
            });
        })
        .catch((error: any) => {
            console.log(error);
            showToast.error({
                text1: this.translate('pages.advancedSettings.alertTitles.accountError'),
                text2: this.translate('pages.advancedSettings.alertMessages.accountDeactivedError'),
            });
        })
        .finally(() => {
            this.scrollViewRef?.scrollTo({ x: 0, y: 0, animated: true });
        });

    toggleDeleteAccountModal = (shouldOpen: boolean) => {
        this.setState({
            isDeleteAccountModalVisible: shouldOpen,
        });
    };

    onDeleteAccountModalClose = (action?: 'deactivate' | 'delete') => {
        this.setState({
            isDeleteAccountModalVisible: false,
        });

        if (action === 'deactivate') {
            this.onSubmit(true);
        } else if (action === 'delete') {
            this.onDeleteAccountConfirm();
        }
    };

    handleRefresh = () => {
        console.log('refresh');
    };

    render() {
        const { navigation, user } = this.props;
        const  { isDeleteAccountModalVisible, isDeleting, isLogoutAllModalVisible, isLoggingOutAll } = this.state;
        const pageHeaderAdvancedSettings = this.translate('pages.advancedSettings.pageHeaderAccountActions');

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
                            <View style={this.theme.styles.sectionContainer}>
                                <Text style={this.theme.styles.sectionTitle}>
                                    {pageHeaderAdvancedSettings}
                                </Text>
                            </View>
                            <View style={this.themeSettingsForm.styles.advancedContainer}>
                                <Text style={this.theme.styles.sectionDescription}>
                                    <Text
                                        accessibilityRole="button"
                                        style={this.themeForms.styles.buttonLink}
                                        onPress={() => this.toggleLogoutAllModal(true)}>{this.translate('pages.advancedSettings.logoutAllDevices')}</Text>
                                </Text>
                            </View>
                            <View style={this.themeSettingsForm.styles.advancedContainer}>
                                <Text style={this.theme.styles.sectionDescription}>
                                    <Text
                                        style={this.themeForms.styles.buttonLink}
                                        onPress={() => this.toggleDeleteAccountModal(true)}>{this.translate('forms.settings.buttons.deleteAccount')}</Text>
                                </Text>
                            </View>
                        </View>
                    </KeyboardAwareScrollView>
                </SafeAreaView>
                <MainButtonMenu
                    navigation={navigation}
                    onActionButtonPress={this.handleRefresh}
                    translate={this.translate}
                    user={user}
                    themeMenu={this.themeMenu}
                />
                <DeleteAccountModal
                    isDeleting={isDeleting}
                    isVisible={isDeleteAccountModalVisible}
                    translate={this.translate}
                    onRequestClose={(action) => this.onDeleteAccountModalClose(action)}
                    themeButtons={this.themeButtons}
                    themeModal={this.themeModal}
                />
                <ConfirmModal
                    headerText={this.translate('pages.advancedSettings.logoutAllDevicesConfirmHeader')}
                    isConfirming={isLoggingOutAll}
                    isVisible={isLogoutAllModalVisible}
                    onCancel={() => this.toggleLogoutAllModal(false)}
                    onConfirm={this.onLogoutAllConfirm}
                    text={this.translate('pages.advancedSettings.logoutAllDevicesConfirmText')}
                    textConfirm={this.translate('pages.advancedSettings.logoutAllDevicesConfirmButton')}
                    translate={this.translate}
                    themeButtons={this.themeButtons}
                    themeModal={this.themeModal}
                />
            </>
        );
    }
}

export default connect(mapStateToProps, mapDispatchToProps)(ManageAccount);
