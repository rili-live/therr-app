import React from 'react';
import { Share, View, Text } from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import { Button } from '../../../components/BaseButton';
import 'react-native-gesture-handler';
import { connect } from 'react-redux';
import { bindActionCreators } from 'redux';
import { getAnalytics, logEvent } from '@react-native-firebase/analytics';
import { UserConnectionsActions } from 'therr-react/redux/actions';
import { IUserState, IUserConnectionsState } from 'therr-react/types';
import FontAwesomeIcon from 'react-native-vector-icons/FontAwesome5';
import isEmail from 'validator/es/lib/isEmail';
import Alert from '../../../components/Alert';
import UsersActions from '../../../redux/actions/UsersActions';
import translator from '../../../utilities/translator';
import { buildInviteUrl } from '../../../utilities/shareUrls';
import RoundInput from '../../../components/Input/Round';
import PhoneNumberInput from '../../../components/Input/PhoneNumberInput';
import { buildStyles, addMargins } from '../../../styles';
import { buildStyles as buildAlertStyles } from '../../../styles/alerts';
import { buildStyles as buildFormStyles } from '../../../styles/forms';
import spacingStyles from '../../../styles/layouts/spacing';
import { DEFAULT_FIRSTNAME, DEFAULT_LASTNAME } from '../../../constants';
import OrDivider from '../../../components/Input/OrDivider';
import { synceMobileContacts } from '../../../utilities/contacts';
import { showPermissionSettingsToast } from '../../../utilities/permissionSettings';

interface ICreateConnectionDispatchProps {
    createUserConnection: Function;
    logout: Function;
    searchUserConnections: Function;
}

interface IStoreProps extends ICreateConnectionDispatchProps {
    user: IUserState;
    userConnections: IUserConnectionsState;
}

// Regular component props
export interface ICreateConnectionProps extends IStoreProps {
    didIgnoreNameConfirm: boolean;
    shouldLaunchContacts: boolean;
    navigation: any;
    toggleNameConfirmModal: () => any;
}

interface ICreateConnectionState {
    connectionContext: any;
    emailErrorMessage: string;
    inputs: any;
    isPhoneNumberValid: boolean;
    prevConnReqSuccess: string;
    prevConnReqError: string;
    isSubmitting: boolean;
    isNameConfirmModalVisible: boolean;
}

const mapStateToProps = (state: any) => ({
    user: state.user,
    userConnections: state.userConnections,
});

const mapDispatchToProps = (dispatch: any) =>
    bindActionCreators(
        {
            createUserConnection: UserConnectionsActions.create,
            logout: UsersActions.logout,
            searchUserConnections: UserConnectionsActions.search,
        },
        dispatch
    );

class CreateConnection extends React.Component<ICreateConnectionProps, ICreateConnectionState> {
    private translate: Function;
    private theme = buildStyles();
    private themeAlerts = buildAlertStyles();
    private themeForms = buildFormStyles();

    constructor(props) {
        super(props);

        this.state = {
            connectionContext: 'email',
            emailErrorMessage: '',
            inputs: {},
            prevConnReqError: '',
            prevConnReqSuccess: '',
            isPhoneNumberValid: false,
            isSubmitting: false,
            isNameConfirmModalVisible: false,
        };

        this.theme = buildStyles(props.user.settings?.mobileThemeName);
        this.themeAlerts = buildAlertStyles(props.user.settings?.mobileThemeName);
        this.themeForms = buildFormStyles(props.user.settings?.mobileThemeName);
        this.translate = (key: string, params: any) =>
            translator(props.user.settings?.locale || 'en-us', key, params);
    }

    componentDidMount() {
        const { navigation, shouldLaunchContacts, user, userConnections } = this.props;

        navigation.setOptions({
            title: this.translate('pages.activeConnections.headerTitle'),
        });

        if (!userConnections.connections.length) {
            this.props
                .searchUserConnections(
                    {
                        filterBy: 'acceptingUserId',
                        query: user.details && user.details.id,
                        itemsPerPage: 50,
                        pageNumber: 1,
                        orderBy: 'interactionCount',
                        order: 'desc',
                        shouldCheckReverse: true,
                    },
                    user.details && user.details.id
                )
                .catch(() => {});
        }

        if (shouldLaunchContacts) {
            this.onGetPhoneContacts();
        }
    }

    getConnectionDetails = (connection) => {
        const { user } = this.props;

        // Active connection format
        if (!connection.users) {
            return connection;
        }

        // User <-> User connection format
        return (
            connection.users.find(
                (u) => user.details && u.id !== user.details.id
            ) || {}
        );
    };

    getConnectionSubtitle = (connectionDetails) => {
        return `${connectionDetails.firstName || ''} ${
            connectionDetails.lastName || ''
        }`;
    };

    isConnReqFormDisabled = () => {
        const { connectionContext } = this.state;

        return connectionContext === 'email' && !this.isEmailValid();
    };

    isEmailValid = () => {
        return isEmail(this.state.inputs.email || '');
    };

    onConnectionPress = (connectionDetails) => {
        const { navigation } = this.props;

        navigation.navigate('DirectMessage', {
            connectionDetails,
        });
    };

    onInputChange = (name: string, value: string) => {
        let emailErrorMessage = '';

        const newInputChanges = {
            [name]: value,
        };

        if (name === 'email') {
            if (!this.isEmailValid()) {
                emailErrorMessage = this.translate('forms.createConnection.errorMessages.invalidEmail');
            }
        }

        this.setState({
            inputs: {
                ...this.state.inputs,
                ...newInputChanges,
            },
            emailErrorMessage,
            prevConnReqError: '',
            prevConnReqSuccess: '',
            isSubmitting: false,
        });
    };

    onBlurValidate = () => {
        let emailErrorMessage = '';

        if (!this.isEmailValid()) {
            emailErrorMessage = this.translate('forms.createConnection.errorMessages.invalidEmail');
        }

        this.setState({
            emailErrorMessage,
        });
    };

    isUserNameAnonymous = () => {
        const { user } = this.props;

        return user.details.firstName === DEFAULT_FIRSTNAME && user.details.lastName === DEFAULT_LASTNAME;
    };

    onSubmit = () => {
        const { connectionContext, inputs, isPhoneNumberValid } = this.state;
        const { createUserConnection, didIgnoreNameConfirm, user } = this.props;

        if (!didIgnoreNameConfirm && this.isUserNameAnonymous()) {
            this.onToggleNameConfirmModal();
            return;
        }

        if (connectionContext === 'phone' && !isPhoneNumberValid) {
            this.setState({
                prevConnReqError: this.translate('forms.createConnection.errorMessages.invalidPhoneNumber'),
            });
            return;
        }

        const reqBody: any = {
            requestingUserId: user.details.id,
            requestingUserFirstName: user.details.firstName,
            requestingUserLastName: user.details.lastName,
            requestingUserEmail: user.details.email?.toLowerCase(),
        };

        if (connectionContext === 'email') {
            reqBody.acceptingUserEmail = inputs.email?.toLowerCase();
        }
        if (connectionContext === 'phone') {
            reqBody.acceptingUserPhoneNumber = inputs.phoneNumber;
        }

        this.setState({ isSubmitting: true });

        createUserConnection(reqBody, user.details)
            .then(() => {
                logEvent(getAnalytics(),'connection_invites_sent', {
                    userId: user.details.id,
                }).catch((err) => console.log(err));
                this.setState({
                    inputs: {
                        email: '',
                        phoneNumber: '',
                    },
                    prevConnReqSuccess: this.translate('forms.createConnection.successMessages.connectionSent'),
                });
            })
            .catch((error) => {
                if (error.statusCode === 400 || error.statusCode === 404 || error.statusCode === 429) {
                    this.setState({
                        prevConnReqError: error.message,
                    });
                }
            })
            .finally(() => {
                this.setState({ isSubmitting: false });
            });
    };

    onPhoneInputChange = (value: string, isValid: boolean) => {
        this.setState({
            inputs: {
                ...this.state.inputs,
                phoneNumber: value,
            },
            prevConnReqError: '',
            prevConnReqSuccess: '',
            isPhoneNumberValid: isValid,
        });
    };

    onToggleNameConfirmModal = () => {
        this.props.toggleNameConfirmModal();
    };

    onGetPhoneContacts = () => {
        const { didIgnoreNameConfirm, navigation, user } = this.props;
        // TODO: Store permissions in redux
        const storePermissions = () => {};

        if (!didIgnoreNameConfirm && this.isUserNameAnonymous()) {
            this.onToggleNameConfirmModal();
            return;
        }

        this.setState({
            prevConnReqError: '',
            prevConnReqSuccess: '',
        });

        return synceMobileContacts({
            storePermissions,
            user,
        }).then((result) => {
            // A failed lookup (offline, server error) resolves with no matches. Opening the list anyway
            // would show friends already on the app as people to invite, so say the lookup failed.
            if (result?.isMatchingFailed) {
                throw new Error('contacts-matching-failed');
            }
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
                prevConnReqError: this.translate(
                    err?.message === 'permissions-denied'
                        ? 'pages.createProfile.syncContacts.permissionsDenied'
                        : 'pages.createProfile.syncContacts.errorMessage',
                    {},
                ),
            });
        });
    };

    onShareALink = () => {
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
        }).then((response) => {
            if (response.action === Share.sharedAction) {
                if (response.activityType) {
                    // shared with activity type of response.activityType
                } else {
                    // shared
                }
            } else if (response.action === Share.dismissedAction) {
                // dismissed
            }
        }).catch((err) => {
            console.error(err);
        });
    };

    render() {
        const {
            connectionContext,
            emailErrorMessage,
            inputs,
            isSubmitting,
            prevConnReqError,
            prevConnReqSuccess,
        } = this.state;

        /*
         * A KeyboardAwareScrollView, not a KeyboardAvoidingView over a one-item FlatList: the
         * email/phone field sits below two buttons and a divider, so on a short screen it lands
         * under the keyboard. The avoiding view could not lift it — its Android `height` behavior
         * measured this view's offset relative to its parent, which is short by the header, and
         * neither behavior scrolls a focused input into view. The aware scroll view does, and is
         * what every other form in the app uses.
         */
        return (
            <KeyboardAwareScrollView
                style={spacingStyles.flexOne}
                keyboardShouldPersistTaps="handled"
            >
                <View style={[this.theme.styles.body, spacingStyles.marginBotLg]}>
                    <View style={this.theme.styles.sectionContainer}>
                        <Text style={[this.theme.styles.sectionTitle, { marginBottom: 15 }]}>
                            {this.translate('pages.userProfile.h2.createConnection')}
                        </Text>
                        <Text style={[this.theme.styles.sectionDescription, { marginBottom: 25 }]}>
                            {this.translate('pages.userProfile.subtitles.createConnection')}
                        </Text>
                        <View style={this.theme.styles.sectionForm}>
                            <Button
                                containerStyle={{ marginBottom: 20 }}
                                buttonStyle={this.themeForms.styles.buttonRoundAlt}
                                // disabledTitleStyle={this.themeForms.styles.buttonTitleDisabled}
                                disabledStyle={this.themeForms.styles.buttonRoundDisabled}
                                disabledTitleStyle={this.themeForms.styles.buttonTitleDisabled}
                                titleStyle={this.themeForms.styles.buttonTitleAlt}
                                title={this.translate(
                                    'forms.createConnection.buttons.invitePhoneContacts'
                                )}
                                type="outline"
                                onPress={this.onGetPhoneContacts}
                                raised={false}
                            />
                            <Button
                                containerStyle={spacingStyles.marginBotMd}
                                buttonStyle={this.themeForms.styles.buttonRoundAlt}
                                // disabledTitleStyle={this.themeForms.styles.buttonTitleDisabled}
                                disabledStyle={this.themeForms.styles.buttonRoundDisabled}
                                disabledTitleStyle={this.themeForms.styles.buttonTitleDisabled}
                                titleStyle={this.themeForms.styles.buttonTitleAlt}
                                title={this.translate(
                                    'forms.createConnection.buttons.shareALink'
                                )}
                                type="outline"
                                onPress={this.onShareALink}
                                raised={false}
                            />
                            <Text style={[this.theme.styles.sectionDescription, { textAlign: 'center', fontSize: 12 }]}>
                                {this.translate('pages.userProfile.subtitles.whoInviteDisclaimer')}
                            </Text>
                            <OrDivider
                                translate={this.translate}
                                themeForms={this.themeForms}
                                containerStyle={{ marginTop: 20, marginBottom: 30 }}
                            />
                            {/* <ReactPicker
                                selectedValue={connectionContext}
                                style={this.themeForms.styles.picker}
                                itemStyle={this.themeForms.styles.pickerItem}
                                onValueChange={(itemValue) =>
                                    this.setState({ connectionContext: itemValue })
                                }>
                                <ReactPicker.Item label={this.translate(
                                    'forms.createConnection.labels.email'
                                )} value="email" />
                                <ReactPicker.Item label={this.translate(
                                    'forms.createConnection.labels.phone'
                                )} value="phone" />
                            </ReactPicker> */}
                            {
                                connectionContext === 'email' &&
                                <RoundInput
                                    placeholder={this.translate(
                                        'forms.createConnection.placeholders.email'
                                    )}
                                    value={inputs.email}
                                    onChangeText={(text) =>
                                        this.onInputChange('email', text)
                                    }
                                    onBlur={this.onBlurValidate}
                                    onSubmitEditing={() => this.onSubmit()}
                                    errorMessage={emailErrorMessage}
                                    autoCapitalize="none"
                                    autoCorrect={false}
                                    rightIcon={
                                        <FontAwesomeIcon
                                            name="envelope"
                                            size={22}
                                            color={this.theme.colorVariations.primary3Fade}
                                        />
                                    }
                                    themeForms={this.themeForms}
                                />
                            }
                            {
                                connectionContext === 'phone' &&
                                <PhoneNumberInput
                                    onChangeText={this.onPhoneInputChange}
                                    onSubmit={this.onSubmit}
                                    placeholder={this.translate('forms.settings.labels.phoneNumber')}
                                    translate={this.translate}
                                    theme={this.theme}
                                    themeForms={this.themeForms}
                                />
                            }
                            <Button
                                containerStyle={{ marginTop: 20 }}
                                buttonStyle={this.themeForms.styles.buttonPrimary}
                                disabledStyle={this.themeForms.styles.buttonDisabled}
                                disabledTitleStyle={this.themeForms.styles.buttonTitleDisabled}
                                titleStyle={this.themeForms.styles.buttonTitle}
                                title={this.translate(
                                    'forms.createConnection.buttons.submit'
                                )}
                                onPress={this.onSubmit}
                                disabled={this.isConnReqFormDisabled() || isSubmitting}
                                loading={isSubmitting}
                                raised={false}
                            />
                            <Alert
                                containerStyles={addMargins({
                                    marginTop: 24,
                                })}
                                isVisible={!!prevConnReqSuccess || !!prevConnReqError}
                                message={prevConnReqSuccess ? prevConnReqSuccess : prevConnReqError}
                                type={prevConnReqSuccess ? 'success' : 'error'}
                                themeAlerts={this.themeAlerts}
                            />
                        </View>
                    </View>
                </View>
            </KeyboardAwareScrollView>
        );
    }
}

export default connect(mapStateToProps, mapDispatchToProps)(CreateConnection);
