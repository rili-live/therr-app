import React from 'react';
import { ScrollView, View, Text, Pressable } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { connect } from 'react-redux';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { IUserState } from 'therr-react/types';
import permissions from '../../utilities/permissionsOrchestrator';
import { isStorePlatform } from '../../utilities/storePlatform';
import translator from '../../utilities/translator';
import { buildStyles } from '../../styles';
import { buildStyles as buildButtonStyles } from '../../styles/buttons';
import { buildStyles as buildHabitStyles } from '../../styles/habits';
import { Button } from '../../components/BaseButton';
import BaseStatusBar from '../../components/BaseStatusBar';

export const HABITS_PUSH_OPTIN_SHOWN = 'HABITS_PUSH_OPTIN_SHOWN';

interface IHabitsPushOptInProps {
    user: IUserState;
    navigation: any;
}

const mapStateToProps = (state: any) => ({ user: state.user });

class HabitsPushOptIn extends React.Component<IHabitsPushOptInProps> {
    private translate: (key: string, params?: any) => string;
    private theme = buildStyles();
    private themeButtons = buildButtonStyles();
    private themeHabits = buildHabitStyles();

    constructor(props: IHabitsPushOptInProps) {
        super(props);
        this.theme = buildStyles(props.user.settings?.mobileThemeName);
        this.themeButtons = buildButtonStyles(props.user.settings?.mobileThemeName);
        this.themeHabits = buildHabitStyles(props.user.settings?.mobileThemeName);
        this.translate = (key, params) => translator(props.user.settings?.locale || 'en-us', key, params);
    }

    componentDidMount() {
        this.props.navigation.setOptions({
            title: this.translate('pages.pushOptIn.title'),
        });
    }

    markShownAndContinue = async () => {
        try {
            await AsyncStorage.setItem(HABITS_PUSH_OPTIN_SHOWN, 'true');
        } catch {
            // non-fatal — worst case the screen shows again next launch
        }
        this.props.navigation.reset({ index: 0, routes: [{ name: 'HabitsDashboard' }] });
    };

    // This screen is itself the soft-ask primer, so it goes through the orchestrator's
    // custom-primer entry point rather than `permissions.request` (which would stack a
    // second explainer modal on top of it) and rather than calling notifee/PermissionsAndroid
    // directly (which asks the OS but never tells the rest of the app about it).
    //
    // Going through the orchestrator is what registers the FCM device token: Layout
    // subscribes via `permissions.onGranted('notifications')`. Requesting the OS
    // permission here in isolation left the token unregistered server-side until the
    // next cold start, so a brand-new user who opted in during onboarding got no push
    // notifications at all for the remainder of that session.
    requestPermissions = async () => {
        try {
            await permissions.requestAfterCustomPrimer('notifications', { trigger: 'habitsOnboarding' });
        } catch {
            // user denied or error — proceed regardless; we don't block onboarding
        }
        await this.markShownAndContinue();
    };

    render() {
        const { user } = this.props;

        return (
            <>
                <BaseStatusBar therrThemeName={user.settings?.mobileThemeName} />
                {/* `edges={['bottom']}`: Layout pads the header, but this screen has no
                    ButtonMenu and its ScrollView runs to the bottom edge. React Native's
                    own SafeAreaView is a no-op on Android, so that last row sat under the
                    gesture handle. */}
                <SafeAreaView
                    edges={['bottom']}
                    style={[this.theme.styles.safeAreaView, this.themeHabits.styles.dashboardContainer]}
                >
                    <ScrollView contentContainerStyle={{ padding: 24, paddingTop: 48 }}>
                        <Text style={{ fontSize: 64, textAlign: 'center', marginBottom: 16 }}>{'🔔'}</Text>
                        <Text style={[this.themeHabits.styles.dashboardGreeting, { textAlign: 'center', fontSize: 24 }]}>
                            {this.translate('pages.pushOptIn.title')}
                        </Text>
                        <Text style={[this.themeHabits.styles.dashboardSubtitle, { textAlign: 'center', marginTop: 12 }]}>
                            {this.translate(isStorePlatform() ? 'pages.pushOptIn.subtitle' : 'pages.pushOptIn.subtitleNoStore')}
                        </Text>
                        <View style={{ marginTop: 32 }}>
                            <Text style={[this.themeHabits.styles.streakMilestoneText, { marginBottom: 8 }]}>
                                {'✅'} {this.translate('pages.pushOptIn.benefit1')}
                            </Text>
                            <Text style={[this.themeHabits.styles.streakMilestoneText, { marginBottom: 8 }]}>
                                {'✅'} {this.translate('pages.pushOptIn.benefit2')}
                            </Text>
                            <Text style={[this.themeHabits.styles.streakMilestoneText, { marginBottom: 8 }]}>
                                {'✅'} {this.translate('pages.pushOptIn.benefit3')}
                            </Text>
                        </View>
                    </ScrollView>
                    <View style={{ padding: 24 }}>
                        <Button
                            buttonStyle={[this.themeButtons.styles.btnLargeWithText, { width: '100%' }]}
                            titleStyle={this.themeButtons.styles.btnLargeTitle}
                            title={this.translate('pages.pushOptIn.enableButton')}
                            onPress={this.requestPermissions}
                        />
                        <Pressable
                            onPress={this.markShownAndContinue}
                            style={{ alignItems: 'center', marginTop: 16, paddingVertical: 12 }}
                        >
                            <Text style={this.themeButtons.styles.btnTitleBlack}>
                                {this.translate('pages.pushOptIn.skipButton')}
                            </Text>
                        </Pressable>
                    </View>
                </SafeAreaView>
            </>
        );
    }
}

export default connect(mapStateToProps)(HabitsPushOptIn);
