import * as React from 'react';
import { connect } from 'react-redux';
import { NavigateFunction } from 'react-router-dom';
import { InlineSvg, SvgButton } from 'therr-react/components';
import { MantineButton } from 'therr-react/components/mantine';
import {
    NotificationActions,
    UserConnectionsActions,
} from 'therr-react/redux/actions';
import { IUserState, INotificationsState, INotification } from 'therr-react/types';
import { UsersService } from 'therr-react/services';
import { UserConnectionTypes, BrandVariations } from 'therr-js-utilities/constants';
import { bindActionCreators } from 'redux';
import * as globalConfig from '../../../../global-config';
import Notification from './Notification';
import withNavigation from '../../wrappers/withNavigation';
import withTranslation from '../../wrappers/withTranslation';
import shareMomentAnim from '../../assets/lottie/share-a-moment.json';
import discoverAnim from '../../assets/lottie/discover.json';
import thinkerAnim from '../../assets/lottie/thinker-card.json';
import profileCirclingAnim from '../../assets/lottie/profile-circling.json';

// Lazy-load lottie-react only on client (lottie-web crashes on server due to document.createElement)
const Lottie = typeof window !== 'undefined'
    ? React.lazy(() => import('lottie-react'))
    : (() => null) as any;

interface IUserMenuRouterProps {
    navigation: {
        navigate: NavigateFunction;
    };
}

interface IUserMenuDispatchProps {
    updateNotification: Function;
    updateUserConnection: Function;
}

interface IStoreProps extends IUserMenuDispatchProps {
    notifications: INotificationsState;
    user: IUserState;
}

// Regular component props
interface IUserMenuProps extends IUserMenuRouterProps, IStoreProps {
    handleLogout: any;
    handleWidthResize: Function;
    toggleNavMenu: Function;
    translate: (key: string, params?: any) => string;
}

interface IUserMenuState {
    activeTab: string;
    /** Requests whose answer is on its way */
    answeringNotificationIds: INotification['id'][];
    connectionRequestErrors: { [notificationId: string]: string };
}

const mapStateToProps = (state: any) => ({
    notifications: state.notifications,
    user: state.user,
});

const mapDispatchToProps = (dispatch: any) => bindActionCreators({
    updateNotification: NotificationActions.update,
    updateUserConnection: UserConnectionsActions.update,
}, dispatch);

export class UserMenuComponent extends React.Component<IUserMenuProps, IUserMenuState> {
    /** Notifications whose answer is on its way, so a second tap does not send another */
    private pendingConnectionAnswers = new Set<INotification['id']>();

    constructor(props) {
        super(props);

        this.state = {
            activeTab: 'notifications',
            answeringNotificationIds: [],
            connectionRequestErrors: {},
        };
    }

    handleTabSelect = (e, tabName) => {
        this.setState({
            activeTab: tabName,
        });

        this.props.handleWidthResize(false);
    };

    handleConnectionRequestAction = (e, notification, isAccepted) => {
        e.stopPropagation();
        if (this.pendingConnectionAnswers.has(notification.id)) {
            return Promise.resolve();
        }
        this.pendingConnectionAnswers.add(notification.id);
        this.setState({ answeringNotificationIds: [...this.pendingConnectionAnswers] });
        const { user, updateUserConnection } = this.props;
        let otherUserId = notification.userConnection.acceptingUserId;

        if (otherUserId === user.details.id) {
            otherUserId = notification.userConnection.requestingUserId;
        }

        const updatedUserConnection = {
            ...notification.userConnection,
            acceptingUserId: user.details.id,
            requestStatus: isAccepted ? UserConnectionTypes.COMPLETE : UserConnectionTypes.DENIED,
        };

        this.setConnectionRequestError(notification.id, '');

        // Shown as answered only once the server has accepted it. Until then the buttons stay.
        return updateUserConnection({
            connection: {
                otherUserId,
                requestStatus: updatedUserConnection.requestStatus,
            },
            user: user.details,
        }).then(() => {
            this.toggleNotificationRead(e, notification, updatedUserConnection);
        }).catch((error) => {
            const isRefused = [403, 404].includes(Number(error?.statusCode));
            this.setConnectionRequestError(notification.id, this.props.translate(isRefused
                ? 'components.userMenu.connectionRequestRefused'
                : 'components.userMenu.connectionRequestNotSaved'));
        }).finally(() => {
            this.pendingConnectionAnswers.delete(notification.id);
            this.setState({ answeringNotificationIds: [...this.pendingConnectionAnswers] });
        });
    };

    setConnectionRequestError = (notificationId: INotification['id'], message: string) => {
        this.setState(({ connectionRequestErrors }) => ({
            connectionRequestErrors: { ...connectionRequestErrors, [notificationId]: message },
        }));
    };

    toggleNotificationRead = (event, notification, userConnection?: any) => {
        const { updateNotification, user } = this.props;

        const message = {
            notification: {
                ...notification,
                isUnread: !notification.isUnread,
            },
            userName: user.details.userName,
        };

        if (userConnection) {
            message.notification.isUnread = false;
            message.notification.userConnection = userConnection;
        }

        updateNotification(message);
    };

    markAllNotificationsAsRead = () => {
        const { notifications, updateNotification, user } = this.props;
        const unreadNotifications = notifications.messages.filter((n) => n.isUnread);

        unreadNotifications.forEach((notification) => {
            updateNotification({
                notification: {
                    ...notification,
                    isUnread: false,
                },
                userName: user.details.userName,
            });
        });
    };

    navigate = (destination) => (e) => {
        this.props.toggleNavMenu(e);

        switch (destination) {
            case 'change-password':
                return this.props.navigation.navigate('/users/change-password');
            case 'view-profile':
                return this.props.navigation.navigate('/user/profile');
            case 'edit-profile':
                return this.props.navigation.navigate('/user/edit-profile');
            case 'discovered':
                return this.props.navigation.navigate('/discovered');
            case 'bookmarks':
                return this.props.navigation.navigate('/bookmarks');
            case 'explore':
                return this.props.navigation.navigate('/explore');
            case 'explore-moments':
                return this.props.navigation.navigate('/posts/moments');
            case 'explore-spaces':
                return this.props.navigation.navigate('/locations');
            case 'explore-thoughts':
                return this.props.navigation.navigate('/posts/thoughts');
            case 'explore-people':
                return this.props.navigation.navigate('/users');
            default:
        }
    };

    /**
     * `targetPath` must be passed explicitly, never by wiring this straight to onClick —
     * the click event would be serialized into the returnTo param.
     */
    navigateToDashboard = (targetPath?: string) => {
        const { settings } = this.props.user;
        const dashboardOrigin = globalConfig[process.env.NODE_ENV].dashboardHostFull;
        const rememberMe = settings?.rememberMe ? '1' : '0';
        const returnToParam = targetPath ? `&returnTo=${encodeURIComponent(targetPath)}` : '';

        // Open the dashboard tab synchronously (still inside the click gesture)
        // so the browser doesn't block it as a popup, then redirect it once the
        // single-use handoff code is minted. Only the short-lived, single-use
        // code (and the non-sensitive rememberMe flag) ride in the URL — never
        // the JWT or refresh token, which would otherwise leak into browser
        // history, server access logs, and Referer headers.
        const newTab = window.open('', '_blank');
        if (newTab) {
            newTab.document.write('Loading dashboard…');
        }

        UsersService.mintHandoff(BrandVariations.DASHBOARD_THERR)
            .then((response) => {
                const { code } = response?.data || {};
                if (!code) {
                    throw new Error('Missing handoff code');
                }
                const dashboardUrl = `${dashboardOrigin}/sso?code=${encodeURIComponent(code)}&rm=${rememberMe}${returnToParam}`;
                if (newTab) {
                    newTab.location.href = dashboardUrl;
                } else {
                    window.location.href = dashboardUrl;
                }
            })
            .catch(() => {
                // Don't leave a blank tab open if minting fails — send it to login.
                if (newTab) {
                    newTab.location.href = `${dashboardOrigin}/login`;
                }
            });
    };

    isBusinessUser = () => !!this.props.user.details.isBusinessAccount;

    renderProfileContent = () => (
        <>
            <div className="tab-content-header">
                <h2>{this.props.translate('components.userMenu.h2.profileSettings')}</h2>
            </div>
            <div className="profile-settings-menu">
                {
                    this.isBusinessUser() && <MantineButton
                        id="nav_menu_business_dashboard"
                        className="menu-item left-icon"
                        leftSection={<InlineSvg name="dashboard" />}
                        text={this.props.translate('components.userMenu.buttons.businessDashboard')}
                        onClick={() => this.navigateToDashboard()}
                        variant="subtle"
                        fullWidth
                    />
                }
                <MantineButton
                    id="nav_menu_view_profile"
                    className="menu-item left-icon"
                    leftSection={<InlineSvg name="account" />}
                    text={this.props.translate('components.userMenu.buttons.viewProfile')}
                    onClick={this.navigate('view-profile')}
                    variant="subtle"
                    fullWidth
                />
                <MantineButton
                    id="nav_menu_edit_profile"
                    className="menu-item left-icon"
                    leftSection={<InlineSvg name="settings" />}
                    text={this.props.translate('components.userMenu.buttons.editProfile')}
                    onClick={this.navigate('edit-profile')}
                    variant="subtle"
                    fullWidth
                />
                <MantineButton
                    id="nav_menu_discovered"
                    className="menu-item left-icon"
                    leftSection={<InlineSvg name="bookmark" />}
                    text={this.props.translate('components.userMenu.buttons.discovered')}
                    onClick={this.navigate('discovered')}
                    variant="subtle"
                    fullWidth
                />
                <MantineButton
                    id="nav_menu_bookmarks"
                    className="menu-item left-icon"
                    leftSection={<InlineSvg name="bookmark" />}
                    text={this.props.translate('components.userMenu.buttons.bookmarks')}
                    onClick={this.navigate('bookmarks')}
                    variant="subtle"
                    fullWidth
                />
            </div>
        </>
    );

    renderNotificationsContent = () => {
        const { notifications } = this.props;
        const hasUnread = notifications.messages.some((n) => n.isUnread);

        return (
            <>
                <div className="tab-content-header notifications-header">
                    <h2>{this.props.translate('components.userMenu.h2.notifications')}</h2>
                    {hasUnread && (
                        <MantineButton
                            id="mark_all_read"
                            className="mark-all-read-button"
                            text={this.props.translate('components.userMenu.buttons.markAllRead')}
                            onClick={this.markAllNotificationsAsRead}
                            variant="subtle"
                            size="xs"
                        />
                    )}
                </div>
                <div className="notifications">
                    {
                        notifications.messages.length
                            ? notifications.messages.map((n: INotification) => (
                                <Notification
                                    key={n.id}
                                    handleSetRead={this.toggleNotificationRead}
                                    handleConnectionRequestAction={this.handleConnectionRequestAction}
                                    isAnswering={this.state.answeringNotificationIds.includes(n.id)}
                                    errorMessage={this.state.connectionRequestErrors[n.id]}
                                    notification={n}
                                />
                            ))
                            : <p className="notifications-empty-text">
                                {this.props.translate('components.userMenu.noNotifications')}
                            </p>
                    }
                </div>
            </>
        );
    };

    renderAccountContent = () => (
        <>
            <div className="tab-content-header">
                <h2>{this.props.translate('components.userMenu.h2.accountSettings')}</h2>
            </div>
            <div className="account-settings-menu">
                <MantineButton
                    id="nav_menu_change_password"
                    className="menu-item left-icon"
                    leftSection={<InlineSvg name="door" />}
                    text={this.props.translate('components.userMenu.buttons.changePassword')}
                    onClick={this.navigate('change-password')}
                    variant="subtle"
                    fullWidth
                />
            </div>
        </>
    );

    renderLocationContent = () => (
        <>
            <div className="tab-content-header">
                <h2>{this.props.translate('components.userMenu.h2.locationMap')}</h2>
            </div>
            <div className="explore-nav-grid">
                <button
                    type="button"
                    id="nav_menu_explore_moments"
                    className="explore-nav-tile"
                    onClick={this.navigate('explore-moments')}
                >
                    <div className="explore-nav-tile-lottie">
                        <React.Suspense fallback={<div style={{ width: 52, height: 52 }} />}>
                            <Lottie animationData={shareMomentAnim} loop autoplay style={{ width: 52, height: 52 }} />
                        </React.Suspense>
                    </div>
                    <span className="explore-nav-tile-title">{this.props.translate('components.userMenu.buttons.exploreMoments')}</span>
                    <span className="explore-nav-tile-desc">{this.props.translate('components.userMenu.exploreDescriptions.moments')}</span>
                </button>
                <button
                    type="button"
                    id="nav_menu_explore_spaces"
                    className="explore-nav-tile"
                    onClick={this.navigate('explore-spaces')}
                >
                    <div className="explore-nav-tile-lottie">
                        <React.Suspense fallback={<div style={{ width: 52, height: 52 }} />}>
                            <Lottie animationData={discoverAnim} loop autoplay style={{ width: 52, height: 52 }} />
                        </React.Suspense>
                    </div>
                    <span className="explore-nav-tile-title">{this.props.translate('components.userMenu.buttons.exploreSpaces')}</span>
                    <span className="explore-nav-tile-desc">{this.props.translate('components.userMenu.exploreDescriptions.spaces')}</span>
                </button>
                <button
                    type="button"
                    id="nav_menu_explore_thoughts"
                    className="explore-nav-tile"
                    onClick={this.navigate('explore-thoughts')}
                >
                    <div className="explore-nav-tile-lottie">
                        <React.Suspense fallback={<div style={{ width: 52, height: 52 }} />}>
                            <Lottie animationData={thinkerAnim} loop autoplay style={{ width: 52, height: 52 }} />
                        </React.Suspense>
                    </div>
                    <span className="explore-nav-tile-title">{this.props.translate('components.userMenu.buttons.exploreThoughts')}</span>
                    <span className="explore-nav-tile-desc">{this.props.translate('components.userMenu.exploreDescriptions.thoughts')}</span>
                </button>
                <button
                    type="button"
                    id="nav_menu_explore_people"
                    className="explore-nav-tile"
                    onClick={this.navigate('explore-people')}
                >
                    <div className="explore-nav-tile-lottie">
                        <React.Suspense fallback={<div style={{ width: 52, height: 52 }} />}>
                            <Lottie animationData={profileCirclingAnim} loop autoplay style={{ width: 52, height: 52 }} />
                        </React.Suspense>
                    </div>
                    <span className="explore-nav-tile-title">{this.props.translate('components.userMenu.buttons.explorePeople')}</span>
                    <span className="explore-nav-tile-desc">{this.props.translate('components.userMenu.exploreDescriptions.people')}</span>
                </button>
            </div>
            <MantineButton
                id="nav_menu_explore_all"
                className="explore-nav-view-all"
                text={this.props.translate('components.userMenu.buttons.explore')}
                onClick={this.navigate('explore')}
                variant="light"
                fullWidth
            />
        </>
    );

    render() {
        const { activeTab } = this.state;
        const { handleLogout, notifications, toggleNavMenu } = this.props;

        return (
            <>
                <div className="nav-menu-header">
                    <SvgButton
                        id="nav_menu_profile_button"
                        name="account"
                        className={`menu-tab-button ${activeTab === 'profile' ? 'active' : ''}`}
                        iconClassName="tab-icon"
                        onClick={(e) => this.handleTabSelect(e, 'profile')}
                        buttonType="primary"
                    />
                    {
                        notifications.messages.filter((n) => n.isUnread).length ? <SvgButton
                            id="nav_menu_notifications"
                            name="notifications-active"
                            className={`menu-tab-button ${activeTab === 'notifications' ? 'active' : ''} unread-notifications`}
                            iconClassName="tab-icon"
                            onClick={(e) => this.handleTabSelect(e, 'notifications')}
                            buttonType="primary"
                        /> : <SvgButton
                            id="nav_menu_notifications"
                            name="notifications"
                            className={`menu-tab-button ${activeTab === 'notifications' ? 'active' : ''}`}
                            iconClassName="tab-icon"
                            onClick={(e) => this.handleTabSelect(e, 'notifications')}
                            buttonType="primary"
                        />
                    }
                    <SvgButton
                        id="nav_menu_location"
                        name="location"
                        className={`menu-tab-button ${activeTab === 'location' ? 'active' : ''}`}
                        iconClassName="tab-icon"
                        onClick={(e) => this.handleTabSelect(e, 'location')}
                        buttonType="primary"
                    />
                    <SvgButton
                        id="nav_menu_account_settings"
                        name="settings"
                        className={`menu-tab-button ${activeTab === 'account' ? 'active' : ''}`}
                        iconClassName="tab-icon"
                        onClick={(e) => this.handleTabSelect(e, 'account')}
                        buttonType="primary"
                    />
                </div>
                <div className="nav-menu-content">
                    {
                        activeTab === 'profile'
                            && this.renderProfileContent()
                    }
                    {
                        activeTab === 'notifications'
                            && this.renderNotificationsContent()
                    }
                    {
                        activeTab === 'account'
                            && this.renderAccountContent()
                    }
                    {
                        activeTab === 'location'
                            && this.renderLocationContent()
                    }
                </div>
                {
                    activeTab === 'account'
                        && <div className="nav-menu-subfooter">
                            <MantineButton
                                id="nav_menu_logout"
                                className="menu-item left-icon"
                                leftSection={<InlineSvg name="door" />}
                                text={this.props.translate('components.userMenu.buttons.logout')}
                                onClick={handleLogout}
                                variant="subtle"
                                fullWidth
                            />
                        </div>
                }
                <div className="nav-menu-footer">
                    <SvgButton id="nav_menu_footer_close" name="close" className="close-button" onClick={toggleNavMenu} buttonType="primary" />
                </div>
            </>
        );
    }
}

export default withNavigation(withTranslation(connect(mapStateToProps, mapDispatchToProps)(UserMenuComponent)));
