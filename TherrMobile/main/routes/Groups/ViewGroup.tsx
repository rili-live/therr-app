import React from 'react';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
    Dimensions,
    FlatList,
    Pressable,
    StyleSheet,
    Text,
    View} from 'react-native';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { Avatar } from '../../components/BaseAvatar';
import { Button } from '../../components/BaseButton';
import MaterialIcon from 'react-native-vector-icons/MaterialIcons';
import { TabBar, TabView } from 'react-native-tab-view';
import 'react-native-gesture-handler';
import { connect } from 'react-redux';
import { bindActionCreators } from 'redux';
import { Dialog, Portal, Button as PaperButton, Text as PaperText } from 'react-native-paper';
import { ContentActions, ForumActions, MessageActions, SocketActions, UserConnectionsActions } from 'therr-react/redux/actions';
import { IContentState, IForumsState, IMessageState, IUserState, IUserConnectionsState } from 'therr-react/types';
import { ForumsService, UsersService } from 'therr-react/services';
import subscribeToRoomRejoin from 'therr-react/utilities/subscribeToRoomRejoin';
import withoutBlockedUsers from 'therr-react/utilities/withoutBlockedUsers';
import { Content, GroupMemberRoles, GroupRequestStatuses } from 'therr-js-utilities/constants';
import translator from '../../utilities/translator';
import { getConnectRequestErrorToast } from '../../utilities/connectRequestErrors';
import { showToast } from '../../utilities/toasts';
import spacingStyles from '../../styles/layouts/spacing';
import { buildStyles } from '../../styles';
import { buildStyles as buildAccentStyles } from '../../styles/layouts/accent';
import { buildStyles as buildAreaStyles } from '../../styles/user-content/areas/viewing';
import { buildStyles as buildButtonsStyles } from '../../styles/buttons';
import { buildStyles as buildChatStyles } from '../../styles/user-content/groups/view-group';
import { buildStyles as buildMenuStyles } from '../../styles/navigation/buttonMenu';
import { buildStyles as buildMessageStyles } from '../../styles/user-content/messages';
import { buildStyles as buildFormStyles } from '../../styles/forms';
import HashtagsContainer from '../../components/UserContent/HashtagsContainer';
import BaseStatusBar from '../../components/BaseStatusBar';
import { getUserContentUri, getUserImageUri } from '../../utilities/content';
import { GROUPS_CAROUSEL_TABS, GROUP_CAROUSEL_TABS } from '../../constants';
import RoundInput from '../../components/Input/Round';
import MentionComposer from '../../components/Input/MentionComposer';
import TherrIcon from '../../components/TherrIcon';
import ForumMessage from './ForumMessage';
import ListEmpty from '../../components/ListEmpty';
import LazyPlaceholder from '../../components/LazyPlaceholder';
import TabViewLoadingOverlay from '../../components/TabViewLoadingOverlay';
import UserSearchItem from '../Connect/components/UserSearchItem';
import UsersActions from '../../redux/actions/UsersActions';
import { socketIO } from '../../socket-io-middleware';
import AreaDisplay from '../../components/UserContent/AreaDisplay';
import { navToViewContent } from '../../utilities/postViewHelpers';
import { getApiErrorMessage } from '../../utilities/apiErrorMessage';
import remountOnParamChange from '../../utilities/remountOnParamChange';
import reportMessage from '../../utilities/reportMessage';
import { getDisplayTitle } from './groupUtils';

const { width: viewportWidth } = Dimensions.get('window');

const ITEMS_PER_PAGE = 50;
// The tab container used to carry 20dp of horizontal padding, which inset the tab bar from the
// screen edges (unlike the Groups list). The padding now lives on each scene's content instead,
// so the tab bar spans the full width while list content keeps its old margins.
const SCENE_HORIZONTAL_PADDING = 20;
const localStyles = StyleSheet.create({
    tabContainer: {
        paddingHorizontal: 0,
    },
    sceneContent: {
        paddingHorizontal: SCENE_HORIZONTAL_PADDING,
    },
    buttonIcon: {
        marginRight: 6,
    },
    createEventHeader: {
        paddingTop: 20,
        paddingBottom: 10,
    },
});
const tabMap = {
    0: GROUP_CAROUSEL_TABS.CHAT,
    1: GROUP_CAROUSEL_TABS.EVENTS,
    2: GROUP_CAROUSEL_TABS.MEMBERS,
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

interface IViewGroupDispatchProps {
    createOrUpdateEventReaction: Function;
    createUserConnection: Function;
    joinForum: Function;
    logout: Function;
    markForumRead: Function;
    searchForumMessages: Function;
    sendForumMessage: Function;
    searchUserConnections: Function;
    searchUpdateUser: Function;
}

interface IStoreProps extends IViewGroupDispatchProps {
    content: IContentState;
    messages: IMessageState;
    forums: IForumsState;
    user: IUserState;
    userConnections: IUserConnectionsState;
}

// Regular component props
export interface IViewGroupProps extends IStoreProps {
    navigation: any;
    route: any;
}

interface IViewGroupState {
    activeTabIndex: number;
    chatRefusal: string;
    groupEvents: any[];
    groupMembers: any[];
    isSending: boolean;
    isTabViewLaidOut: boolean;
    isWelcomeDialogVisible: boolean;
    msgInputVal: string;
    isLoading: boolean;
    pageNumber: number;
    tabRoutes: { key: string; title: string }[];
    title: string;
}

const mapStateToProps = (state) => ({
    messages: state.messages,
    forums: state.forums,
    user: state.user,
    userConnections: state.userConnections,
});

const mapDispatchToProps = (dispatch: any) =>
    bindActionCreators(
        {
            createOrUpdateEventReaction: ContentActions.createOrUpdateEventReaction,
            createUserConnection: UserConnectionsActions.create,
            joinForum: SocketActions.joinForum,
            markForumRead: ForumActions.markForumRead,
            searchForumMessages: MessageActions.searchForumMessages,
            sendForumMessage: SocketActions.sendForumMessage,
            searchUserConnections: UserConnectionsActions.search,
            searchUpdateUser: UsersActions.searchUpdateUser,
        },
        dispatch
    );

export class ViewGroup extends React.Component<IViewGroupProps, IViewGroupState> {
    private hashtags;
    private chatListRef;
    private eventsListRef;
    private membersListRef;
    private unsubscribeFocusListener;
    private unsubscribeFromRejoin;
    private joinedRoom;
    private isUnmounted = false;
    private translate: Function;
    private theme = buildStyles();
    private themeChat = buildChatStyles();
    private themeButtons = buildButtonsStyles();
    private themeAccentLayout = buildAccentStyles();
    private themeArea = buildAreaStyles();
    private themeMenu = buildMenuStyles();
    private themeMessage = buildMessageStyles();
    private themeForms = buildFormStyles();

    constructor(props) {
        super(props);

        this.translate = (key: string, params: any) =>
            translator(props.user.settings?.locale || 'en-us', key, params);

        const { route } = props;
        const { hashTags, title } = route.params;
        this.hashtags = hashTags ? hashTags.split(',') : [];

        const activeTabIndex = getActiveTabIndex(tabMap, route?.params?.activeTab);

        this.state = {
            activeTabIndex,
            chatRefusal: '',
            title: getDisplayTitle(title),
            groupMembers: [],
            groupEvents: [],
            isSending: false,
            isTabViewLaidOut: false,
            isWelcomeDialogVisible: !!route.params?.isNewlyCreated,
            msgInputVal: '',
            isLoading: false,
            pageNumber: 1,
            tabRoutes: [
                { key: GROUP_CAROUSEL_TABS.CHAT, title: this.translate('menus.headerTabs.chat') },
                { key: GROUP_CAROUSEL_TABS.EVENTS, title: this.translate('menus.headerTabs.groupEvents') },
                { key: GROUP_CAROUSEL_TABS.MEMBERS, title: this.translate('menus.headerTabs.members') },
            ],
        };

        this.theme = buildStyles(props.user.settings?.mobileThemeName);
        this.themeAccentLayout = buildAccentStyles(props.user.settings?.mobileThemeName);
        this.themeArea = buildAreaStyles(props.user.settings?.mobileThemeName);
        this.themeChat = buildChatStyles(props.user.settings?.mobileThemeName);
        this.themeButtons = buildButtonsStyles(props.user.settings?.mobileThemeName);
        this.themeMenu = buildMenuStyles(props.user.settings?.mobileThemeName);
        this.themeMessage = buildMessageStyles(props.user.settings?.mobileThemeName);
        this.themeForms = buildFormStyles(props.user.settings?.mobileThemeName);
    }

    componentDidMount() {
        // A screen frozen in the background (`freezeOnBlur`) unmounts and mounts again as the same instance
        this.isUnmounted = false;

        const {
            joinForum,
            navigation,
            route,
            user,
        } = this.props;
        const { title, id: forumId } = route.params;

        // The header belongs to the route, so after a push about another group it still names the
        // previous one. A push brings no title: show none until the group has loaded.
        navigation.setOptions({ title: getDisplayTitle(title || this.joinedRoom?.roomName) });

        ForumsService.getForum(forumId).then((response) => {
            // The route may show another group by now: its title, params and room are not ours to set
            if (this.isUnmounted) { return; }

            this.setState({
                groupEvents: response.data?.events || [],
            });

            const resolvedTitle = getDisplayTitle(title || response?.data?.title);

            navigation.setOptions({
                title: resolvedTitle,
                subtitle: response?.data?.subtitle,
                description: response?.data?.description,
            });

            // The header's Edit button hands these params to the edit form. A link or a notification
            // brings only the id.
            if (response?.data?.isPublic != null) {
                navigation.setParams({ isPublic: response.data.isPublic });
            }

            this.joinedRoom = {
                roomId: forumId,
                roomName: resolvedTitle,
                userId: user.details.id,
                userName: user.details.userName,
                userImgSrc: getUserImageUri(user, 100),
            };
            joinForum(this.joinedRoom);
        }).catch((err) => {
            console.log(err);
            if (this.isUnmounted) { return; }
            this.props.navigation.navigate('Groups', {
                activeTab: GROUPS_CAROUSEL_TABS.GROUPS,
            });
        });

        this.unsubscribeFromRejoin = subscribeToRoomRejoin(socketIO, {
            getRoom: () => this.joinedRoom,
            joinForum,
            onRejoined: this.reloadNewestMessages,
        });

        this.markReadIfMember();

        // TODO: Add logic to update this when user navigates away then returns
        this.searchForumMsgsByPage(1);
        this.searchGroupMembers();
    }

    componentWillUnmount() {
        this.isUnmounted = true;
        if (this.unsubscribeFocusListener) {
            this.unsubscribeFocusListener();
        }
        this.unsubscribeFromRejoin?.();
        // Again on the way out, so messages that arrived while the chat was open are not counted
        // as unread in Your Groups.
        this.markReadIfMember();
    }

    /**
     * Moves the viewer's unread watermark for this group to now. Members only: a passer-by
     * reading a public group has no Your Groups row to clear, and need not leave a read-state row.
     */
    markReadIfMember = () => {
        const { markForumRead, route, user } = this.props;
        const forumId = route?.params?.id;

        if (forumId && user?.myUserGroups?.[forumId]?.status === GroupRequestStatuses.APPROVED) {
            markForumRead(forumId);
        }
    };

    getLoadedMessages = (): any[] => this.props.messages?.forumMsgs?.[this.props.route.params.id] || [];

    getVisibleMessages = (): any[] => withoutBlockedUsers(this.getLoadedMessages(), this.props.user?.details?.blockedUsers);

    /**
     * The list asks for an older page when its content grows. A page written only by people the viewer
     * blocked adds nothing to it, so ask for the next one here, or the chat would seem to end there.
     */
    loadPastBlockedMessages = (pageNumber: number, loadedBefore: number, visibleBefore: number) => {
        const visibleCount = this.getVisibleMessages().length;
        const loadedCount = this.getLoadedMessages().length;
        // Page one replaces the thread. A later page that brought nothing (it failed) must not repeat.
        const isStuck = pageNumber === 1
            ? visibleCount === 0
            : loadedCount > loadedBefore && visibleCount === visibleBefore;

        if (!this.isUnmounted && isStuck && visibleCount < loadedCount) {
            this.tryLoadMore();
        }
    };

    searchForumMsgsByPage = (pageNumber: number) => {
        const { searchForumMessages, user, route } = this.props;
        const { id: forumId } = route.params;
        const loadedBefore = this.getLoadedMessages().length;
        const visibleBefore = this.getVisibleMessages().length;

        this.setState({
            isLoading: true,
        });
        return new Promise((resolve) => searchForumMessages(
            forumId,
            user.details.id,
            {
                itemsPerPage: ITEMS_PER_PAGE,
                pageNumber,
                // order: 'desc',
            }
        ).then(() => {
            this.setState({ chatRefusal: '' });
        }).catch((err) => {
            // A private group shows its messages to members only, and the server says so
            this.setState({ chatRefusal: Number(err?.statusCode) === 403 ? getApiErrorMessage(err) : '' });
        }).finally(() => {
            this.setState({
                isLoading: false,
            }, () => {
                this.loadPastBlockedMessages(pageNumber, loadedBefore, visibleBefore);
                resolve(null);
            });
        }));
    };

    /** Page one replaces the loaded messages, so scrolling back starts again from page two. */
    reloadNewestMessages = () => {
        this.setState({ pageNumber: 1 });
        return this.searchForumMsgsByPage(1);
    };

    searchGroupMembers = () => {
        const { route } = this.props;
        const { id: forumId } = route.params;

        if (UsersService.getGroupMembers) {
            UsersService.getGroupMembers(forumId).then((response) => {
                this.setState({
                    groupMembers: response.data?.userGroups || [],
                });
            }).catch((err) => {
                console.log('failed to fetch group members', err);
            });
        }
    };

    tryLoadMore = () => {
        const { pageNumber } = this.state;
        const msgs = this.getLoadedMessages();

        if (!msgs.length || msgs[msgs.length - 1].isFirstMessage || msgs.length > 200) {
            // Don't load more than 200 historical messages
            return;
        }

        const nextPage = pageNumber + 1;
        this.searchForumMsgsByPage(nextPage);
        this.setState({
            pageNumber: nextPage,
        });
    };

    getMembershipText = (userDetails: any) => {
        if (userDetails?.isMembershipPending) {
            return this.translate('pages.viewGroup.membershipStatuses.pending');
        }
        if (userDetails?.membershipRole === GroupMemberRoles.CREATOR) {
            return this.translate('pages.viewGroup.membershipRoles.creator');
        }
        if (userDetails?.membershipRole === GroupMemberRoles.ADMIN) {
            return this.translate('pages.viewGroup.membershipRoles.admin');
        }
        if (userDetails?.membershipRole === GroupMemberRoles.EVENT_HOST) {
            return this.translate('pages.viewGroup.membershipRoles.eventHost');
        }
        // Typically a blocked user but we don't want to display that info
        if (userDetails?.membershipRole === GroupMemberRoles.READ_ONLY) {
            return this.translate('pages.viewGroup.membershipRoles.default');
        }

        return this.translate('pages.viewGroup.membershipRoles.default');
    };

    handleReportMessage = (message) => reportMessage('group', message.id, this.translate as (key: string) => string);

    goToUser = (userId) => {
        const { navigation } = this.props;
        navigation.navigate('ViewUser', {
            userInView: {
                id: userId,
            },
        });
    };

    scrollTop = () => {
        const { groupMembers } = this.state;
        const mgs = this.getVisibleMessages();
        const events = [];

        if (mgs?.length) {
            this.chatListRef?.scrollToOffset({ animated: true, offset: 0 });
        }
        if (events?.length) {
            this.eventsListRef?.scrollToOffset({ animated: true, offset: 0 });
        }
        if (groupMembers.length) {
            this.membersListRef?.scrollToOffset({ animated: true, offset: 0 });
        }
    };

    handleInputChange = (val) => {
        this.setState({
            msgInputVal: val,
        });
    };

    handleSend = (e) => {
        e.preventDefault();
        const { isSending, msgInputVal } = this.state;

        if (msgInputVal && !isSending) {
            const { sendForumMessage, route, user } = this.props;

            this.setState({ isSending: true });

            sendForumMessage({
                // This screen's group, not the socket's last-joined room, which can lag behind.
                roomId: route.params.id,
                message: msgInputVal,
                userId: user.details.id,
                userName: user.details.userName,
                userImgSrc: getUserImageUri(user, 100),
            });

            this.setState({
                msgInputVal: '',
            });

            // Brief cooldown to prevent double-tap
            setTimeout(() => {
                this.setState({ isSending: false });
            }, 500);
        }

        this.onTabSelect(0);
    };

    getEmptyListMessage = (activeTab) => {
        if (activeTab === GROUP_CAROUSEL_TABS.CHAT) {
            return this.state.chatRefusal || this.translate('pages.viewGroup.noChatsFound');
        }
        if (activeTab === GROUP_CAROUSEL_TABS.MEMBERS) {
            return this.translate('pages.viewGroup.noMembersFound');
        }
        if (activeTab === GROUP_CAROUSEL_TABS.EVENTS) {
            return this.translate('pages.viewGroup.noEventsFound');
        }

        // CAROUSEL_TABS.EVENTS
        return this.translate('pages.areas.noEventsAreasFound');
    };

    // TODO: Include user connection status in search results
    // If connected, show online status, otherwise show connect button
    getMembersList = () => {
        // TODO: Paginate
        const { groupMembers } = this.state;
        const nonDefaultRoles: any[] = [];
        const defaultRoles: any[] = [];

        groupMembers.forEach((member) => {
            const formattedMember = {
                ...member,
                user: {
                    ...member.user,
                    membershipRole: member?.role,
                    isMembershipPending: member?.status === GroupRequestStatuses.PENDING,
                    isConnected: true, // TODO: fetch connections status
                },
            };
            if (formattedMember.role === GroupMemberRoles.ADMIN) {
                nonDefaultRoles.unshift(formattedMember);
            } else if (formattedMember.role !== GroupMemberRoles.MEMBER) {
                nonDefaultRoles.push(formattedMember);
            } else {
                defaultRoles.push(formattedMember);
            }
        });

        return nonDefaultRoles.concat(defaultRoles);
    };

    goToContent = (content) => {
        const { navigation, user } = this.props;

        navToViewContent(content, user, navigation.navigate);
    };

    goToCreateEvent = () => {
        const { navigation, route } = this.props;
        const { id: forumId } = route.params;

        navigation.navigate('EditEvent', {
            area: { groupId: forumId },
            imageDetails: {},
        });
    };

    goToViewMap = (lat, long) => {
        const { navigation } = this.props;

        navigation.replace('Map', {
            latitude: lat,
            longitude: long,
        });
    };

    goToViewUser = (userId) => {
        const { navigation } = this.props;

        navigation.navigate('ViewUser', {
            userInView: {
                id: userId,
            },
        });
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
            // TODO: This may need to be replaced with a new userGroups search
            // since we are rendering a list of user groups
            searchUpdateUser(acceptingUser.id, {
                isConnected: true,
            });
        }).catch((error) => {
            showToast.error(getConnectRequestErrorToast(error, this.translate));
            throw error;
        });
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

    handleTabContainerLayout = (e) => {
        if (this.state.isTabViewLaidOut) {
            return;
        }
        const { width, height } = e.nativeEvent.layout;
        if (width > 0 && height > 0) {
            this.setState({ isTabViewLaidOut: true });
        }
    };

    goBack = () => {
        const { navigation } = this.props;

        if (navigation.canGoBack()) {
            navigation.goBack();
            return;
        }

        // Opened directly (push notification, deep link): there is nothing to go back to.
        navigation.navigate('Groups', {
            activeTab: GROUPS_CAROUSEL_TABS.GROUPS,
        });
    };

    handleWelcomeDialogDismiss = () => {
        this.setState({ isWelcomeDialogVisible: false });
    };

    renderSceneMap = ({ route }) => {
        const { groupEvents } = this.state;
        const { content, createOrUpdateEventReaction, user } = this.props;
        const mgs = this.getVisibleMessages();

        switch (route.key) {
            case GROUP_CAROUSEL_TABS.CHAT:
                return (<FlatList
                    data={mgs}
                    inverted={mgs?.length > 0}
                    stickyHeaderIndices={[]}
                    renderItem={({ item }) => (
                        <ForumMessage
                            item={item}
                            theme={this.theme}
                            themeChat={this.themeChat}
                            themeMessage={this.themeMessage}
                            translate={this.translate}
                            userDetails={user.details}
                            fromUserDetails={{
                                id: item.fromUserId,
                                userName: item.fromUserName,
                                firstName: item.fromUserFirstName,
                                lastName: item.fromUserLastName,
                                media: item.fromUserMedia,
                            }}
                            goToUser={this.goToUser}
                            onReport={this.handleReportMessage}
                        />
                    )}
                    ref={(component) => (this.chatListRef = component)}
                    style={this.theme.styles.stretch}
                    contentContainerStyle={localStyles.sceneContent}
                    ListEmptyComponent={
                        <View style={spacingStyles.marginHorizLg}>
                            <ListEmpty iconName="chat" theme={this.theme} text={this.getEmptyListMessage(GROUP_CAROUSEL_TABS.CHAT)} />
                        </View>
                    }
                    showsVerticalScrollIndicator={false}
                    onEndReached={this.tryLoadMore}
                    onEndReachedThreshold={0.5}
                />);
            case GROUP_CAROUSEL_TABS.EVENTS:
                const noop = () => {};

                return (
                    <FlatList
                        ref={(component) => this.eventsListRef = component}
                        data={groupEvents}
                        keyExtractor={(item) => String(item.id)}
                        renderItem={({ item: event }) =>
                        {
                            const mediaPath = event?.medias?.[0]?.path;
                            const mediaType = event?.medias?.[0]?.type;
                            const eventMedia = mediaPath && mediaType === Content.mediaTypes.USER_IMAGE_PUBLIC
                                ? getUserContentUri(
                                    event?.medias[0],
                                    (viewportWidth - (this.theme.styles.bodyFlex.padding * 2)) * 3 / 4,
                                    (viewportWidth - (this.theme.styles.bodyFlex.padding * 2))
                                )
                                : content?.media?.[mediaPath];
                            const isMe = user.details.id === event.fromUserId;
                            let userDetails: any = {
                                userName: event.fromUserName || (user.details.id === event.fromUserId
                                    ? user.details.userName
                                    : this.translate('alertTitles.nameUnknown')),
                            };
                            if (isMe) {
                                userDetails = {
                                    ...user.details,
                                    ...userDetails,
                                };
                            }
                            return (
                                <Pressable
                                    key={event.id}
                                    style={this.theme.styles.areaContainer}
                                    onPress={() => this.goToContent(event)}
                                >
                                    <AreaDisplay
                                        translate={this.translate}
                                        goToViewMap={this.goToViewMap}
                                        goToViewUser={this.goToViewUser}
                                        toggleAreaOptions={noop}
                                        hashtags={event.hashTags ? event.hashTags.split(',') : []}
                                        area={event}
                                        inspectContent={() => this.goToContent(event)}
                                        // TODO: Get username from response
                                        user={user}
                                        areaUserDetails={userDetails}
                                        updateAreaReaction={createOrUpdateEventReaction}
                                        areaMedia={eventMedia}
                                        areaMediaPadding={this.theme.styles.bodyFlex.padding}
                                        isDarkMode={false}
                                        theme={this.theme}
                                        themeForms={this.themeForms}
                                        themeViewArea={this.themeArea}
                                    />
                                </Pressable>
                            );
                        }}
                        ListHeaderComponent={
                            <View style={[spacingStyles.marginHorizLg, localStyles.createEventHeader]}>
                                <Button
                                    onPress={this.goToCreateEvent}
                                    variant="primary"
                                    size="lg"
                                    shape="pill"
                                    icon={<MaterialIcon name="event" size={18} color={this.theme.colors.onBrand} style={localStyles.buttonIcon} />}
                                    title={this.translate('pages.viewGroup.buttons.createEvent')}
                                />
                            </View>
                        }
                        ListEmptyComponent={<View style={spacingStyles.marginHorizLg}>
                            <ListEmpty iconName="calendar" theme={this.theme} text={this.getEmptyListMessage(GROUP_CAROUSEL_TABS.EVENTS)} />
                        </View>}
                        stickyHeaderIndices={[]}
                        contentContainerStyle={localStyles.sceneContent}
                        // refreshControl={<RefreshControl
                        //     refreshing={isRefreshingUserSearch}
                        //     onRefresh={this.handleRefreshUsersSearch}
                        // />}
                        onContentSizeChange={this.scrollTop}
                        // onEndReached={this.trySearchMoreUsers}
                        // onEndReachedThreshold={0.5}
                        ListFooterComponent={<View />}
                        ListFooterComponentStyle={{ marginBottom: 80 }}
                        showsVerticalScrollIndicator={false}
                    />
                );
            case GROUP_CAROUSEL_TABS.MEMBERS:
                const people: any[] = this.getMembersList();

                return (
                    <FlatList
                        ref={(component) => this.membersListRef = component}
                        data={people}
                        keyExtractor={(item) => String(item.id)}
                        renderItem={({ item: member }) => (
                            <UserSearchItem
                                userDetails={member.user}
                                getUserSubtitle={this.getMembershipText}
                                goToViewUser={this.goToUser}
                                onSendConnectRequest={this.onSendConnectRequest}
                                theme={this.theme}
                                themeButtons={this.themeButtons}
                                translate={this.translate}
                                user={user}
                            />
                        )}
                        ListEmptyComponent={<View style={spacingStyles.marginHorizLg}>
                            <ListEmpty iconName="group" theme={this.theme} text={this.getEmptyListMessage(GROUP_CAROUSEL_TABS.MEMBERS)} />
                        </View>}
                        stickyHeaderIndices={[]}
                        contentContainerStyle={localStyles.sceneContent}
                        // refreshControl={<RefreshControl
                        //     refreshing={isRefreshingUserSearch}
                        //     onRefresh={this.handleRefreshUsersSearch}
                        // />}
                        onContentSizeChange={this.scrollTop}
                        // onEndReached={this.trySearchMoreUsers}
                        // onEndReachedThreshold={0.5}
                        ListFooterComponent={<View />}
                        ListFooterComponentStyle={{ marginBottom: 80 }}
                        showsVerticalScrollIndicator={false}
                    />
                );
        }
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

    render() {
        const { activeTabIndex, isSending, isTabViewLaidOut, isWelcomeDialogVisible, tabRoutes, msgInputVal } = this.state;
        const { route, forums, user } = this.props;
        const { description, subtitle, id: forumId } = route.params;
        // Only approved members can post (#3356); everyone else reads along.
        const canPost = user?.myUserGroups?.[forumId]?.status === GroupRequestStatuses.APPROVED
            || (this.state.groupMembers || []).some((member) => member?.userId === user?.details?.id
                && member?.status === GroupRequestStatuses.APPROVED);
        const group = forums?.searchResults?.find((g) => g.id === forumId)
            || forums?.myForumsSearchResults?.find((g) => g.id === forumId)
            || route.params;
        // The screen title already shows the group name; a headline that only repeats it is noise.
        const normalize = (text?: string) => (text || '').trim().toLowerCase();
        const isHeadlineShown = !!subtitle && normalize(subtitle) !== normalize(getDisplayTitle(group.title || route.params?.title));

        return (
            <>
                <BaseStatusBar therrThemeName={this.props.user.settings?.mobileThemeName}/>
                <SafeAreaView edges={[]} style={this.theme.styles.safeAreaView}>
                    <View
                        style={[
                            this.theme.styles.bodyFlex,
                            this.themeAccentLayout.styles.bodyEdit,
                        ]}
                    >
                        <View style={[
                            this.themeAccentLayout.styles.containerHeader,
                            spacingStyles.flex,
                            spacingStyles.flexRow,
                            (this.hashtags?.length > 0 ? {} : spacingStyles.padBotMd),
                        ]}>
                            <Pressable
                                onPress={this.goBack}
                                style={{ marginRight: 8, justifyContent: 'center' }}
                                hitSlop={12}
                                accessibilityRole="button"
                                accessibilityLabel={this.translate('pages.viewGroup.buttons.back')}
                            >
                                <TherrIcon name="go-back" size={24} color={this.theme.colors.textWhite} />
                            </Pressable>
                            {
                                group.media?.featuredImage &&
                                <View>
                                    <Avatar
                                        title={`${group.title?.substring(0, 1)}`}
                                        rounded
                                        // TODO: Include use media in list groups response
                                        source={{ uri: getUserContentUri(group.media?.featuredImage, 150) }}
                                        size="medium"
                                    />
                                </View>
                            }
                            <View style={spacingStyles.marginLtMd}>
                                {
                                    isHeadlineShown &&
                                    <Text style={[spacingStyles.marginBotSm, { color: this.theme.colors.textWhite, fontWeight: '600' }]}>
                                        {subtitle}
                                    </Text>
                                }
                                <Text style={[spacingStyles.marginBotSm, { color: this.theme.colors.textWhite }]} numberOfLines={7}>
                                    {description}
                                </Text>
                                <HashtagsContainer
                                    hasIcon={false}
                                    hashtags={this.hashtags}
                                    onHashtagPress={() => {}}
                                    visibleCount={7}
                                    styles={this.themeForms.styles}
                                />
                            </View>
                        </View>
                        <View
                            style={[this.themeAccentLayout.styles.container, this.themeChat.styles.container, localStyles.tabContainer]}
                            onLayout={this.handleTabContainerLayout}
                        >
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
                                    <View style={[this.theme.styles.sectionContainer, { marginHorizontal: SCENE_HORIZONTAL_PADDING }]}>
                                        <LazyPlaceholder animation="fade" lines={[80, undefined, undefined, 30]} />
                                        <LazyPlaceholder animation="fade" lines={[80, undefined, undefined, 30]} />
                                        <LazyPlaceholder animation="fade" lines={[80, undefined, undefined, 30]} />
                                        <LazyPlaceholder animation="fade" lines={[80, undefined, undefined, 30]} />
                                        <LazyPlaceholder animation="fade" lines={[80, undefined, undefined, 30]} />
                                        <LazyPlaceholder animation="fade" lines={[80, undefined, undefined, 30]} />
                                        <LazyPlaceholder animation="fade" lines={[80, undefined, undefined, 30]} />
                                        <LazyPlaceholder animation="fade" lines={[80, undefined, undefined, 30]} />
                                    </View>
                                )}
                                onIndexChange={this.onTabSelect}
                                initialLayout={{ width: viewportWidth }}
                                // style={styles.container}
                            />
                            {!isTabViewLaidOut && <TabViewLoadingOverlay color={this.theme.colors.textWhite} />}
                        </View>
                    </View>
                    {/*
                      * `behavior` has to be set on Android too. Without it the component is a
                      * documented no-op, and under edge-to-edge (API 36) the window no longer
                      * resizes for the keyboard either — so the composer stayed put and the
                      * keyboard covered it. `automaticOffset` measures this view's true position
                      * on screen, which is what the hand-tuned iOS `keyboardVerticalOffset={90}`
                      * used to approximate.
                      */}
                    <KeyboardAvoidingView
                        behavior="padding"
                        automaticOffset
                    >
                        <MentionComposer
                            context="group"
                            contextId={forumId}
                            onChangeText={this.handleInputChange}
                            theme={this.theme}
                            translate={this.translate}
                            value={msgInputVal}
                        >
                            {(mentionProps) => (
                                <View style={this.themeChat.styles.footer}>
                                    <RoundInput
                                        {...mentionProps}
                                        placeholder={this.translate(canPost
                                            ? 'pages.directMessage.inputPlaceholder'
                                            : 'pages.viewGroup.membersOnlyPlaceholder')}
                                        disabled={!canPost}
                                        onSubmitEditing={this.handleSend}
                                        containerStyle={this.themeMessage.styles.inputContainer}
                                        inputContainerStyle={[this.themeForms.styles.inputContainerRound, { height: 40 }]}
                                        errorStyle={this.theme.styles.displayNone}
                                        themeForms={this.themeForms}
                                    />
                                    <Button
                                        icon={<TherrIcon name="send" size={26} style={this.themeMessage.styles.icon} />}
                                        buttonStyle={this.themeMessage.styles.sendBtn}
                                        containerStyle={[this.themeMessage.styles.sendBtnContainer, this.themeChat.styles.sendBtnContainer]}
                                        onPress={this.handleSend}
                                        disabled={!canPost || isSending || !msgInputVal}
                                    />
                                </View>
                            )}
                        </MentionComposer>
                    </KeyboardAvoidingView>
                </SafeAreaView>
                {/* <ViewGroupButtonMenu navigation={this.props.navigation} translate={this.translate} user={user} /> */}
                <Portal>
                    <Dialog
                        visible={isWelcomeDialogVisible}
                        onDismiss={this.handleWelcomeDialogDismiss}
                        style={{ borderRadius: 12 }}
                    >
                        <Dialog.Icon icon="chat-outline" />
                        <Dialog.Title style={{ textAlign: 'center' }}>
                            {this.translate('pages.viewGroup.welcomeDialogTitle')}
                        </Dialog.Title>
                        <Dialog.Content>
                            <PaperText style={{ textAlign: 'center' }}>
                                {this.translate('pages.viewGroup.welcomeDialogMessage')}
                            </PaperText>
                        </Dialog.Content>
                        <Dialog.Actions>
                            <PaperButton onPress={this.handleWelcomeDialogDismiss}>
                                {this.translate('pages.viewGroup.welcomeDialogDismiss')}
                            </PaperButton>
                        </Dialog.Actions>
                    </Dialog>
                </Portal>
            </>
        );
    }
}

export default remountOnParamChange(connect(mapStateToProps, mapDispatchToProps)(ViewGroup), 'id');
