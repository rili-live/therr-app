import React from 'react';
import {
    View, Text, ScrollView, Pressable, ActivityIndicator,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { connect } from 'react-redux';
import { bindActionCreators } from 'redux';
import MaterialIcon from 'react-native-vector-icons/MaterialIcons';
import Toast from 'react-native-toast-message';
import { HabitActions, UserConnectionsActions } from 'therr-react/redux/actions';
import { IUserState } from 'therr-react/types';
import { getApiErrorMessage } from '../../utilities/apiErrorMessage';
import HabitGlyph from '../../components/Habits/HabitGlyph';
import translator from '../../utilities/translator';
import { Button } from '../../components/BaseButton';
import { Avatar } from '../../components/BaseAvatar';
import { getUserImageUri } from '../../utilities/content';
import { buildStyles } from '../../styles';
import { buildStyles as buildButtonStyles } from '../../styles/buttons';
import { buildStyles as buildHabitStyles } from '../../styles/habits';
import { buttonMenuHeight } from '../../styles/navigation/buttonMenu';
import BaseStatusBar from '../../components/BaseStatusBar';
import {
    buildPactConnectionsQuery,
    getPactConnectionPartners,
    IPactConnectionPartner,
} from '../../utilities/pactConnections';

// Server caps a single add at this many; keep the client in step so the button disables before
// a request the API would reject.
const MAX_ADD_AT_ONCE = 5;

type IConnectionDetails = IPactConnectionPartner;

interface IDispatchProps {
    addPactMembers: Function;
    getPactDetails: Function;
    searchUserConnections: Function;
}

interface IStoreProps extends IDispatchProps {
    user: IUserState;
    userConnections: any;
}

export interface IAddPactMembersProps extends IStoreProps {
    navigation: any;
    // `any` (not a strict `{ params: { pactId } }`) so the connected component stays assignable to
    // React Navigation's ScreenComponentType — the same reason CreatePactInvite types it loosely.
    route: any;
}

interface IAddPactMembersState {
    selectedIds: string[];
    isSubmitting: boolean;
    isLoadingConnections: boolean;
}

const mapStateToProps = (state: any) => ({
    user: state.user,
    userConnections: state.userConnections,
});

const mapDispatchToProps = (dispatch: any) => bindActionCreators({
    addPactMembers: HabitActions.addPactMembers,
    getPactDetails: HabitActions.getPactDetails,
    searchUserConnections: UserConnectionsActions.search,
}, dispatch);

const partnerName = (details: IConnectionDetails, fallback: string): string => {
    const full = `${details.firstName || ''} ${details.lastName || ''}`.trim();
    return full || details.userName || fallback;
};

/**
 * Add people to an existing pact. Deliberately a small, dedicated screen rather than a detour
 * through the growth-critical create-pact wizard: the habit goal is already fixed (it is the
 * pact's), so all this needs is a multi-select over the user's connections and one call.
 */
export class AddPactMembers extends React.Component<IAddPactMembersProps, IAddPactMembersState> {
    private translate: (key: string, params?: any) => string;
    private theme = buildStyles();
    private themeButtons = buildButtonStyles();
    private themeHabits = buildHabitStyles();
    private isUnmounted = false;

    constructor(props: IAddPactMembersProps) {
        super(props);

        this.state = {
            selectedIds: [],
            isSubmitting: false,
            isLoadingConnections: false,
        };

        this.theme = buildStyles(props.user.settings?.mobileThemeName);
        this.themeButtons = buildButtonStyles(props.user.settings?.mobileThemeName);
        this.themeHabits = buildHabitStyles(props.user.settings?.mobileThemeName);
        this.translate = (key: string, params?: any) => translator(props.user.settings?.locale || 'en-us', key, params);
    }

    componentDidMount() {
        this.props.navigation.setOptions({
            title: this.translate('pages.pacts.addMembersTitle'),
        });
        this.loadConnections();
    }

    componentWillUnmount() {
        this.isUnmounted = true;
    }

    /**
     * Nothing else in Friends with Habits loads the full connection list — without this the
     * screen saw only whoever was online at that moment (see utilities/pactConnections.ts).
     * Rows already in the store render immediately; the spinner shows only when there are none.
     */
    loadConnections = () => {
        const { user, searchUserConnections } = this.props;
        const currentUserId = user.details?.id;
        if (!currentUserId || typeof searchUserConnections !== 'function') {
            return;
        }
        this.setState({ isLoadingConnections: true });
        Promise.resolve(searchUserConnections(buildPactConnectionsQuery(currentUserId), currentUserId))
            .catch(() => undefined)
            .finally(() => {
                if (!this.isUnmounted) {
                    this.setState({ isLoadingConnections: false });
                }
            });
    };

    getFriends = (): IConnectionDetails[] => {
        const { user, userConnections, route } = this.props;
        const currentUserId = user.details?.id || '';
        // Passed by PactDetail: anyone already active or invited, whom the server would drop from
        // the request anyway. Absent when reached some other way, in which case nothing is hidden.
        const existingMemberIds = new Set<string>((route?.params?.existingMemberIds || []).map(String));
        return getPactConnectionPartners(userConnections, currentUserId, existingMemberIds);
    };

    toggleSelected = (id: string) => {
        this.setState((prev) => {
            if (prev.selectedIds.includes(id)) {
                return { selectedIds: prev.selectedIds.filter((s) => s !== id) } as IAddPactMembersState;
            }
            if (prev.selectedIds.length >= MAX_ADD_AT_ONCE) {
                return prev;
            }
            return { selectedIds: [...prev.selectedIds, id] } as IAddPactMembersState;
        });
    };

    handleSubmit = () => {
        const { addPactMembers, getPactDetails, navigation, route } = this.props;
        const { pactId } = route.params;
        const { selectedIds } = this.state;

        if (!selectedIds.length) {
            return;
        }

        this.setState({ isSubmitting: true });

        addPactMembers(pactId, selectedIds)
            .then(() => {
                Toast.show({
                    type: 'success',
                    text1: this.translate('pages.pacts.addMembersSuccessTitle'),
                    text2: this.translate('pages.pacts.addMembersSuccessMessage', { count: selectedIds.length }),
                    visibilityTime: 2500,
                });
                // Refresh the pact the user is returning to so the new pending invites show.
                Promise.resolve(getPactDetails(pactId)).catch(() => undefined);
                navigation.goBack();
            })
            .catch((error: any) => {
                const apiMessage = getApiErrorMessage(error);
                Toast.show({
                    type: 'error',
                    text1: this.translate('pages.pacts.errorTitle'),
                    text2: apiMessage || this.translate('pages.pacts.addMembersError'),
                    visibilityTime: 3000,
                });
            })
            .finally(() => {
                this.setState({ isSubmitting: false });
            });
    };

    renderFriendRow = (friend: IConnectionDetails, index: number) => {
        const { selectedIds } = this.state;
        const isSelected = selectedIds.includes(friend.id);
        const name = partnerName(friend, this.translate('pages.pacts.partnerFallback'));

        return (
            <Pressable
                key={friend.id}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: isSelected }}
                accessibilityLabel={name}
                onPress={() => this.toggleSelected(friend.id)}
                style={({ pressed }) => [
                    this.themeHabits.styles.pactMemberRow,
                    index > 0 && this.themeHabits.styles.pactMemberRowDivided,
                    { paddingHorizontal: 16, alignItems: 'center' },
                    pressed && this.themeHabits.styles.pactPressedSurface,
                ]}
            >
                <Avatar
                    title={(name[0] || '?').toUpperCase()}
                    rounded
                    size="small"
                    source={{ uri: getUserImageUri({ details: { id: friend.id, media: friend.media } }, 100) }}
                />
                <View style={this.themeHabits.styles.pactMemberDetails}>
                    <Text style={this.themeHabits.styles.pactMemberName}>{name}</Text>
                </View>
                <MaterialIcon
                    name={isSelected ? 'check-box' : 'check-box-outline-blank'}
                    size={24}
                    color={isSelected ? this.themeHabits.colors.primary3 : this.themeHabits.colors.textGray}
                />
            </Pressable>
        );
    };

    render() {
        const { user } = this.props;
        const { selectedIds, isSubmitting, isLoadingConnections } = this.state;
        const friends = this.getFriends();

        return (
            <>
                <BaseStatusBar therrThemeName={user.settings?.mobileThemeName} />
                {/* No tab bar under this screen, so the Invite button sits at the bottom edge itself and
                    must clear the gesture bar. */}
                <SafeAreaView
                    edges={['bottom']}
                    style={[this.theme.styles.safeAreaView, this.themeHabits.styles.dashboardContainer]}
                >
                    <ScrollView contentContainerStyle={{ paddingBottom: buttonMenuHeight + 96 }}>
                        <Text style={[this.themeHabits.styles.dashboardSubtitle, { paddingHorizontal: 20, marginTop: 12 }]}>
                            {this.translate('pages.pacts.addMembersSubtitle')}
                        </Text>
                        <Text style={[this.themeHabits.styles.streakMilestoneText, { paddingHorizontal: 20, marginTop: 8 }]}>
                            {this.translate('pages.pacts.wizard.multiSelectCounter', { count: selectedIds.length })}
                        </Text>

                        {friends.length > 0 && friends.map((f, i) => this.renderFriendRow(f, i))}
                        {friends.length === 0 && isLoadingConnections && (
                            <View style={{ padding: 24, alignItems: 'center' }}>
                                <ActivityIndicator testID="add-pact-members-loading" />
                            </View>
                        )}
                        {friends.length === 0 && !isLoadingConnections && (
                            <View style={[this.themeHabits.styles.emptyStateContainer, { paddingTop: 24 }]}>
                                <HabitGlyph name="handshake" size={32} color={this.themeHabits.colors.brand} />
                                <Text style={this.themeHabits.styles.emptyStateTitle}>
                                    {this.translate('pages.pacts.addMembersEmpty')}
                                </Text>
                            </View>
                        )}
                    </ScrollView>

                    <View style={{ paddingHorizontal: 16, paddingBottom: 16 }}>
                        {isSubmitting
                            ? <ActivityIndicator size="large" color={this.theme.colors.primary3} />
                            : (
                                <Button
                                    buttonStyle={this.themeButtons.styles.btnLargeWithText}
                                    titleStyle={this.themeButtons.styles.btnLargeTitle}
                                    title={this.translate('pages.pacts.addMembersCta', { count: selectedIds.length })}
                                    onPress={this.handleSubmit}
                                    disabled={!selectedIds.length || isSubmitting}
                                />
                            )}
                    </View>
                </SafeAreaView>
            </>
        );
    }
}

export default connect(mapStateToProps, mapDispatchToProps)(AddPactMembers);
