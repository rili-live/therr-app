import React from 'react';
import { Dimensions, FlatList, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import 'react-native-gesture-handler';
import { connect } from 'react-redux';
import { bindActionCreators } from 'redux';
import { ForumActions, MessageActions, UserConnectionsActions } from 'therr-react/redux/actions';
import { IUserState, IUserConnectionsState } from 'therr-react/types';
import { TabBar, TabView } from 'react-native-tab-view';
import { buildStyles } from '../../styles';
import { buildStyles as buildButtonsStyles } from '../../styles/buttons';
import { buildStyles as buildConfirmModalStyles } from '../../styles/modal/confirmModal';
import { buildStyles as buildMenuStyles } from '../../styles/navigation/buttonMenu';
import { buildStyles as buildFormsStyles } from '../../styles/forms';
import { buildStyles as buildCategoryStyles } from '../../styles/user-content/groups/categories';
import spacingStyles from '../../styles/layouts/spacing';
import translator from '../../utilities/translator';
import { getConnectRequestErrorToast } from '../../utilities/connectRequestErrors';
import { showToast } from '../../utilities/toasts';
import BaseStatusBar from '../../components/BaseStatusBar';
import MainButtonMenu from '../../components/ButtonMenu/MainButtonMenu';
import ConnectionItem from './components/ConnectionItem';
import CreateConnectionButton from '../../components/CreateConnectionButton';
import { RefreshControl } from 'react-native-gesture-handler';
import LazyPlaceholder from '../../components/LazyPlaceholder';
import TabViewLoadingOverlay from '../../components/TabViewLoadingOverlay';
import ConfirmModal from '../../components/Modals/ConfirmModal';
import ListEmpty from '../../components/ListEmpty';
import UsersActions from '../../redux/actions/UsersActions';
import UserSearchItem from './components/UserSearchItem';
import { PEOPLE_CAROUSEL_TABS } from '../../constants';
import { hoursDaysOrYearsSince } from '../../utilities/formatDate';
import PeopleYouMayKnow from './components/PeopleYouMayKnow';
import ReferralStats from '../../components/UserContent/ReferralStats';

const { width: viewportWidth } = Dimensions.get('window');
export const DEFAULT_PAGE_SIZE = 50;

/**
 * Virtualization window for the three Connect lists.
 *
 * These lists were briefly on FlashList. Its recycler lays cells out from a single
 * `estimatedItemSize` and repositions them once the real heights come back, and these rows
 * are not a single height — the avatar floors a row at 67px, but a two-line DM preview or a
 * "Connect" pill pushes it taller. The mismatch showed as blank bands between items that
 * only filled in on re-layout. There is no per-row size hint in FlashList v1 to fix that,
 * so these are plain FlatLists again; the lists page at 50 items, where FlatList is fine.
 *
 * `removeClippedSubviews` is deliberately not set (see AreaCarousel for why it is a blank-cell
 * hazard on Android), and `windowSize` is kept wide enough that a fast flick cannot outrun
 * the render batch.
 */
const LIST_INITIAL_NUM_TO_RENDER = 8;
const LIST_MAX_TO_RENDER_PER_BATCH = 5;
const LIST_WINDOW_SIZE = 11;

const tabMap = {
    0: PEOPLE_CAROUSEL_TABS.PEOPLE,
    1: PEOPLE_CAROUSEL_TABS.MESSAGES,
    2: PEOPLE_CAROUSEL_TABS.CONNECTIONS,
};

const getActiveTabIndex = (mapOfTabs: { [key: number]: string }, activeTab?: string) => {
    if (activeTab === mapOfTabs[0]) {
        return 0;
    }
    if (activeTab === mapOfTabs[1]) {
        return 1;
    }
    if (activeTab === mapOfTabs[2]) {
        return 2;
    }

    return 0;
};

interface IContactsDispatchProps {
    createUserConnection: Function;
    createUserGroup: Function;
    logout: Function;
    getUserGroups: Function;
    searchCategories: Function;
    searchForums: Function;
    searchMyDMs: Function;
    searchUserConnections: Function;
    searchUsers: Function;
    searchUpdateUser: Function;
}

interface IStoreProps extends IContactsDispatchProps {
    myDMs: any[];
    user: IUserState;
    userConnections: IUserConnectionsState;
}

// Regular component props
export interface IContactsProps extends IStoreProps {
    navigation: any;
    route: any;
}

interface IContactsState {
    isNameConfirmModalVisible: boolean;
    isRefreshingConnections: boolean;
    isRefreshingDMsSearch: boolean;
    isRefreshingUserSearch: boolean;
    isTabViewLaidOut: boolean;
    activeTabIndex: number;
    searchFilters: any;
    tabRoutes: { key: string; title: string }[];
}

const mapStateToProps = (state) => ({
    myDMs: state.messages?.myDMs,
    user: state.user,
    userConnections: state.userConnections,
});

const mapDispatchToProps = (dispatch: any) =>
    bindActionCreators(
        {
            createUserConnection: UserConnectionsActions.create,
            createUserGroup: UsersActions.createUserGroup,
            searchCategories: ForumActions.searchCategories,
            getUserGroups: UsersActions.getUserGroups,
            searchForums: ForumActions.searchForums,
            searchMyDMs: MessageActions.searchMyDMs,
            searchUserConnections: UserConnectionsActions.search,
            searchUsers: UsersActions.search,
            searchUpdateUser: UsersActions.searchUpdateUser,
        },
        dispatch
    );

class Contacts extends React.Component<IContactsProps, IContactsState> {
    private translate: Function;
    private theme = buildStyles();
    private themeButtons = buildButtonsStyles();
    private themeConfirmModal = buildConfirmModalStyles();
    private themeMenu = buildMenuStyles();
    private themeForms = buildFormsStyles();
    private themeCategory = buildCategoryStyles();
    private unsubscribeFocusListener;
    private peopleListRef: FlatList<any> | null = null;
    private connectionsListRef: FlatList<any> | null = null;
    private messagesListRef: FlatList<any> | null = null;

    constructor(props) {
        super(props);

        this.translate = (key: string, params: any) =>
            translator(props.user.settings?.locale || 'en-us', key, params);

        const { route } = props;
        const activeTabIndex = getActiveTabIndex(tabMap, route?.params?.activeTab);

        this.state = {
            activeTabIndex,
            isNameConfirmModalVisible: false,
            isRefreshingConnections: false,
            isRefreshingDMsSearch: false,
            isRefreshingUserSearch: false,
            isTabViewLaidOut: false,
            tabRoutes: [
                { key: PEOPLE_CAROUSEL_TABS.PEOPLE, title: this.translate('menus.headerTabs.people') },
                { key: PEOPLE_CAROUSEL_TABS.MESSAGES, title: this.translate('menus.headerTabs.messages') },
                { key: PEOPLE_CAROUSEL_TABS.CONNECTIONS, title: this.translate('menus.headerTabs.connections') },
                // { key: PEOPLE_CAROUSEL_TABS.INVITES, title: this.translate('menus.headerTabs.invite') },
            ],
            searchFilters: {
                itemsPerPage: DEFAULT_PAGE_SIZE,
                pageNumber: 1,
                order: 'desc',
            },
        };

        this.theme = buildStyles(props.user.settings?.mobileThemeName);
        this.themeButtons = buildButtonsStyles(props.user.settings?.mobileThemeName);
        this.themeConfirmModal = buildConfirmModalStyles(props.user.settings?.mobileThemeName);
        this.themeMenu = buildMenuStyles(props.user.settings?.mobileThemeName);
        this.themeForms = buildFormsStyles(props.user.settings?.mobileThemeName);
        this.themeCategory = buildCategoryStyles(props.user.settings?.mobileThemeName);
    }

    componentDidMount() {
        const {
            myDMs, navigation, user, userConnections,
        } = this.props;

        navigation.setOptions({
            title: this.translate('pages.contacts.headerTitle'),
        });

        if ((userConnections.connections.length || 0) < DEFAULT_PAGE_SIZE) {
            this.handleRefreshUserConnections();
        }

        // TODO: Connect redux UI prefetch
        if (!myDMs?.length) {
            this.handleRefreshDMsSearch(1);
        }

        // TODO: Connect redux UI prefetch
        if ((Object.keys(user.users || {})?.length || 0) < DEFAULT_PAGE_SIZE) {
            this.handleRefreshUsersSearch();
        }

        // if (forums && (!forums.searchResults || !forums.searchResults.length)) {
        //     this.handleRefreshForumsSearch();
        // }

        this.unsubscribeFocusListener = navigation.addListener('focus', () => {
            const { route } = this.props;
            const activeTabIndex = getActiveTabIndex(tabMap, route?.params?.activeTab);

            this.setState({
                activeTabIndex,
            });
        });
    }

    componentWillUnmount() {
        if (this.unsubscribeFocusListener) {
            this.unsubscribeFocusListener();
        }
    }

    getReferralCount = () => {
        const { user } = this.props;
        const communityLeaderAchievements = Object.values(user.achievements || {})
            .filter((a: any) => a.achievementClass === 'communityLeader');
        const totalProgress = communityLeaderAchievements
            .reduce((sum: number, a: any) => sum + (a.progressCount || 0), 0);

        return totalProgress;
    };

    getConnectionOrUserDetails = (userOrConnection) => {
        const { user } = this.props;

        // Active connection format
        if (!userOrConnection.users) {
            return userOrConnection;
        }

        // User <-> User connection format
        return (
            userOrConnection.users.find(
                (u) => user.details && u.id !== user.details.id
            ) || {}
        );
    };

    getConnectionSubtitle = (connectionDetails) => {
        if (!connectionDetails?.firstName && !connectionDetails?.lastName) {
            return this.translate('pages.userProfile.anonymous');
        }
        return `${connectionDetails.firstName || ''} ${
            connectionDetails.lastName || ''
        }`;
    };

    getDMSummarySubtitle = (messageSummary) => {
        return `${messageSummary.message?.substring(0, 100)}... ${hoursDaysOrYearsSince(new Date(messageSummary.createdAt), this.translate as any)}`;
    };

    goToViewUser = (userId) => {
        const { navigation } = this.props;

        navigation.navigate('ViewUser', {
            userInView: {
                id: userId,
            },
        });
    };

    onConnectionPress = (connectionDetails) => {
        const { navigation } = this.props;

        navigation.navigate('DirectMessage', {
            connectionDetails,
        });
    };

    handleTabContainerLayout = (e) => {
        if (this.state.isTabViewLaidOut) {
            return;
        }
        const { width, height } = e.nativeEvent.layout;
        if (width > 0 && height > 0) {
            this.setState({ isTabViewLaidOut: true });
        }
    };

    onTabSelect = (index: number) => {
        const { navigation } = this.props;
        this.setState({
            activeTabIndex: index,
        });

        navigation.setParams({
            activeTab: tabMap[index],
        });
    };

    trySearchMoreUsers = () => {

    };

    handleRefreshDMsSearch = (pageNumber = 1) => {
        const { searchMyDMs, user } = this.props;

        this.setState({
            isRefreshingDMsSearch: true,
        });

        searchMyDMs(
            {
                itemsPerPage: DEFAULT_PAGE_SIZE,
                pageNumber,
            },
            user.details,
        ).catch((err) => {
            console.log(err);
        })
            .finally(() => {
                this.setState({
                    isRefreshingDMsSearch: false,
                });
            });
    };

    handleRefreshUsersSearch = () => {
        this.setState({
            isRefreshingUserSearch: true,
        });

        this.props
            .searchUsers(
                {
                    query: '',
                    limit: DEFAULT_PAGE_SIZE,
                    offset: 0,
                    withMedia: true,
                },
            )
            .catch(() => {})
            .finally(() => {
                this.setState({
                    isRefreshingUserSearch: false,
                });
            });
    };

    handleRefreshUserConnections = () => {
        const { user } = this.props;

        this.setState({
            isRefreshingConnections: true,
        });

        this.props
            .searchUserConnections(
                {
                    filterBy: 'acceptingUserId',
                    query: user.details && user.details.id,
                    itemsPerPage: DEFAULT_PAGE_SIZE,
                    pageNumber: 1,
                    orderBy: 'interactionCount',
                    order: 'desc',
                    shouldCheckReverse: true,
                    withMedia: true,
                },
                user.details && user.details.id
            )
            .catch(() => {})
            .finally(() => {
                this.setState({
                    isRefreshingConnections: false,
                });
            });
    };

    handleNameConfirm = () => {
        const { navigation } = this.props;

        this.toggleNameConfirmModal();
        navigation.navigate('Settings');
    };

    onSendConnectRequest = (acceptingUser: any) => {
        const { createUserConnection, user, searchUpdateUser } = this.props;
        // Rejects when refused, so the row can offer its button again
        return createUserConnection({
            requestingUserId: user.details.id,
            requestingUserFirstName: user.details.firstName,
            requestingUserLastName: user.details.lastName,
            requestingUserEmail: user.details.email,
            acceptingUserId: acceptingUser?.id,
            acceptingUserPhoneNumber: acceptingUser?.phoneNumber,
            acceptingUserEmail: acceptingUser?.email,
        }, {
            userName: user?.details?.userName,
        }).then(() => {
            searchUpdateUser(acceptingUser.id, {
                isConnected: true,
            });
        }).catch((error) => {
            showToast.error(getConnectRequestErrorToast(error, this.translate));
            throw error;
        });
    };

    toggleNameConfirmModal = () => {
        this.setState({
            isNameConfirmModalVisible: !this.state.isNameConfirmModalVisible,
        });
    };

    onCreatePress = () => {
        // const { activeTabIndex } = this.state;
        const { navigation } = this.props;

        navigation.navigate('Invite');
    };

    /**
     * Scrolls the tab the user is actually looking at back to the top.
     *
     * Only ever called from an explicit gesture — the menu's action button. It used to be
     * wired to every list's `onContentSizeChange` as well, which meant any growth in content
     * height yanked the list back to offset 0 — including the growth from paginating in the
     * next page of users. That was the "snaps back to the top unprovoked" report. Do not
     * re-attach it to `onContentSizeChange`.
     *
     * Scoped to the active tab because the previous version scrolled all three lists at once,
     * silently resetting the two tabs the user could not see.
     */
    scrollTop = () => {
        const { activeTabIndex } = this.state;

        const listRef = {
            [PEOPLE_CAROUSEL_TABS.PEOPLE]: this.peopleListRef,
            [PEOPLE_CAROUSEL_TABS.MESSAGES]: this.messagesListRef,
            [PEOPLE_CAROUSEL_TABS.CONNECTIONS]: this.connectionsListRef,
        }[tabMap[activeTabIndex]];

        listRef?.scrollToOffset({ animated: true, offset: 0 });
    };

    sortConnections = () => {
        const { userConnections } = this.props;
        const activeConnections = [...(userConnections?.activeConnections || [])].map(a => ({ ...a, isActive: true }));
        const inactiveConnections = userConnections?.connections
            ?.filter(c => !activeConnections.find(a => a.id === c.requestingUserId || a.id === c.acceptingUserId)) || [];

        return activeConnections.concat(inactiveConnections);
    };

    sortMessages = (): any[] => {
        const { myDMs, user } = this.props;
        const blockedUsers = user?.details?.blockedUsers || [];
        // TODO: Determine if user is active an list unread message count
        if (blockedUsers.length && myDMs?.length) {
            return myDMs.filter((dm) => !blockedUsers.includes(dm.userDetails?.id));
        }
        return myDMs;
    };

    sortUsers = (): {
        users: any[];
        mightKnowUsers: any[];
    } => {
        const { user } = this.props;
        const users = Object.values(user?.users || {});
        const mightKnowUsers = Object.values(user?.usersMightKnow || {})
            .filter((u: any) => !user?.users?.[u.id])?.slice(0, 10);

        return {
            users,
            mightKnowUsers,
        };
    };

    handleChatTilePress = (chat) => {
        const { navigation } = this.props;

        navigation.navigate('ViewGroup', {
            ...chat,
        });
    };

    renderTabBar = props => {
        return (
            <TabBar
                {...props}
                indicatorStyle={this.themeMenu.styles.tabFocusedIndicator}
                style={this.themeMenu.styles.tabBar}
                renderLabel={this.renderTabLabel}
            />
        );
    };

    renderTabLabel = ({ route, focused }) => {
        return (
            <Text style={focused ? this.themeMenu.styles.tabTextFocused : this.themeMenu.styles.tabText}>
                {route.title}
            </Text>
        );
    };

    renderSceneMap = ({ route }) => {
        const { isRefreshingConnections, isRefreshingUserSearch, isRefreshingDMsSearch } = this.state;

        switch (route.key) {
            case PEOPLE_CAROUSEL_TABS.PEOPLE:
                const {
                    users: people,
                    mightKnowUsers,
                } = this.sortUsers();

                return (
                    <FlatList
                        ref={(component) => { this.peopleListRef = component; }}
                        data={people}
                        keyExtractor={(item) => String(item.id)}
                        renderItem={({ item: user }) => (
                            <UserSearchItem
                                key={user.id}
                                userDetails={this.getConnectionOrUserDetails(user)}
                                getUserSubtitle={this.getConnectionSubtitle}
                                goToViewUser={this.goToViewUser}
                                onSendConnectRequest={this.onSendConnectRequest}
                                theme={this.theme}
                                themeButtons={this.themeButtons}
                                translate={this.translate}
                                user={user}
                            />
                        )}
                        ListHeaderComponent={
                            <>
                                <ReferralStats
                                    locale={this.props.user.settings?.locale || 'en-us'}
                                    referralCount={this.getReferralCount()}
                                    userName={this.props.user.details?.userName || ''}
                                    translate={this.translate}
                                    theme={this.theme}
                                    themeForms={this.themeForms}
                                />
                                <PeopleYouMayKnow
                                    mightKnowUsers={mightKnowUsers}
                                    getConnectionOrUserDetails={this.getConnectionOrUserDetails}
                                    getConnectionSubtitle={this.getConnectionSubtitle}
                                    goToViewUser={this.goToViewUser}
                                    onSendConnectRequest={this.onSendConnectRequest}
                                    theme={this.theme}
                                    themeButtons={this.themeButtons}
                                    translate={this.translate}
                                    user={this.props.user}
                                />
                            </>
                        }
                        ListEmptyComponent={<ListEmpty theme={this.theme} text={this.translate(
                            'components.contactsSearch.noUsersFound'
                        )} />}
                        refreshControl={<RefreshControl
                            refreshing={isRefreshingUserSearch}
                            onRefresh={this.handleRefreshUsersSearch}
                        />}
                        onEndReached={this.trySearchMoreUsers}
                        onEndReachedThreshold={0.5}
                        ListFooterComponent={<View />}
                        ListFooterComponentStyle={{ marginBottom: 80 }}
                        initialNumToRender={LIST_INITIAL_NUM_TO_RENDER}
                        maxToRenderPerBatch={LIST_MAX_TO_RENDER_PER_BATCH}
                        windowSize={LIST_WINDOW_SIZE}
                    />
                );
            case PEOPLE_CAROUSEL_TABS.MESSAGES:
                const messagedConnections = this.sortMessages();

                return (
                    <FlatList
                        ref={(component) => { this.messagesListRef = component; }}
                        data={messagedConnections}
                        keyExtractor={(item) => String(item.id)}
                        renderItem={({ item: messageSummary }) => (
                            <ConnectionItem
                                key={messageSummary.id}
                                connectionDetails={messageSummary.userDetails}
                                getConnectionSubtitle={() => this.getDMSummarySubtitle(messageSummary)}
                                goToViewUser={() => this.onConnectionPress(messageSummary.userDetails)}
                                isActive={messageSummary.isActive}
                                onConnectionPress={this.onConnectionPress}
                                theme={this.theme}
                                translate={this.translate}
                            />
                        )}
                        ListEmptyComponent={
                            <View style={spacingStyles.marginHorizLg}>
                                <ListEmpty iconName="chat" theme={this.theme} text={this.translate(
                                    'components.myDMsSearch.noDMsFound'
                                )} />
                            </View>
                        }
                        refreshControl={<RefreshControl
                            refreshing={isRefreshingDMsSearch}
                            onRefresh={this.handleRefreshDMsSearch}
                        />}
                        initialNumToRender={LIST_INITIAL_NUM_TO_RENDER}
                        maxToRenderPerBatch={LIST_MAX_TO_RENDER_PER_BATCH}
                        windowSize={LIST_WINDOW_SIZE}
                    />
                );
            case PEOPLE_CAROUSEL_TABS.CONNECTIONS:
                const connections = this.sortConnections();

                return (
                    <FlatList
                        ref={(component) => { this.connectionsListRef = component; }}
                        data={connections}
                        keyExtractor={(item) => String(item.id)}
                        renderItem={({ item: connection }) => (
                            <ConnectionItem
                                key={connection.id}
                                connectionDetails={this.getConnectionOrUserDetails(connection)}
                                getConnectionSubtitle={this.getConnectionSubtitle}
                                goToViewUser={this.goToViewUser}
                                isActive={connection.isActive}
                                onConnectionPress={(userDetails) => this.goToViewUser(userDetails.id)}
                                theme={this.theme}
                                translate={this.translate}
                            />
                        )}
                        // Friendships are person-to-person, not app-to-app — Habits users routinely
                        // see Therr-acquired connections here and vice versa. The hint sets that
                        // expectation up-front rather than letting users assume the list is broken.
                        ListHeaderComponent={
                            <View style={[spacingStyles.marginHorizLg, spacingStyles.marginVertSm]}>
                                <Text style={{
                                    color: this.theme.colors.textGray,
                                    fontSize: 13,
                                    textAlign: 'center',
                                }}>
                                    {this.translate('pages.contacts.labels.crossBrandFriendsHint')}
                                </Text>
                            </View>
                        }
                        ListEmptyComponent={
                            <View style={spacingStyles.marginHorizLg}>
                                <ListEmpty iconName="key-user" theme={this.theme} text={this.translate(
                                    'components.contactsSearch.noContactsFound'
                                )} />
                            </View>
                        }
                        refreshControl={<RefreshControl
                            refreshing={isRefreshingConnections}
                            onRefresh={this.handleRefreshUserConnections}
                        />}
                        initialNumToRender={LIST_INITIAL_NUM_TO_RENDER}
                        maxToRenderPerBatch={LIST_MAX_TO_RENDER_PER_BATCH}
                        windowSize={LIST_WINDOW_SIZE}
                    />
                );
        }
    };

    render() {
        const { activeTabIndex, isNameConfirmModalVisible, isTabViewLaidOut, tabRoutes } = this.state;
        const { navigation, user } = this.props;
        const createButtonTitle = tabMap[activeTabIndex] === PEOPLE_CAROUSEL_TABS.MESSAGES
            ? this.translate('menus.connections.buttons.invite')
            : this.translate('menus.connections.buttons.invite');

        return (
            <>
                <BaseStatusBar therrThemeName={this.props.user.settings?.mobileThemeName}/>
                <SafeAreaView edges={[]} style={this.theme.styles.safeAreaView} onLayout={this.handleTabContainerLayout}>
                    <TabView
                        lazy
                        lazyPreloadDistance={1}
                        navigationState={{
                            index: activeTabIndex,
                            routes: tabRoutes,
                        }}
                        renderTabBar={this.renderTabBar}
                        renderScene={this.renderSceneMap}
                        renderLazyPlaceholder={() => (
                            <View style={this.theme.styles.sectionContainer}>
                                <LazyPlaceholder />
                                <LazyPlaceholder />
                                <LazyPlaceholder />
                                <LazyPlaceholder />
                                <LazyPlaceholder />
                                <LazyPlaceholder />
                                <LazyPlaceholder />
                                <LazyPlaceholder />
                            </View>
                        )}
                        onIndexChange={this.onTabSelect}
                        initialLayout={{ width: viewportWidth }}
                        // style={styles.container}
                    />
                    {!isTabViewLaidOut && <TabViewLoadingOverlay color={this.theme.colors.textWhite} />}
                </SafeAreaView>
                <ConfirmModal
                    isVisible={isNameConfirmModalVisible}
                    onCancel={this.toggleNameConfirmModal}
                    onConfirm={this.handleNameConfirm}
                    text={this.translate('forms.createConnection.modal.nameConfirm')}
                    textCancel={this.translate('forms.createConnection.modal.noThanks')}
                    translate={this.translate}
                    theme={this.theme}
                    themeModal={this.themeConfirmModal}
                    themeButtons={this.themeButtons}
                />
                <CreateConnectionButton
                    onPress={this.onCreatePress}
                    themeButtons={this.themeButtons}
                    title={createButtonTitle}
                />
                <MainButtonMenu
                    activeRoute="Connect"
                    navigation={navigation}
                    onActionButtonPress={this.scrollTop}
                    translate={this.translate}
                    user={user}
                    themeMenu={this.themeMenu}
                />
            </>
        );
    }
}

export default connect(mapStateToProps, mapDispatchToProps)(Contacts);
