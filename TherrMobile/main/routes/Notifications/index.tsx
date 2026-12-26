import React from 'react';
import {
    FlatList, Pressable, RefreshControl, Text, View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import 'react-native-gesture-handler';
import { connect } from 'react-redux';
import { bindActionCreators } from 'redux';
import {
    NotificationActions,
    UserConnectionsActions,
} from 'therr-react/redux/actions';
import {
    IUserState,
    IUserConnectionsState,
    INotificationsState as IStoreNotificationsState,
} from 'therr-react/types';
import { Notifications as NotificationsEmuns, UserConnectionTypes } from 'therr-js-utilities/constants';
import FontAwesome5Icon from 'react-native-vector-icons/FontAwesome5';
import BaseStatusBar from '../../components/BaseStatusBar';
import { buildStyles } from '../../styles';
import { buildStyles as buildMenuStyles } from '../../styles/navigation/buttonMenu';
import { notifications as notificationStyles, buildStyles as buildNotificationStyles } from '../../styles/notifications';
import translator from '../../utilities/translator';
import MainButtonMenu from '../../components/ButtonMenu/MainButtonMenu';
import Notification from './Notification';
import ListEmpty from '../../components/ListEmpty';
import { getConnectAnswerErrorToast } from '../../utilities/connectRequestErrors';
import { showToast } from '../../utilities/toasts';
import permissions from '../../utilities/permissionsOrchestrator';
import { GROUP_CAROUSEL_TABS, GROUPS_CAROUSEL_TABS, PEOPLE_CAROUSEL_TABS } from '../../constants';

interface INotificationsDispatchProps {
    logout: Function;
    markAllRead: Function;
    searchUserConnections: Function;
    searchNotifications: Function;
    updateNotification: Function;
    updateUserConnection: Function;
}

interface IStoreProps extends INotificationsDispatchProps {
    notifications: IStoreNotificationsState;
    user: IUserState;
    userConnections: IUserConnectionsState;
}

// Regular component props
export interface INotificationsProps extends IStoreProps {
    navigation: any;
}

interface INotificationsState {
    /** Requests whose answer is on its way */
    answeringNotificationIds: string[];
    isRefreshing: boolean;
}

/**
 * Virtualization window for the notifications list. Wide enough that a fast flick cannot
 * outrun the render batch — that was the second half of the same blank-band regression.
 */
const LIST_INITIAL_NUM_TO_RENDER = 8;
const LIST_MAX_TO_RENDER_PER_BATCH = 5;
const LIST_WINDOW_SIZE = 11;

const mapStateToProps = (state) => ({
    notifications: state.notifications,
    user: state.user,
});

const mapDispatchToProps = (dispatch: any) => bindActionCreators({
    markAllRead: NotificationActions.markAllRead,
    searchNotifications: NotificationActions.search,
    updateNotification: NotificationActions.update,
    updateUserConnection: UserConnectionsActions.update,
}, dispatch);

class Notifications extends React.Component<
    INotificationsProps,
    INotificationsState
> {
    /** Notifications whose answer is on its way, so a second tap does not send another */
    private pendingConnectionAnswers = new Set<string>();
    private flatListRef: FlatList<any> | null = null;
    private translate: Function;
    private theme = buildStyles();
    private themeMenu = buildMenuStyles();
    private themeNotification = buildNotificationStyles();

    constructor(props) {
        super(props);

        this.state = {
            answeringNotificationIds: [],
            isRefreshing: false,
        };

        this.theme = buildStyles(props.user.settings?.mobileThemeName);
        this.themeMenu = buildMenuStyles(props.user.settings?.mobileThemeName);
        this.themeNotification = buildNotificationStyles(props.user.settings?.mobileThemeName);
        this.translate = (key: string, params: any): string =>
            translator(props.user.settings?.locale || 'en-us', key, params);
    }

    componentDidMount() {
        this.props.navigation.setOptions({
            title: this.translate('pages.notifications.headerTitle'),
        });
        this.handleRefresh();
    }

    handleMarkAllRead = () => {
        const { markAllRead, notifications } = this.props;
        markAllRead(notifications.messages || []);
    };

    handleConnectionRequestAction = (e: any, notification, isAccepted) => {
        const { user, updateUserConnection } = this.props;
        if (this.pendingConnectionAnswers.has(notification.id)) {
            return Promise.resolve();
        }
        this.pendingConnectionAnswers.add(notification.id);
        this.setState({ answeringNotificationIds: [...this.pendingConnectionAnswers] });
        let otherUserId = notification.userConnection.acceptingUserId;

        if (otherUserId === user.details.id) {
            otherUserId = notification.userConnection.requestingUserId;
        }

        const updatedUserConnection = {
            ...notification.userConnection,
            acceptingUserId: user.details.id,
            requestStatus: isAccepted ? UserConnectionTypes.COMPLETE : UserConnectionTypes.DENIED,
        };

        // Shown as answered only once the server has accepted it. Until then the buttons stay.
        return updateUserConnection({
            connection: {
                otherUserId,
                requestStatus: isAccepted ? UserConnectionTypes.COMPLETE : UserConnectionTypes.DENIED,
            },
            user: user.details,
        }).then(() => {
            this.onNotificationPress(e, notification, updatedUserConnection, false);

            // Engagement-anchored soft-ask: a freshly accepted connection is a
            // strong signal the user wants to stay informed about that person's
            // activity. No-op if already asked, granted, or blocked.
            if (isAccepted) {
                permissions.requestIfAppropriate('notifications', {
                    trigger: 'firstConnectionAccepted',
                });
            }
        }).catch((error) => {
            showToast.error(getConnectAnswerErrorToast(error, this.translate));
        }).finally(() => {
            this.pendingConnectionAnswers.delete(notification.id);
            this.setState({ answeringNotificationIds: [...this.pendingConnectionAnswers] });
        });
    };

    onNotificationPress = (event, notification, userConnection?: any, shouldNavigate = true) => {
        const { updateNotification, user } = this.props;

        const message = {
            notification: {
                ...notification,
                isUnread: shouldNavigate
                    ? false
                    : !notification.isUnread, // Toggle when clicking icon on the right
            },
            userName: user.details.userName,
        };

        if (userConnection) {
            message.notification.userConnection = userConnection;
        }
        updateNotification(message);

        if (shouldNavigate) {
            this.navigateToNotificationContext(notification);
        }
    };

    navigateToNotificationContext = (notification) => {
        const { navigation } = this.props;
        if (notification.type === NotificationsEmuns.Types.DROP_RECEIVED
            || notification.type === NotificationsEmuns.Types.DROP_OPENED) {
            // Drops (docs/DROPS.md): associationId is the drop row this user is a party to.
            const dropId = notification.messageParams?.dropId || notification.associationId;
            if (dropId) {
                navigation.navigate('ViewDrop', { dropId });
            } else {
                navigation.navigate('Drops');
            }
        } else if (notification.type === NotificationsEmuns.Types.NEW_AREAS_ACTIVATED) {
            if (notification.messageParams?.activatedMomentIds?.length
                || notification.messageParams?.activatedSpaceIds?.length) {
                navigation.navigate('ActivatedAreas', {
                    activatedMomentIds: notification.messageParams?.activatedMomentIds || [],
                    activatedSpaceIds: notification.messageParams?.activatedSpaceIds || [],
                });
            } else {
                navigation.navigate('Nearby');
            }
        } else if (notification.type === NotificationsEmuns.Types.NEW_LIKE_RECEIVED
            || notification.type === NotificationsEmuns.Types.NEW_SUPER_LIKE_RECEIVED
            || notification.type === NotificationsEmuns.Types.THOUGHT_REPLY
            // A repost notification's associationId is the *original*, which belongs to the
            // recipient — so it lands on their own post, same as a like or a reply does.
            || notification.type === NotificationsEmuns.Types.THOUGHT_REPOST) {
            if (notification.messageParams?.thoughtId) {
                navigation.navigate('ViewThought', {
                    isMyContent: true,
                    previousView: 'Notifications',
                    thought: {
                        id: notification.messageParams?.thoughtId,
                    },
                    thoughtDetails: {},
                });
            } else if (notification.messageParams?.areaId && notification.messageParams?.postType) {
                if (notification.messageParams?.postType === 'spaces') {
                    navigation.navigate('ViewSpace', {
                        isMyContent: true,
                        previousView: 'Notifications',
                        space: {
                            id: notification.messageParams?.areaId,
                        },
                        spaceDetails: {},
                    });
                } else if (notification.messageParams?.postType === 'moments') {
                    navigation.navigate('ViewMoment', {
                        isMyContent: true,
                        previousView: 'Notifications',
                        moment: {
                            id: notification.messageParams?.areaId,
                        },
                        momentDetails: {},
                    });
                }
            }
        } else if (notification.type === NotificationsEmuns.Types.THOUGHT_MENTION) {
            // Someone else's post, or the thread of the reply that names the user
            const thoughtId = notification.messageParams?.thoughtId || notification.associationId;
            if (thoughtId) {
                navigation.navigate('ViewThought', {
                    isMyContent: notification.messageParams?.contentUserId === this.props.user.details.id,
                    previousView: 'Notifications',
                    thought: {
                        id: thoughtId,
                    },
                    thoughtDetails: {},
                });
            }
        } else if (notification.type === NotificationsEmuns.Types.GROUP_MENTION) {
            if (notification.associationId) {
                navigation.navigate('ViewGroup', {
                    activeTab: GROUP_CAROUSEL_TABS.CHAT,
                    id: notification.associationId,
                });
            }
        } else if (notification.type === NotificationsEmuns.Types.ACHIEVEMENT_COMPLETED) {
            navigation.navigate('Achievements');
        } else if (notification.type === NotificationsEmuns.Types.CONNECTION_REQUEST_ACCEPTED) {
            if (notification.messageParams?.userId) {
                navigation.navigate('ViewUser', {
                    userInView: {
                        id: notification.messageParams?.userId,
                    },
                });
            }
        } else if (notification.type === NotificationsEmuns.Types.CONNECTION_REQUEST_RECEIVED) {
            if (notification.messageParams?.userId) {
                navigation.navigate('ViewUser', {
                    userInView: {
                        id: notification.messageParams?.userId,
                    },
                });
            }
        } else if (notification.type === NotificationsEmuns.Types.NEW_DM_RECEIVED) {
            if (notification.messageParams?.userId && notification.messageParams?.userName) {
                navigation.navigate('DirectMessage', {
                    connectionDetails: {
                        id: notification.messageParams?.userId,
                        userName: notification.messageParams?.userName,
                    },
                });
            } else {
                navigation.navigate('Connect', {
                    activeTab: PEOPLE_CAROUSEL_TABS.CONNECTIONS,
                });
            }
        } else if (notification.type === NotificationsEmuns.Types.NEW_GROUP_MEMBERS) {
            if (notification.associationId) {
                navigation.navigate('ViewGroup', {
                    id: notification.associationId,
                });
            } else {
                navigation.navigate('Groups', {
                    activeTab: GROUPS_CAROUSEL_TABS.GROUPS,
                });
            }
        } else if (notification.type === NotificationsEmuns.Types.NEW_GROUP_INVITE) {
            const groupId = notification.associationId || notification.messageParams?.groupId;
            if (groupId) {
                navigation.navigate('ViewGroup', {
                    id: groupId,
                });
            } else {
                navigation.navigate('Groups', {
                    activeTab: GROUPS_CAROUSEL_TABS.GROUPS,
                });
            }
        } else if (notification.type === NotificationsEmuns.Types.PACT_INVITATION) {
            // Same destination as the pactInvitation push: the pending tab is where the invite
            // is accepted or declined.
            navigation.navigate('HabitsDashboard', { initialTab: 'pending' });
        } else if (notification.type === NotificationsEmuns.Types.PACT_JOIN_REQUEST) {
            // The pact screen is where its creator approves or declines the request.
            const pactId = notification.associationId || notification.messageParams?.pactId;
            if (pactId) {
                navigation.navigate('PactDetail', { pactId });
            } else {
                navigation.navigate('HabitsDashboard', {});
            }
        }
    };

    scrollTop = () => {
        this.flatListRef?.scrollToOffset({ animated: true, offset: 0 });
    };

    handleRefresh = () => {
        const { searchNotifications, user } = this.props;
        this.setState({ isRefreshing: true });

        // TODO: Connect UI redux prefetch from Layout
        searchNotifications({
            filterBy: 'userId',
            query: user.details.id,
            itemsPerPage: 50,
            pageNumber: 1,
            order: 'desc',
        }).finally(() => this.setState({ isRefreshing: false }));
    };

    /**
     * Overline + action chip. Replaces the bare "Mark all read" text link that
     * floated above a full-width rule with no context around it. The overline
     * doubles as a count so the unread state is legible without scanning rows.
     */
    renderListHeader = () => {
        const { notifications } = this.props;
        const messages = notifications.messages || [];

        if (!messages.length) {
            return null;
        }

        const unreadCount = messages.filter((message: any) => message.isUnread).length;

        return (
            <View style={this.themeNotification.styles.listHeader}>
                <Text style={this.themeNotification.styles.listHeaderTitle}>
                    {unreadCount > 0
                        ? this.translate('pages.notifications.unreadCount', { count: unreadCount })
                        : this.translate('pages.notifications.caughtUp')}
                </Text>
                {unreadCount > 0 && (
                    <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={this.translate('pages.notifications.markAllRead')}
                        onPress={this.handleMarkAllRead}
                        style={({ pressed }) => [
                            this.themeNotification.styles.markAllReadButton,
                            pressed && this.themeNotification.styles.markAllReadButtonPressed,
                        ]}
                    >
                        <FontAwesome5Icon
                            name="check-double"
                            size={12}
                            color={this.themeNotification.colors.brand}
                        />
                        <Text style={this.themeNotification.styles.markAllReadText}>
                            {this.translate('pages.notifications.markAllRead')}
                        </Text>
                    </Pressable>
                )}
            </View>
        );
    };

    renderItemSeparator = () => (
        <View style={this.themeNotification.styles.rowDivider} />
    );

    render() {
        const { navigation, notifications, user } = this.props;
        const { isRefreshing } = this.state;

        return (
            <>
                <BaseStatusBar therrThemeName={this.props.user.settings?.mobileThemeName}/>
                <SafeAreaView
                    edges={[]}
                    style={[
                        this.theme.styles.safeAreaView,
                        { backgroundColor: this.themeNotification.colors.surface },
                    ]}
                >
                    <FlatList<any>
                        data={notifications.messages || []}
                        keyExtractor={(item) => String(item.id)}
                        ListHeaderComponent={this.renderListHeader()}
                        ItemSeparatorComponent={this.renderItemSeparator}
                        renderItem={({ item }) => (
                            <Notification
                                acknowledgeRequest={this.handleConnectionRequestAction}
                                handlePressAndNavigate={(e) => this.onNotificationPress(e, item, false, true)}
                                handlePress={(e) => this.onNotificationPress(e, item, false, false)}
                                isAnswering={this.state.answeringNotificationIds.includes(item.id)}
                                isUnread={item.isUnread}
                                notification={item}
                                translate={this.translate}
                                themeNotification={this.themeNotification}
                            />
                        )}
                        ListEmptyComponent={<ListEmpty iconName="bell" theme={this.theme} text={this.translate(
                            'pages.notifications.noNotifications'
                        )} />}
                        ref={(component) => { this.flatListRef = component; }}
                        refreshControl={<RefreshControl
                            refreshing={isRefreshing}
                            onRefresh={this.handleRefresh}
                        />}
                        contentContainerStyle={notificationStyles.listContentContainer}
                        /*
                         * Was a FlashList sized from `estimatedItemSize={88}`. A notification row
                         * is not one height — the title wraps to two lines for longer names, and
                         * a connection request adds an accept/decline row — so the recycler laid
                         * cells out from the estimate and repositioned them once real heights
                         * arrived, showing blank bands that filled in on re-layout. Same failure
                         * as the Connect lists (see routes/Connect/index.tsx). FlashList v1 has no
                         * per-row size hint to fix it, and this list pages rather than growing
                         * without bound, so a plain FlatList is the right tool.
                         *
                         * `removeClippedSubviews` stays unset — see routes/Areas/AreaCarousel.tsx
                         * for why it is a blank-cell hazard on Android.
                         */
                        initialNumToRender={LIST_INITIAL_NUM_TO_RENDER}
                        maxToRenderPerBatch={LIST_MAX_TO_RENDER_PER_BATCH}
                        windowSize={LIST_WINDOW_SIZE}
                    />
                </SafeAreaView>
                <MainButtonMenu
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

export default connect(mapStateToProps, mapDispatchToProps)(Notifications);
