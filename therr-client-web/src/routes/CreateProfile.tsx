import * as React from 'react';
import { connect } from 'react-redux';
import { bindActionCreators } from 'redux';
import ReactGA from 'react-ga4';
import { Location, Navigate } from 'react-router-dom';
import { AccessLevels, ErrorCodes } from 'therr-js-utilities/constants';
import { IUserState } from 'therr-react/types';
import { ApiService } from 'therr-react/services';
import CreateProfileForm from '../components/forms/CreateProfileForm';
import VerifyPhoneCodeForm from '../components/forms/VerifyPhoneCodeForm';
import UsersActions from '../redux/actions/UsersActions';
import withNavigation from '../wrappers/withNavigation';
import withTranslation from '../wrappers/withTranslation';
import { getReturnTo, routeAfterLogin } from './Login';

interface ICreateProfileRouterProps {
    location: Location;
    navigation: any;
}

interface ICreateProfileDispatchProps {
    updateUser: Function;
}

type IStoreProps = ICreateProfileDispatchProps

// Regular component props
interface ICreateProfileProps extends ICreateProfileRouterProps, IStoreProps {
    translate: (key: string, params?: any) => string;
    user?: IUserState;
}

interface ICreateProfileState {
    errorMessage: string;
    inputs: any;
    isSubmitting: boolean;
    isVerifyingPhone: boolean;
    phoneNumber: string;
}

const mapStateToProps = (state: any) => ({
    user: state.user,
});

const mapDispatchToProps = (dispatch: any) => bindActionCreators({
    updateUser: UsersActions.update,
}, dispatch);

/**
 * Login
 */
export class CreateProfileComponent extends React.Component<ICreateProfileProps, ICreateProfileState> {
    // Decided on arrival only: saving the form completes the profile while the phone step is still to come
    private isAlreadyComplete: boolean;

    constructor(props: ICreateProfileProps) {
        super(props);

        this.isAlreadyComplete = !props.user?.details?.accessLevels?.includes(AccessLevels.EMAIL_VERIFIED_MISSING_PROPERTIES);

        this.state = {
            errorMessage: '',
            inputs: {},
            isVerifyingPhone: false,
            isSubmitting: false,
            phoneNumber: '',
        };
    }

    componentDidMount() {
        document.title = `Therr | ${this.props.translate('pages.createProfile.pageTitle')}`;
    }

    setError = (errorMessage: string) => {
        this.setState({ errorMessage, isSubmitting: false }, () => {
            window.scrollTo({ top: 0, behavior: 'smooth' });
        });
    };

    getNextPage = () => {
        const returnTo = getReturnTo(this.props.location?.search);

        // Sending someone back to this page would leave them on it
        return returnTo && !returnTo.startsWith('/create-profile') ? returnTo : routeAfterLogin;
    };

    goToNextPage = () => {
        const { navigation } = this.props;

        navigation.navigate(this.getNextPage(), {
            state: {
                successMessage: this.props.translate('pages.createProfile.createProfileSuccess'),
            },
        });
    };

    onSubmitVerifyPhone = (updateArgs: any) => {
        const { user, updateUser } = this.props;
        const isResend = !updateArgs.userName; // Resend only passes phoneNumber

        this.setState({
            errorMessage: '',
            isSubmitting: true,
            phoneNumber: updateArgs.phoneNumber,
        });

        const argsWithoutPhone = { ...updateArgs };
        delete argsWithoutPhone.phoneNumber;
        // Extract isBusinessAccount to send to the API
        const { isBusinessAccount, ...profileArgs } = argsWithoutPhone;
        const updatePayload = {
            ...profileArgs,
            isBusinessAccount: !!isBusinessAccount,
        };

        // Skip profile update on resend (only re-trigger phone verification)
        const updatePromise = isResend
            ? Promise.resolve()
            : updateUser(user.details.id, updatePayload);

        updatePromise.then(() => {
            // The number is optional. It can be added and verified later, on /verify-phone.
            if (!updateArgs.phoneNumber) {
                this.goToNextPage();
                return;
            }

            ApiService.verifyPhone(updateArgs.phoneNumber).then(() => {
                ReactGA.event({
                    category: 'Registering',
                    action: 'verify_phone_desktop',
                });
                this.setState({
                    isVerifyingPhone: true,
                    isSubmitting: false,
                });
            }).catch((error) => {
                if (error?.errorCode === ErrorCodes.USER_EXISTS) {
                    this.setError(this.props.translate('pages.createProfile.phoneNumberAlreadyInUseError'));
                } else if (error?.errorCode === ErrorCodes.INVALID_REGION) {
                    this.setError(this.props.translate('pages.createProfile.phoneRegionNotSupportedError'));
                } else {
                    ReactGA.event({
                        category: 'Registering',
                        action: 'verify_phone_error_desktop',
                    });
                    this.setError(this.props.translate('pages.createProfile.verifyPhoneError'));
                }
            });
        }).catch((error: any) => {
            // Switching account type onto a number that already has one of that type. The
            // service's message is English-only, so translate rather than passing it through.
            if (error?.errorCode === ErrorCodes.TOO_MANY_ACCOUNTS) {
                this.setError(this.props.translate('pages.createProfile.phoneNumberAlreadyInUseError'));
            } else if (error.statusCode === 400) {
                this.setError(error.message);
            } else if (error.statusCode === 403) {
                this.setError(this.props.translate('pages.createProfile.authError'));
            } else {
                this.setError(this.props.translate('pages.createProfile.updateProfileError'));
            }
        });
    };

    onSubmitCode = (updateArgs: any) => {
        const { updateUser, user } = this.props;
        this.setState({
            errorMessage: '',
            isSubmitting: true,
        });
        ApiService.validateCode(updateArgs.verificationCode)
            .then(() => {
                updateUser(user.details.id, {
                    phoneNumber: this.state.phoneNumber,
                }).then(this.goToNextPage).catch((error: any) => {
                    if (error.statusCode === 400) {
                        this.setError(error.message);
                    } else if (error.statusCode === 403) {
                        this.setError(this.props.translate('pages.createProfile.authError'));
                    } else {
                        this.setError(this.props.translate('pages.createProfile.updateProfileError'));
                    }
                });
            })
            .catch((error) => {
                if (error.statusCode === 400) {
                    this.setError(this.props.translate('pages.createProfile.invalidCode'));
                } else {
                    this.setError(this.props.translate('pages.createProfile.verifyPhoneError'));
                }
            });
    };

    public render(): JSX.Element | null {
        const {
            errorMessage,
            isSubmitting,
            isVerifyingPhone,
            phoneNumber,
        } = this.state;

        if (this.isAlreadyComplete) {
            return <Navigate to={this.getNextPage()} replace />;
        }

        return (
            <div id="page_create_profile" className="flex-box space-evenly center row wrap-reverse">
                {
                    isVerifyingPhone
                        && <VerifyPhoneCodeForm
                            errorMessage={errorMessage}
                            onSubmit={this.onSubmitCode}
                            onSubmitVerify={() => this.onSubmitVerifyPhone({
                                phoneNumber,
                            })}
                            isSubmitting={isSubmitting}
                            title={this.props.translate('pages.createProfile.pageTitleVerify')}
                        />
                }
                {
                    !isVerifyingPhone
                        && <CreateProfileForm
                            errorMessage={errorMessage}
                            onSubmit={this.onSubmitVerifyPhone}
                            isSubmitting={isSubmitting}
                            title={this.props.translate('pages.createProfile.pageTitle')}
                        />
                }
            </div>
        );
    }
}

export default withNavigation(withTranslation(connect(mapStateToProps, mapDispatchToProps)(CreateProfileComponent)));
