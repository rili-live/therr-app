import classnames from 'classnames';
import * as React from 'react';
import { bindActionCreators, Dispatch } from 'redux';
import { connect } from 'react-redux';
import { Link, Location, NavigateFunction } from 'react-router-dom';
import { TransitionGroup } from 'react-transition-group';
import { Tooltip } from '@mantine/core';
import ReactGA from 'react-ga4';
import { IMessagesState, IUserState, AccessCheckType } from 'therr-react/types';
import {
    AccessControl,
    InlineSvg,
    SvgButton,
} from 'therr-react/components';
import { NotificationActions, SocketActions, MessageActions } from 'therr-react/redux/actions';
import { UsersService } from 'therr-react/services';
import { captureAttribution } from 'therr-react/utilities/attribution';
import { getGa4Configs } from 'therr-react/utilities/analytics';
// import { Alerts } from '../library/alerts'
// import { Loader } from '../library/loader';
import Header from './Header';
import initInterceptors from '../interceptors';
import * as globalConfig from '../../../global-config';
import { INavMenuContext } from '../types';
import Footer from './footer/Footer';
import UserMenu from './nav-menu/UserMenu';
import MessagesMenu from './nav-menu/MessagesMenu';
import { socketIO, updateSocketToken } from '../socket-io-middleware';
import { IMessagingContext } from './footer/MessagingContainer';
import UsersActions from '../redux/actions/UsersActions';
import store from '../store';
import { startNetworkListener } from '../services/networkService';
import { routeAfterLogin } from '../routes/Login';
import withNavigation from '../wrappers/withNavigation';
import withTranslation from '../wrappers/withTranslation';
import AppRoutes from './AppRoutes';
import isSsrContentPath from '../utilities/ssrContentRoutes';

interface ILayoutRouterProps {
    navigation: {
        navigate: NavigateFunction;
    }
    location: Location;
}

interface ILayoutDispatchProps {
    // Add your dispatcher properties here
    logout: Function;
    markDmsRead: Function;
    refreshConnection: Function;
    searchDms: Function;
    searchNotifications: Function;
}

interface IStoreProps extends ILayoutDispatchProps {
    messages?: IMessagesState;
    user?: IUserState;
}

interface ILayoutProps extends ILayoutRouterProps, IStoreProps {
    // Server only: false when the server falls back to the header alone after the route body
    // failed to render. The client never sets it.
    shouldServerRenderContent?: boolean;
    translate: (key: string, params?: any) => string;
}

interface ILayoutState {
    clientHasLoaded: boolean;
    isNavMenuOpen: boolean;
    isNavMenuExpanded: boolean;
    navMenuContext?: INavMenuContext;
    isAuthenticated: boolean;
    isMessagingOpen: boolean;
    isMsgContainerOpen: boolean;
    messagingContext?: IMessagingContext;
}

const mapStateToProps = (state: any) => ({
    messages: state.messages,
    redirectRoute: state.redirectRoute,
    user: state.user,
});

const mapDispatchToProps = (dispatch: Dispatch) => bindActionCreators({
    logout: UsersActions.logout,
    markDmsRead: MessageActions.markDmsRead,
    searchDms: MessageActions.searchDMs,
    refreshConnection: SocketActions.refreshConnection,
    searchNotifications: NotificationActions.search,
}, dispatch);

// TODO: Animation between view change is not working when wrapped around a Switch
export class LayoutComponent extends React.Component<ILayoutProps, ILayoutState> {
    private handleReconnectAttempt: (() => void) | undefined;

    private handleReconnect: (() => void) | undefined;

    constructor(props: ILayoutProps, state: ILayoutState) {
        super(props);

        this.state = {
            clientHasLoaded: false,
            isAuthenticated: false,
            isNavMenuOpen: false,
            isNavMenuExpanded: false,
            isMessagingOpen: false,
            isMsgContainerOpen: false,
        };
    }

    componentDidMount() {
        const {
            navigation,
            refreshConnection,
            searchNotifications,
            user,
        } = this.props;

        // TODO: Check if this should be initialized in index with history passed as argument
        // Initialize global interceptors such as 401, 403
        initInterceptors(navigation.navigate, undefined, 300);
        startNetworkListener(store.dispatch);

        // Empty only if every GA key is unset. react-ga4 throws on an empty
        // array rather than no-opping, and this runs in componentDidMount.
        const gaConfigs = getGa4Configs(globalConfig[process.env.NODE_ENV], 'web');
        if (gaConfigs.length) {
            ReactGA.initialize(gaConfigs);
        }

        // First-touch acquisition for this session. Must run on the initial
        // mount, before the router replaces the landing URL — that URL is the
        // only place the campaign tag exists.
        captureAttribution('web');

        document.addEventListener('click', this.handleClick);
        this.setState({
            clientHasLoaded: true,
        });

        if (user && user.details && user.details.idToken) {
            searchNotifications({
                filterBy: 'userId',
                query: user.details.id,
                itemsPerPage: 20,
                pageNumber: 1,
                order: 'desc',
            });
        }

        this.handleReconnectAttempt = () => {
            // Only send event when user is already logged in and refreshes the page
            updateSocketToken(user);
        };
        socketIO.on('reconnect_attempt', this.handleReconnectAttempt);

        this.handleReconnect = () => {
            // Only send event when user is already logged in and refreshes the page
            if (user && user.isAuthenticated) {
                refreshConnection(user);
            }
        };
        socketIO.on('reconnect', this.handleReconnect);
    }

    componentDidUpdate() {
        if (this.props.user?.isAuthenticated !== this.state.isAuthenticated) {
            if (this.props.user.isAuthenticated) {
                this.props.searchNotifications({
                    filterBy: 'userId',
                    query: this.props.user.details.id,
                    itemsPerPage: 20,
                    pageNumber: 1,
                    order: 'desc',
                });
            }
            this.setState({
                isAuthenticated: this.props.user.isAuthenticated,
            });
        }
    }

    componentWillUnmount() { // eslint-disable-line
        document.removeEventListener('click', this.handleClick);
        if (this.handleReconnectAttempt) {
            socketIO.off('reconnect_attempt', this.handleReconnectAttempt);
        }
        if (this.handleReconnect) {
            socketIO.off('reconnect', this.handleReconnect);
        }
    }

    handleClick = (event: any) => {
        if (this.state.isNavMenuOpen) {
            const navMenuEl = document.getElementById('nav_menu');
            const isClickInsideNavMenu = navMenuEl?.contains(event.target)
                || document.getElementById('footer_messages')?.contains(event.target)
                || document.getElementById('header_account_button')?.contains(event.target)
                || event.target.closest('[data-portal]');

            if (!isClickInsideNavMenu) {
                this.toggleNavMenu(event);
            }
        }
    };

    handleWidthResize = (shouldExpand) => {
        this.setState({
            isNavMenuExpanded: shouldExpand,
        });
    };

    toggleNavMenu = (event, context?: string) => {
        const newState: any = {
            isNavMenuOpen: !this.state.isNavMenuOpen,
        };
        if (this.state.isNavMenuOpen) {
            this.handleWidthResize(false);
        }
        if (context) {
            newState.navMenuContext = context;
        }
        if (context === INavMenuContext.FOOTER_MESSAGES) {
            this.props.markDmsRead();
        }
        const navMenuEl = document.getElementById('nav_menu');
        this.setState(newState, () => {
            if (this.state.isNavMenuOpen) {
                const activeTabEl = navMenuEl
                    ?.getElementsByClassName('nav-menu-header')[0]
                    ?.getElementsByClassName('menu-tab-button active')[0] as HTMLElement | undefined;
                activeTabEl?.focus();
            }
        });
    };

    toggleMessaging = (event, overrideAndClose = false) => {
        this.setState({
            isMsgContainerOpen: overrideAndClose ? false : !this.state.isMsgContainerOpen,
        });
    };

    goHome = () => {
        const isAuthorized = UsersService.isAuthorized(
            {
                type: AccessCheckType.ALL,
                levels: ['user.default'],
            },
            this.props.user,
        );

        if (!isAuthorized) {
            this.props.navigation.navigate('/');
        } else {
            this.props.navigation.navigate(routeAfterLogin);
        }
    };

    goTo = (path: string) => {
        this.props.navigation.navigate(path);
    };

    handleLogout = (e) => {
        const { logout, user } = this.props;

        this.toggleNavMenu(e);
        logout(user.details).then(() => {
            this.props.navigation.navigate('/login');
        });
    };

    initMessaging = (e, connectionDetails, context) => {
        const { searchDms, messages } = this.props;
        const { isMessagingOpen, isMsgContainerOpen } = this.state;

        if (!messages.dms[connectionDetails.id]) {
            searchDms({
                filterBy: 'fromUserId',
                query: connectionDetails.id,
                itemsPerPage: 200,
                pageNumber: 1,
                orderBy: 'interactionCount',
                order: 'desc',
                shouldCheckReverse: true,
            }, connectionDetails);
        }

        const newState: any = {
            isNavMenuOpen: false,
            messagingContext: connectionDetails,
            isMsgContainerOpen: true,
        };

        if (!isMessagingOpen) {
            newState.isMessagingOpen = true;
        } else {
            newState.isMsgContainerOpen = true;
        }

        this.setState(newState);
    };

    renderNavMenuContent = () => {
        const { navMenuContext } = this.state;

        if (navMenuContext === INavMenuContext.HEADER_PROFILE) {
            return (
                <UserMenu
                    handleLogout={this.handleLogout}
                    handleWidthResize={this.handleWidthResize}
                    toggleNavMenu={this.toggleNavMenu}
                />
            );
        }

        if (navMenuContext === INavMenuContext.FOOTER_MESSAGES) {
            return (
                <MessagesMenu
                    toggleNavMenu={this.toggleNavMenu}
                    toggleMessaging={this.toggleMessaging}
                    onInitMessaging={this.initMessaging}
                />
            );
        }

        return (
            <>
                <p>Therr Inc.</p>
                <p>Under Construction</p>
                <p>Check back soon for updates</p>
                <div className="nav-menu-footer">
                    <SvgButton id="nav_menu_footer_close" name="close" className="close-button" onClick={(e) => this.toggleNavMenu(e)} buttonType="primary" />
                </div>
            </>
        );
    };

    renderHeader = (isLandingStylePage?: boolean) => {
        if (document?.getElementsByTagName) {
            if (document.getElementsByTagName('html')[0] && document.getElementsByTagName('header')[0]) {
                const headerBackground = getComputedStyle(document.getElementsByTagName('header')[0]).backgroundColor;
                if (isLandingStylePage) {
                    document.getElementsByTagName('html')[0].style.backgroundColor = headerBackground;
                } else {
                    document.getElementsByTagName('html')[0].style.backgroundColor = 'initial';
                }
            }
        }

        return (
            <Header
                goHome={this.goHome}
                goTo={this.goTo}
                isAuthorized={
                    UsersService.isAuthorized(
                        {
                            type: AccessCheckType.ALL,
                            levels: ['user.default'],
                        },
                        this.props.user,
                    )
                }
                toggleNavMenu={this.toggleNavMenu}
                isLandingStylePage={isLandingStylePage}
            />
        );
    };

    renderFooter = (isLandingStylePage?: boolean) => {
        const { isMsgContainerOpen, messagingContext } = this.state;

        return (
            <Footer
                goHome={this.goHome}
                goTo={this.goTo}
                isAuthorized={
                    UsersService.isAuthorized(
                        {
                            type: AccessCheckType.ALL,
                            levels: ['user.default'],
                        },
                        this.props.user,
                    )
                }
                isMsgContainerOpen={isMsgContainerOpen}
                messagingContext={messagingContext}
                onInitMessaging={this.initMessaging}
                toggleNavMenu={this.toggleNavMenu}
                toggleMessaging={this.toggleMessaging}
                isLandingStylePage={isLandingStylePage}
            />
        );
    };

    public render(): JSX.Element | null {
        const { location, user } = this.props;
        const navMenuClassNames = classnames({
            'is-open': this.state.isNavMenuOpen,
            'is-expanded': this.state.isNavMenuExpanded,
        });
        // TODO: Make sure header/footer is re-rendered if isLandingStylePage changes
        const isLandingStylePage = location.pathname === '/'
            || location.pathname === '/create-profile'
            || location.pathname === '/login'
            || location.pathname.includes('/locations')
            || location.pathname.includes('/spaces')
            || location.pathname.startsWith('/users/')
            || location.pathname === '/register'
            || location.pathname === '/verify-account'
            || location.pathname === '/app-feedback'
            || location.pathname === '/emails/unsubscribe'
            || location.pathname === '/reset-password';
        const { clientHasLoaded } = this.state;
        // Everywhere else the route body waits for the client to mount, so it does not flash in
        // unstyled. On these public pages it is the content search engines index, so the server
        // renders it too (#3530). The pieces that depend on who is signed in (nav menu, floating
        // button, footer) still wait, which keeps the first client render equal to the server's.
        // Each piece keeps its position in the fragment when hidden, so adding them after mount
        // does not remount <main> and the hydrated markup is kept.
        const shouldRenderRoutes = clientHasLoaded
            || (this.props.shouldServerRenderContent !== false && isSsrContentPath(location.pathname));

        return (
            <>
                {this.renderHeader(isLandingStylePage)}
                {clientHasLoaded && (
                    <AccessControl isAuthorized={UsersService.isAuthorized({ type: AccessCheckType.ALL, levels: ['user.default'] }, this.props.user)}>
                        <div id="nav_menu" className={navMenuClassNames}>
                            {this.renderNavMenuContent()}
                        </div>
                    </AccessControl>
                )}
                {shouldRenderRoutes && (
                    <TransitionGroup
                        appear
                        enter
                        exit
                        component="main"
                        className={ isLandingStylePage ? 'content-container-home view' : 'content-container view' }
                    >
                        <AppRoutes
                            initMessaging={this.initMessaging}
                            isAuthorized={(access) => UsersService.isAuthorized(access, user)}
                        />
                    </TransitionGroup>
                )}

                {/* <Alerts></Alerts> */}
                {/* <Loader></Loader> */}

                {clientHasLoaded && (
                    <AccessControl isAuthorized={UsersService.isAuthorized({ type: AccessCheckType.ALL, levels: ['user.default'] }, this.props.user)}>
                        <Tooltip label={this.props.translate('components.layout.floatingButton.tooltip')} position="left" withArrow>
                            <Link
                                to="/posts/thoughts"
                                className="floating-create-button"
                                aria-label="Create a thought"
                                onClick={(e) => {
                                    if (this.props.location?.pathname === '/posts/thoughts') {
                                        e.preventDefault();
                                        window.scrollTo({ top: 0, behavior: 'smooth' });
                                    }
                                }}
                            >
                                <InlineSvg name="lightbulb" />
                            </Link>
                        </Tooltip>
                    </AccessControl>
                )}

                {clientHasLoaded && this.renderFooter(isLandingStylePage)}
            </>
        );
    }
}

// export default Layout;
export default withNavigation(withTranslation(connect<any, IStoreProps, {}>(mapStateToProps, mapDispatchToProps)(LayoutComponent as any)));
