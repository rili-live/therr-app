import React from 'react';
import { Pressable, SectionList, View, Text } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { connect } from 'react-redux';
import { bindActionCreators } from 'redux';
import { IUserState } from 'therr-react/types';
import { showToast } from '../../utilities/toasts';
import { RefreshControl } from 'react-native-gesture-handler';
import { getAchievementsForBrand } from 'therr-js-utilities/config';
import { BrandVariations } from 'therr-js-utilities/constants';
import { CURRENT_BRAND_VARIATION } from '../../config/brandConfig';
import FontAwesome5Icon from 'react-native-vector-icons/FontAwesome5';
import MainButtonMenu from '../../components/ButtonMenu/MainButtonMenu';
import UsersActions from '../../redux/actions/UsersActions';
import addScreenReturnListener from '../../utilities/addScreenReturnListener';
import translator from '../../utilities/translator';
import {
    triggerClaimErrorFeedback,
    triggerClaimPressFeedback,
    triggerClaimSuccessFeedback,
} from '../../utilities/rewardFeedback';
import { recordPositiveSignal } from '../../utilities/appReviewPrompt';
import { buildStyles } from '../../styles';
import { buildStyles as buildMenuStyles } from '../../styles/navigation/buttonMenu';
import { buildStyles as buildAchievementStyles } from '../../styles/achievements';
import BaseStatusBar from '../../components/BaseStatusBar';
import AchievementTile from './AchievementTile';
import HabitCompanionCard from '../../components/HabitCompanion/HabitCompanionCard';

// The growing chameleon companion is a Friends with Habits feature: its stages are tuned to
// the habits achievement ladder, which no other brand earns.
const isHabitCompanionEnabled = CURRENT_BRAND_VARIATION === BrandVariations.HABITS;

interface IAchievementsDispatchProps {
    claimMyAchievement: Function;
    getMe: Function;
    getMyAchievements: Function;
    updateUser: Function;
}

interface IStoreProps extends IAchievementsDispatchProps {
    user: IUserState;
}

// Regular component props
export interface IAchievementsProps extends IStoreProps {
    navigation: any;
}

interface IAchievementsState {
    claimingIds: { [key: string]: boolean };
    collapsedSections: { [key: string]: boolean };
    isRefreshing: boolean;
}

const mapStateToProps = (state) => ({
    user: state.user,
});

const mapDispatchToProps = (dispatch: any) => bindActionCreators({
    claimMyAchievement: UsersActions.claimMyAchievement,
    getMe: UsersActions.getMe,
    getMyAchievements: UsersActions.getMyAchievements,
    updateUser: UsersActions.update,
}, dispatch);

export class Achievements extends React.Component<IAchievementsProps, IAchievementsState> {
    private scrollViewRef;
    private translate: Function;
    private theme = buildStyles();
    private themeMenu = buildMenuStyles();
    private themeAchievements = buildAchievementStyles();
    private unsubscribeNavigationListener;

    constructor(props) {
        super(props);

        this.state = {
            claimingIds: {},
            collapsedSections: {},
            isRefreshing: false,
        };

        this.theme = buildStyles(props.user.settings?.mobileThemeName);
        this.themeMenu = buildMenuStyles(props.user.settings?.mobileThemeName);
        this.themeAchievements = buildAchievementStyles(props.user.settings?.mobileThemeName);
        this.translate = (key: string, params: any) =>
            translator(props.user.settings?.locale || 'en-us', key, params);
    }

    componentDidMount = () => {
        this.props.navigation.setOptions({
            title: this.translate('pages.achievements.headerTitle'),
        });

        this.unsubscribeNavigationListener = addScreenReturnListener(this.props.navigation, () => {
            this.handleRefresh();
        });

        this.handleRefresh();
        this.backfillAccountCreatedAt();
    };

    componentWillUnmount() {
        if (this.unsubscribeNavigationListener) {
            this.unsubscribeNavigationListener();
        }
    }

    // The companion's "days together" gate reads user.details.createdAt. Sessions that signed in
    // before therr-react's extractUserData kept that field never had it, and only a fresh login
    // or a getMe() fills it — so fetch once here instead of leaving the companion stuck at 0 days.
    backfillAccountCreatedAt = () => {
        if (!isHabitCompanionEnabled || this.props.user.details?.createdAt) {
            return;
        }
        this.props.getMe().catch((err) => console.log(`Failed to fetch me: ${err?.message}`));
    };

    handleRefresh = () => {
        this.props.getMyAchievements().finally(() => {
            this.setState({
                isRefreshing: false,
            });
        });
    };

    handleClaim = (userAchievement: any) => {
        const { claimMyAchievement, getMyAchievements } = this.props;

        if (this.state.claimingIds[userAchievement.id]) {
            return;
        }

        // Tactile acknowledgement fires before the request so the button feels
        // instant even when the network is slow.
        triggerClaimPressFeedback();

        this.setState((prev) => ({
            claimingIds: { ...prev.claimingIds, [userAchievement.id]: true },
        }));

        claimMyAchievement(userAchievement.id, userAchievement.unclaimedRewardPts).then(() => {
            triggerClaimSuccessFeedback();
            // Counts toward the app-review prompt. Fire-and-forget: a storage failure must
            // not affect the claim that just succeeded.
            recordPositiveSignal('achievementClaimed').catch((err) => console.log('APP_REVIEW_SIGNAL_ERROR', err));
            showToast.success({
                text1: this.translate('alertTitles.coinsReceived'),
                text2: this.translate('alertMessages.coinsReceived', {
                    total: userAchievement.unclaimedRewardPts,
                }),
            });
            const claimedAchievement = {
                ...userAchievement,
                unclaimedRewardPts: 0,
                completedAt: userAchievement.completedAt || new Date().toISOString(),
            };
            getMyAchievements();
            this.onPressAchievement(claimedAchievement, true);
        }).catch(() => {
            triggerClaimErrorFeedback();
            showToast.error({
                text1: this.translate('alertTitles.backendErrorMessage'),
                text2: this.translate('alertMessages.backendErrorMessage'),
            });
        }).finally(() => {
            this.setState((prev) => {
                const next = { ...prev.claimingIds };
                delete next[userAchievement.id];
                return { claimingIds: next };
            });
        });
    };

    onPressAchievement = (userAchievement: any, isClaiming: boolean = false) => {
        const { navigation } = this.props;

        navigation.navigate('AchievementClaim', {
            userAchievement,
            isClaiming,
        });
    };

    goToLeaderboard = () => {
        const { navigation } = this.props;

        navigation.navigate('Leaderboard');
    };

    goToHabitBuddy = () => {
        const { navigation } = this.props;

        navigation.navigate('HabitBuddy');
    };

    renderListHeader = () => (
        <>
            {isHabitCompanionEnabled && (
                <HabitCompanionCard
                    achievements={this.props.user.achievements}
                    accountCreatedAt={this.props.user.details?.createdAt}
                    brandMemberships={this.props.user.details?.brandVariations}
                    brandVariation={CURRENT_BRAND_VARIATION}
                    themeAchievements={this.themeAchievements}
                    translate={this.translate as (key: string, params?: any) => string}
                    onPress={this.goToHabitBuddy}
                />
            )}
            {this.renderLeaderboardLink()}
        </>
    );

    renderLeaderboardLink = () => (
        <Pressable
            accessibilityRole="button"
            accessibilityLabel={this.translate('pages.achievements.buttons.viewLeaderboard')}
            onPress={this.goToLeaderboard}
            style={({ pressed }) => [
                this.themeAchievements.styles.leaderboardLink,
                pressed && this.themeAchievements.styles.leaderboardLinkPressed,
            ]}
        >
            <View style={this.themeAchievements.styles.leaderboardLinkContent}>
                <View style={this.themeAchievements.styles.leaderboardIconContainer}>
                    <FontAwesome5Icon
                        name="trophy"
                        size={14}
                        color={this.themeAchievements.colors.onBrand}
                    />
                </View>
                <Text style={this.themeAchievements.styles.leaderboardLinkText}>
                    {this.translate('pages.achievements.buttons.viewLeaderboard')}
                </Text>
            </View>
            <FontAwesome5Icon
                name="chevron-right"
                size={13}
                color={this.themeAchievements.colors.onBrand}
            />
        </Pressable>
    );

    toggleSection = (sectionTitle: string) => {
        this.setState((prevState) => ({
            collapsedSections: {
                ...prevState.collapsedSections,
                [sectionTitle]: !prevState.collapsedSections[sectionTitle],
            },
        }));
    };

    /** Groups achievements into sections for SectionList */
    getAchievementSections = () => {
        const { user } = this.props;

        const achArray = Object.values(user.achievements || {});
        const unclaimed: any[] = [];
        const incomplete: any[] = [];
        const claimedByClass: { [key: string]: any[] } = {};

        achArray.forEach((ach: any) => {
            if (!ach.completedAt) {
                incomplete.push(ach);
            } else if (ach.unclaimedRewardPts > 0) {
                unclaimed.push(ach);
            } else {
                const className = ach.achievementClass || 'other';
                if (!claimedByClass[className]) {
                    claimedByClass[className] = [];
                }
                claimedByClass[className].push(ach);
            }
        });

        const sections: any[] = [];

        if (unclaimed.length > 0) {
            sections.push({
                title: this.translate('pages.achievements.sections.unclaimed'),
                data: unclaimed,
                isCollapsible: false,
            });
        }

        if (incomplete.length > 0) {
            sections.push({
                title: this.translate('pages.achievements.sections.inProgress'),
                data: incomplete,
                isCollapsible: false,
            });
        }

        // Group completed by achievementClass — restricted to classes available for current brand
        const classNames = Object.keys(getAchievementsForBrand(CURRENT_BRAND_VARIATION));
        classNames.forEach((className) => {
            if (claimedByClass[className]?.length > 0) {
                const displayName = className.replace(/([A-Z])/g, ' $1').trim();
                const sectionTitle = `${displayName.charAt(0).toUpperCase()}${displayName.slice(1)}`;
                sections.push({
                    title: sectionTitle,
                    data: claimedByClass[className],
                    isCollapsible: true,
                    isCompleted: true,
                });
            }
        });

        return sections;
    };

    renderSectionHeader = ({ section }) => {
        const { collapsedSections } = this.state;
        const isCollapsed = collapsedSections[section.title];

        if (!section.isCollapsible) {
            return (
                <View style={this.themeAchievements.styles.sectionHeader}>
                    <Text style={this.themeAchievements.styles.sectionHeaderTitle}>
                        {section.title}
                    </Text>
                </View>
            );
        }

        return (
            <Pressable
                accessibilityRole="button"
                accessibilityState={{ expanded: !isCollapsed }}
                accessibilityLabel={section.title}
                onPress={() => this.toggleSection(section.title)}
                style={({ pressed }) => [
                    this.themeAchievements.styles.sectionHeader,
                    pressed && this.themeAchievements.styles.sectionHeaderPressed,
                ]}
            >
                <Text style={this.themeAchievements.styles.sectionHeaderTitle}>
                    {section.title}
                </Text>
                <View style={this.themeAchievements.styles.sectionHeaderTrailing}>
                    <Text style={this.themeAchievements.styles.sectionHeaderCount}>
                        {section.totalCount ?? section.data.length}
                    </Text>
                    <FontAwesome5Icon
                        name={isCollapsed ? 'chevron-down' : 'chevron-up'}
                        size={12}
                        color={this.themeAchievements.colors.onSurfaceMuted}
                    />
                </View>
            </Pressable>
        );
    };

    render() {
        const { navigation, user } = this.props;
        const { claimingIds, collapsedSections, isRefreshing } = this.state;
        const sections = this.getAchievementSections();

        // Apply collapsed state: replace data with empty array for collapsed sections
        // Preserve original count so header still shows it when collapsed
        const displaySections = sections.map((section) => ({
            ...section,
            totalCount: section.data.length,
            data: (section.isCollapsible && collapsedSections[section.title]) ? [] : section.data,
        }));

        return (
            <>
                <BaseStatusBar therrThemeName={this.props.user.settings?.mobileThemeName} />
                <SafeAreaView edges={[]}  style={[this.theme.styles.safeAreaView, { backgroundColor: this.theme.colors.backgroundGray }]}>
                    <View style={[this.theme.styles.body, { backgroundColor: this.theme.colors.backgroundGray }]}>
                        <SectionList
                            sections={displaySections}
                            keyExtractor={(item: any) => String(item.id)}
                            renderItem={({ item }) => <AchievementTile
                                claimText={this.translate('pages.achievements.info.claimRewards')}
                                completedText={this.translate('pages.achievements.info.completed')}
                                handleClaim={() => this.handleClaim(item)}
                                isClaiming={!!claimingIds[item.id]}
                                onPressAchievement={() => this.onPressAchievement(item)}
                                progressText={(params) => this.translate('pages.achievements.info.progressOf', params)}
                                themeAchievements={this.themeAchievements}
                                userAchievement={item}
                            />}
                            renderSectionHeader={this.renderSectionHeader}
                            ListHeaderComponent={this.renderListHeader()}
                            contentContainerStyle={this.themeAchievements.styles.listContentContainer}
                            refreshControl={<RefreshControl
                                refreshing={isRefreshing}
                                onRefresh={this.handleRefresh}
                            />}
                            ListEmptyComponent={
                                <View style={this.theme.styles.sectionContainer}>
                                    <Text style={this.theme.styles.sectionDescriptionCentered}>
                                        {this.translate(
                                            'pages.achievements.info.noAchievementsFound'
                                        )}
                                    </Text>
                                </View>
                            }
                            stickySectionHeadersEnabled={false}
                        />
                    </View>
                </SafeAreaView>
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

export default connect(mapStateToProps, mapDispatchToProps)(Achievements);
