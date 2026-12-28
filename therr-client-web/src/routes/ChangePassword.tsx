import * as React from 'react';
import { connect } from 'react-redux';
import { bindActionCreators } from 'redux';
import {
    Alert, Card, Container, Stack,
} from '@mantine/core';
import isValidPassword from 'therr-js-utilities/is-valid-password';
import { PasswordRequirements } from 'therr-react/components';
import {
    MantineButton,
    MantineInput,
} from 'therr-react/components/mantine';
import { IUserState } from 'therr-react/types';
import * as globalConfig from '../../../global-config';
import UsersActions from '../redux/actions/UsersActions';
import withNavigation from '../wrappers/withNavigation';
import withTranslation from '../wrappers/withTranslation';

interface IStoreProps extends IChangePasswordDispatchProps {
    user: IUserState;
}

interface IChangePasswordDispatchProps {
    changePassword: Function;
}

interface IChangePasswordState {
    inputs: any;
    errorReason: string;
    errorMessage: string;
    isSuccess: boolean;
}

interface IChangePasswordProps extends IStoreProps {
    translate: (key: string, params?: any) => string;
}

// Environment Variables
const envVars = globalConfig[process.env.NODE_ENV];

const mapStateToProps = (state: any) => ({
    user: state.user,
});

const mapDispatchToProps = (dispatch: any) => bindActionCreators({
    // Through the action rather than UsersService: a password change signs every session out,
    // this one included, and the action adopts the new tokens the response carries for it.
    changePassword: UsersActions.changePassword,
}, dispatch);

/**
 * ChangePassword
 */
export class ChangePasswordComponent extends React.Component<IChangePasswordProps & IChangePasswordDispatchProps, IChangePasswordState> {
    constructor(props: IChangePasswordProps & IChangePasswordDispatchProps) {
        super(props);

        this.state = {
            inputs: {},
            errorReason: '',
            errorMessage: '',
            isSuccess: false,
        };
    }

    componentDidMount() {
        document.title = `Therr | ${this.props.translate('pages.changePassword.pageTitle')}`;
    }

    isFormDisabled() {
        return !this.state.inputs.oldPassword || !isValidPassword(this.state.inputs.newPassword || '') || !this.isFormValid();
    }

    isFormValid() {
        return this.state.inputs.newPassword === this.state.inputs.newPasswordRepeat;
    }

    onSubmit = (event: any) => {
        event.preventDefault();
        // Enter submits too, whatever the button says
        if (this.isFormDisabled()) {
            return;
        }
        this.props.changePassword({
            oldPassword: this.state.inputs.oldPassword,
            newPassword: this.state.inputs.newPassword,
            email: this.props.user.details.email,
            userName: this.props.user.details.userName,
        })
            .then(() => {
                this.setState({
                    errorReason: '',
                    isSuccess: true,
                    inputs: {},
                });
            })
            .catch((error) => {
                if (error?.message === 'User not found') {
                    this.setState({
                        errorReason: 'UserNotFound',
                    });
                } else if (error?.message === 'User/password combination is incorrect') {
                    this.setState({
                        errorReason: 'IncorrectPassword',
                    });
                } else {
                    // A 4xx says what is wrong in the user's language. A 5xx message is for our logs.
                    const isExplained = error?.statusCode >= 400 && error?.statusCode < 500;
                    this.setState({
                        errorReason: 'Other',
                        errorMessage: (isExplained && error.message) || '',
                    });
                }
            });
    };

    onInputChange = (name: string, value: string) => {
        const newInputChanges = {
            [name]: value,
        };

        this.setState({
            inputs: {
                ...this.state.inputs,
                ...newInputChanges,
            },
            errorReason: '',
        });
    };

    render() {
        const { errorReason, isSuccess } = this.state;

        return (
            <div id="page_change_password">
                <Container size="sm">
                    <Card shadow="sm" padding="lg" radius="md" withBorder>
                        <Stack gap="sm">
                            <h1 className="margin-bot-lg">{this.props.translate('pages.changePassword.pageTitle')}</h1>

                            {
                                !errorReason && isSuccess
                                && <Alert color="green" variant="light">{this.props.translate('pages.changePassword.successMessage')}</Alert>
                            }
                            {
                                errorReason === 'UserNotFound'
                                && <Alert color="red" variant="light">{this.props.translate('pages.changePassword.failedMessageUserNotFound')}</Alert>
                            }
                            {
                                errorReason === 'IncorrectPassword'
                                && <Alert color="red" variant="light">{this.props.translate('pages.changePassword.failedMessageIncorrectPassword')}</Alert>
                            }
                            {
                                errorReason && errorReason !== 'UserNotFound' && errorReason !== 'IncorrectPassword'
                                && <Alert color="red" variant="light">
                                    {this.state.errorMessage || this.props.translate('pages.changePassword.failedMessage')}
                                </Alert>
                            }

                            <MantineInput
                                type="password"
                                id="old_password"
                                name="oldPassword"
                                value={this.state.inputs.oldPassword}
                                onChange={this.onInputChange}
                                onEnter={this.onSubmit}
                                translateFn={this.props.translate}
                                validations={['isRequired']}
                                label={this.props.translate('pages.changePassword.labels.oldPassword')}
                            />
                            <MantineInput
                                type="password"
                                id="new_password"
                                name="newPassword"
                                value={this.state.inputs.newPassword}
                                onChange={this.onInputChange}
                                onEnter={this.onSubmit}
                                translateFn={this.props.translate}
                                validations={['isRequired']}
                                label={this.props.translate('pages.changePassword.labels.newPassword')}
                            />
                            <MantineInput
                                type="password"
                                id="new_password_repeat"
                                name="newPasswordRepeat"
                                value={this.state.inputs.newPasswordRepeat}
                                onChange={this.onInputChange}
                                onEnter={this.onSubmit}
                                translateFn={this.props.translate}
                                validations={['isRequired']}
                                label={this.props.translate('pages.changePassword.labels.newPasswordRepeat')}
                            />

                            <PasswordRequirements
                                className="password-requirements mb-2 px-2"
                                password={this.state.inputs.newPassword || ''}
                                translate={this.props.translate}
                            />

                            <div className="form-field text-right">
                                <MantineButton
                                    id="email"
                                    text={this.props.translate('pages.changePassword.buttons.send')}
                                    onClick={this.onSubmit}
                                    disabled={this.isFormDisabled()}
                                    fullWidth
                                />
                            </div>
                        </Stack>
                    </Card>
                </Container>
            </div>
        );
    }
}

export default withNavigation(withTranslation(connect(mapStateToProps, mapDispatchToProps)(ChangePasswordComponent)));
