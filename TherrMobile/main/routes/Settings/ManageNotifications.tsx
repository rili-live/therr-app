import React from 'react';
import { View, Text } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Switch } from 'react-native-paper';
import { Button } from '../../components/BaseButton';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import { connect } from 'react-redux';
import { bindActionCreators } from 'redux';
import { IUserState } from 'therr-react/types';
import { BrandVariations } from 'therr-js-utilities/constants';
import { CURRENT_BRAND_VARIATION } from '../../config/brandConfig';
import { showToast } from '../../utilities/toasts';
import MainButtonMenu from '../../components/ButtonMenu/MainButtonMenu';
import UsersActions from '../../redux/actions/UsersActions';
import translator from '../../utilities/translator';
import { buildStyles } from '../../styles';
import { buildStyles as buildButtonStyles } from '../../styles/buttons';
import { buildStyles as buildMenuStyles } from '../../styles/navigation/buttonMenu';
import { buildStyles as buildFormStyles } from '../../styles/forms';
import { buildStyles as buildSettingsFormStyles } from '../../styles/forms/settingsForm';
import { buildStyles as buildModalStyles } from '../../styles/modal';
import spacingStyles from '../../styles/layouts/spacing';
import getHabitsPushPreferences from './pushPreferences';
import DropDown from '../../components/Input/DropDown';
import {
    buildReminderTimeOptions,
    getReminderTimeInputs,
    IReminderTimeOption,
    toReminderTimePayload,
} from './reminderTimes';

/**
 * These two columns are read only by the HABITS daily digest
 * (users-service `handlers/habitsDigest`), so the section is gated rather than shown to
 * every brand. The gate is belt-and-braces on this branch — `niche/HABITS-general` only
 * ever builds the Habits app — but it keeps the screen correct if this file is ever
 * shared, and it documents who the toggles belong to.
 */
const isHabitsApp = CURRENT_BRAND_VARIATION === BrandVariations.HABITS;
import BaseStatusBar from '../../components/BaseStatusBar';

interface IManageNotificationsDispatchProps {
    updateUser: Function;
}

interface IStoreProps extends IManageNotificationsDispatchProps {
    user: IUserState;
}

// Regular component props
export interface IManageNotificationsProps extends IStoreProps {
    navigation: any;
}

interface IManageNotificationsState {
    errorMsg: string;
    successMsg: string;
    inputs: any;
    isSubmitting: boolean;
}

const NotificationSettingSwitch = ({
    onChange,
    label,
    value,
    translate,
    theme,
    themeForms,
    themeModal,
    disabled,
}) => {
    return (
        <View
            style={[
                themeForms.styles.switchSubContainer,
                spacingStyles.flexRow,
                spacingStyles.justifyCenter,
                spacingStyles.padBotXlg,
                spacingStyles.padHorizSm,
            ]}
        >
            <Text
                style={[
                    themeModal.styles.label,
                    spacingStyles.flexOne,
                ]}
                numberOfLines={2}
            >
                {label}
            </Text>
            <Switch
                style={[
                    themeForms.styles.switchButton,
                    spacingStyles.marginLtLg,
                    spacingStyles.marginRtLg,
                ]}
                color={theme.colors.primary3}
                onValueChange={onChange}
                value={value}
                disabled={disabled}
            />
            <Text
                style={[
                    themeModal.styles.label,
                    {
                        fontWeight: true ? '800' : '400',
                    },
                ]}
            >
                {value ? translate('forms.settings.buttons.on') : translate('forms.settings.buttons.off')}
            </Text>
        </View>
    );
};

/**
 * One labelled reminder-time picker. Every option is a time the users-service accepts,
 * so a save can never be rejected for a value chosen here.
 */
const ReminderTimePicker = ({
    label,
    description,
    options,
    value,
    onChange,
    enabled,
    themeForms,
    themeModal,
    theme,
}: {
    label: string;
    description?: string;
    options: IReminderTimeOption[];
    value: string;
    onChange: (newValue: string) => void;
    enabled: boolean;
    themeForms: any;
    themeModal: any;
    theme: any;
}) => (
    <View style={[spacingStyles.padBotLg, spacingStyles.padHorizSm]}>
        <Text style={themeModal.styles.label}>{label}</Text>
        <DropDown
            enabled={enabled}
            initialValue={value}
            options={options}
            onChange={(newValue) => onChange(newValue || '')}
            style={themeForms.styles.picker}
            formStyles={themeForms.styles}
        />
        {
            !!description &&
                <Text style={theme.styles.sectionDescription}>{description}</Text>
        }
    </View>
);

const mapStateToProps = (state) => ({
    user: state.user,
});

const mapDispatchToProps = (dispatch: any) => bindActionCreators({
    updateUser: UsersActions.update,
}, dispatch);

export class ManageNotifications extends React.Component<IManageNotificationsProps, IManageNotificationsState> {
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
            errorMsg: '',
            successMsg: '',
            inputs: {
                settingsEmailMarketing: props.user.settings.settingsEmailMarketing,
                settingsEmailBusMarketing: props.user.settings.settingsEmailBusMarketing,
                settingsEmailLikes: props.user.settings.settingsEmailLikes,
                settingsEmailInvites: props.user.settings.settingsEmailInvites,
                settingsEmailMentions: props.user.settings.settingsEmailMentions,
                settingsEmailMessages: props.user.settings.settingsEmailMessages,
                settingsEmailReminders: props.user.settings.settingsEmailReminders,
                settingsEmailBackground: props.user.settings.settingsEmailBackground,
                // An absent value renders as On, because absent means opted in. See
                // `getHabitsPushPreferences` for why.
                ...getHabitsPushPreferences(props.user.settings),
                // '' renders as "Default"; see `reminderTimes` for why it is not null.
                ...getReminderTimeInputs(props.user.settings),
                // The server mutes on `false` only, so a missing value is On
                settingsPushMentions: props.user.settings.settingsPushMentions !== false,
            },
            isSubmitting: false,
        };

        this.reloadTheme();
        this.translate = (key: string, params: any) =>
            translator(props.user.settings?.locale || 'en-us', key, params);
    }

    componentDidMount = () => {
        this.props.navigation.setOptions({
            title: this.translate('pages.manageNotifications.headerTitle'),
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

    onSubmit = () => {
        const { user } = this.props;

        const updateArgs: any = {
            ...this.state.inputs,
            // "Default" is '' in the form and must reach the server as null, which is
            // what clears a previously chosen time.
            ...toReminderTimePayload(this.state.inputs),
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
                text1: this.translate('pages.manageNotifications.alertTitles.notificationSettingsUpdated'),
                text2: this.translate('pages.manageNotifications.alertMessages.notificationSettingsUpdated'),
            });
        })
        .catch(() => {
            showToast.error({
                text1: this.translate('pages.manageNotifications.alertTitles.accountError'),
                text2: this.translate('pages.manageNotifications.alertMessages.notificationSettingsUpdatedError'),
            });
        })
        .finally(() => {
            this.scrollViewRef?.scrollTo({ x: 0, y: 0, animated: true });
        });

    onSwitchChange = (name: string) => {
        this.setState({
            inputs: {
                ...this.state.inputs,
                [name]: !this.state.inputs[name],
            },
        });
    };

    onReminderTimeChange = (name: string, value: string) => {
        this.setState({
            inputs: {
                ...this.state.inputs,
                [name]: value,
            },
        });
    };

    handleRefresh = () => {
        console.log('refresh');
    };

    render() {
        const { navigation, user } = this.props;
        const  { inputs, isSubmitting } = this.state;
        const pageHeaderAdvancedSettings = this.translate('pages.manageNotifications.pageHeaderEmailSettings');
        const pageHeaderPushSettings = this.translate('pages.manageNotifications.pageHeaderPushSettings');
        const locale = user.settings?.locale || 'en-us';
        const areRemindersOn = inputs.settingsPushHabitReminders !== false;
        const defaultTimeLabel = (time: string) => this.translate(
            'pages.manageNotifications.labels.defaultReminderTime',
            { time },
        );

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
                                <NotificationSettingSwitch
                                    label={this.translate('forms.settings.buttons.settingsEmailMarketing')}
                                    value={inputs.settingsEmailMarketing}
                                    onChange={() => this.onSwitchChange('settingsEmailMarketing')}
                                    theme={this.theme}
                                    themeForms={this.themeForms}
                                    themeModal={this.themeModal}
                                    translate={this.translate}
                                    disabled={isSubmitting}
                                />
                                <NotificationSettingSwitch
                                    label={this.translate('forms.settings.buttons.settingsEmailBusMarketing')}
                                    value={inputs.settingsEmailBusMarketing}
                                    onChange={() => this.onSwitchChange('settingsEmailBusMarketing')}
                                    theme={this.theme}
                                    themeForms={this.themeForms}
                                    themeModal={this.themeModal}
                                    translate={this.translate}
                                    disabled={isSubmitting}
                                />
                                <NotificationSettingSwitch
                                    label={this.translate('forms.settings.buttons.settingsEmailLikes')}
                                    value={inputs.settingsEmailLikes}
                                    onChange={() => this.onSwitchChange('settingsEmailLikes')}
                                    theme={this.theme}
                                    themeForms={this.themeForms}
                                    themeModal={this.themeModal}
                                    translate={this.translate}
                                    disabled={isSubmitting}
                                />
                                <NotificationSettingSwitch
                                    label={this.translate('forms.settings.buttons.settingsEmailInvites')}
                                    value={inputs.settingsEmailInvites}
                                    onChange={() => this.onSwitchChange('settingsEmailInvites')}
                                    theme={this.theme}
                                    themeForms={this.themeForms}
                                    themeModal={this.themeModal}
                                    translate={this.translate}
                                    disabled={isSubmitting}
                                />
                                <NotificationSettingSwitch
                                    label={this.translate('forms.settings.buttons.settingsEmailMentions')}
                                    value={inputs.settingsEmailMentions}
                                    onChange={() => this.onSwitchChange('settingsEmailMentions')}
                                    theme={this.theme}
                                    themeForms={this.themeForms}
                                    themeModal={this.themeModal}
                                    translate={this.translate}
                                    disabled={isSubmitting}
                                />
                                <NotificationSettingSwitch
                                    label={this.translate('forms.settings.buttons.settingsEmailMessages')}
                                    value={inputs.settingsEmailMessages}
                                    onChange={() => this.onSwitchChange('settingsEmailMessages')}
                                    theme={this.theme}
                                    themeForms={this.themeForms}
                                    themeModal={this.themeModal}
                                    translate={this.translate}
                                    disabled={isSubmitting}
                                />
                                <NotificationSettingSwitch
                                    label={this.translate('forms.settings.buttons.settingsEmailReminders')}
                                    value={inputs.settingsEmailReminders}
                                    onChange={() => this.onSwitchChange('settingsEmailReminders')}
                                    theme={this.theme}
                                    themeForms={this.themeForms}
                                    themeModal={this.themeModal}
                                    translate={this.translate}
                                    disabled={isSubmitting}
                                />
                                <NotificationSettingSwitch
                                    label={this.translate('forms.settings.buttons.settingsEmailBackground')}
                                    value={inputs.settingsEmailBackground}
                                    onChange={() => this.onSwitchChange('settingsEmailBackground')}
                                    theme={this.theme}
                                    themeForms={this.themeForms}
                                    themeModal={this.themeModal}
                                    translate={this.translate}
                                    disabled={isSubmitting}
                                />
                            </View>
                            <View style={this.theme.styles.sectionContainer}>
                                <Text style={this.theme.styles.sectionTitle}>
                                    {pageHeaderPushSettings}
                                </Text>
                            </View>
                            <View style={this.themeSettingsForm.styles.advancedContainer}>
                                <NotificationSettingSwitch
                                    label={this.translate('forms.settings.buttons.settingsPushMentions')}
                                    value={inputs.settingsPushMentions}
                                    onChange={() => this.onSwitchChange('settingsPushMentions')}
                                    theme={this.theme}
                                    themeForms={this.themeForms}
                                    themeModal={this.themeModal}
                                    translate={this.translate}
                                    disabled={isSubmitting}
                                />
                            </View>
                            {
                                isHabitsApp &&
                                    <>
                                        <View style={this.themeSettingsForm.styles.advancedContainer}>
                                            <NotificationSettingSwitch
                                                label={this.translate('forms.settings.buttons.settingsPushHabitReminders')}
                                                value={inputs.settingsPushHabitReminders}
                                                onChange={() => this.onSwitchChange('settingsPushHabitReminders')}
                                                theme={this.theme}
                                                themeForms={this.themeForms}
                                                themeModal={this.themeModal}
                                                translate={this.translate}
                                                disabled={isSubmitting}
                                            />
                                            <NotificationSettingSwitch
                                                label={this.translate('forms.settings.buttons.settingsPushStreakAlerts')}
                                                value={inputs.settingsPushStreakAlerts}
                                                onChange={() => this.onSwitchChange('settingsPushStreakAlerts')}
                                                theme={this.theme}
                                                themeForms={this.themeForms}
                                                themeModal={this.themeModal}
                                                translate={this.translate}
                                                disabled={isSubmitting}
                                            />
                                            <NotificationSettingSwitch
                                                label={this.translate('forms.settings.buttons.settingsPushLeaderboardAlerts')}
                                                value={inputs.settingsPushLeaderboardAlerts}
                                                onChange={() => this.onSwitchChange('settingsPushLeaderboardAlerts')}
                                                theme={this.theme}
                                                themeForms={this.themeForms}
                                                themeModal={this.themeModal}
                                                translate={this.translate}
                                                disabled={isSubmitting}
                                            />
                                        </View>
                                        <View style={this.theme.styles.sectionContainer}>
                                            <Text style={this.theme.styles.sectionTitle}>
                                                {this.translate('pages.manageNotifications.pageHeaderReminderTimes')}
                                            </Text>
                                            <Text style={this.theme.styles.sectionDescription}>
                                                {this.translate(areRemindersOn
                                                    ? 'pages.manageNotifications.reminderTimesDescription'
                                                    : 'pages.manageNotifications.reminderTimesOffDescription')}
                                            </Text>
                                        </View>
                                        <View style={this.themeSettingsForm.styles.advancedContainer}>
                                            <ReminderTimePicker
                                                label={this.translate('pages.manageNotifications.labels.morningReminderTime')}
                                                options={buildReminderTimeOptions('morning', locale, defaultTimeLabel)}
                                                value={inputs.settingsPreferredReminderTime}
                                                onChange={(value) => this.onReminderTimeChange('settingsPreferredReminderTime', value)}
                                                enabled={!isSubmitting && areRemindersOn}
                                                theme={this.theme}
                                                themeForms={this.themeForms}
                                                themeModal={this.themeModal}
                                            />
                                            <ReminderTimePicker
                                                label={this.translate('pages.manageNotifications.labels.eveningReminderTime')}
                                                description={this.translate('pages.manageNotifications.eveningReminderDescription')}
                                                options={buildReminderTimeOptions('evening', locale, defaultTimeLabel)}
                                                value={inputs.settingsPreferredEveningReminderTime}
                                                onChange={(value) => this.onReminderTimeChange('settingsPreferredEveningReminderTime', value)}
                                                enabled={!isSubmitting && areRemindersOn && inputs.settingsPushStreakAlerts !== false}
                                                theme={this.theme}
                                                themeForms={this.themeForms}
                                                themeModal={this.themeModal}
                                            />
                                        </View>
                                    </>
                            }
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
                        disabled={this.isFormDisabled()}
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

export default connect(mapStateToProps, mapDispatchToProps)(ManageNotifications);
