import * as React from 'react';
import { RouteObject } from 'react-router-dom';
import { AccessCheckType, IAccess } from 'therr-react/types';
import { AccessLevels, Categories, Cities } from 'therr-js-utilities/constants';
import { AuthRoute } from 'therr-react/components';
import { ContentActions, ForumActions, MapActions } from 'therr-react/redux/actions';
import UsersActions from '../redux/actions/UsersActions';

// SSR-rendered / public routes — keep statically imported for renderToString compatibility
import ListGroups from './ListGroups';
import ViewGroup from './ViewGroup';
import EmailVerification from './EmailVerification';
import PageNotFound from './PageNotFound';
import Register from './Register';
import ResetPassword from './ResetPassword';
import Home from './Home';
import ViewSpace from './ViewSpace';
import Login from './Login';
import ListSpaces, { DEFAULT_ITEMS_PER_PAGE, DEFAULT_LATITUDE, DEFAULT_LONGITUDE } from './ListSpaces';
import CitiesHub from './CitiesHub';
import CategoriesHub from './CategoriesHub';
import ViewCityPulse from './ViewCityPulse';
import ViewEvent from './ViewEvent';
import ViewMoment from './ViewMoment';
import ViewThought from './ViewThought';
import ViewUser from './ViewUser';
import AppFeedback from './AppFeedback';
import ChildSafety from './ChildSafety';
import ApiAccess from './ApiAccess';
import DeleteAccount from './DeleteAccount';
import InviteLanding from './InviteLanding';
import InviteLinkLanding from './InviteLinkLanding';
import ClaimPactLanding from './ClaimPactLanding';
import Guide from './Guide';
import GuidesIndex from './Guide/GuidesIndex';
import PublicListView from './Bookmarks/PublicListView';
import { getGuide, IPostSection } from '../utilities/guideContent';

// Auth-only routes — lazy-loaded client-side to reduce initial bundle size.
// These are never SSR-rendered (AuthRoute redirects unauthenticated users).
// Server-side: returns a no-op component (renders null). Client-side: React.lazy.
// Same typeof window guard pattern used by SpacesMap (see ListSpaces.tsx).
//
// Each lazy route gets its own Suspense boundary instead of one around every route. A
// boundary around the server-rendered pages (#3530) is hydrated in a later pass, so
// Layout's mount update reached it first and React discarded the server markup
// (error #421). Without one, those pages hydrate in a single pass.
const NoopComponent: React.FC = () => null;
const lazyLoad = (importFn: () => Promise<{ default: React.ComponentType<any> }>): React.ComponentType<any> => {
    if (typeof window === 'undefined') {
        return NoopComponent;
    }

    const LazyComponent = React.lazy(importFn);
    const SuspendedComponent = (props: any) => (
        <React.Suspense fallback={<div className="view" />}>
            <LazyComponent {...props} />
        </React.Suspense>
    );

    return SuspendedComponent;
};

const CreateForum = lazyLoad(() => import('./CreateForum'));
const EditGroup = lazyLoad(() => import('./EditGroup'));
const CreateProfile = lazyLoad(() => import('./CreateProfile'));
const VerifyPhone = lazyLoad(() => import('./VerifyPhone'));
const UserProfile = lazyLoad(() => import('./UserProfile'));
const ChangePassword = lazyLoad(() => import('./ChangePassword'));
const EditProfile = lazyLoad(() => import('./EditProfile'));
const EditSpace = lazyLoad(() => import('./EditSpace'));
const CreateSpace = lazyLoad(() => import('./CreateSpace'));
const ManageSpaces = lazyLoad(() => import('./ManageSpaces'));
const Bookmarks = lazyLoad(() => import('./Bookmarks'));
const BookmarkListDetail = lazyLoad(() => import('./Bookmarks/ListDetail'));
const Discovered = lazyLoad(() => import('./Discovered'));
const Explore = lazyLoad(() => import('./Explore'));
const ExploreMoments = lazyLoad(() => import('./Explore/ExploreMoments'));
const ExploreThoughts = lazyLoad(() => import('./Explore/ExploreThoughts'));
const ExplorePeople = lazyLoad(() => import('./Explore/ExplorePeople'));
const UnderConstruction = lazyLoad(() => import('./UnderConstruction'));
const UserLocations = lazyLoad(() => import('./UserLocations'));
const EmailPreferences = lazyLoad(() => import('./EmailPreferences'));

export type IRoute = RouteObject & {
    access?: IAccess;
    fetchData?: (dispatch: any, params?: { [key: string]: any }, query?: { [key: string]: any }) => Promise<any>;
    // Overriding this property allows us to add custom paramaters to React components
    redirectPath?: string;
};

export interface IRoutePropsConfig {
    onInitMessaging?: any;
    isAuthorized: Function
}

const getRoutes = (routePropsConfig: IRoutePropsConfig): IRoute[] => [
    {
        path: '/',
        element: <Home />,
    },
    {
        path: '/groups',
        element: <ListGroups />,
        fetchData: (dispatch: any) => ForumActions.searchForums({
            itemsPerPage: 50,
            pageNumber: 1,
            order: 'desc',
        }, {})(dispatch),
    },
    {
        path: '/groups/:groupId/edit',
        element: <AuthRoute
            component={EditGroup}
            isAuthorized={routePropsConfig.isAuthorized({
                type: AccessCheckType.ALL,
                levels: [AccessLevels.EMAIL_VERIFIED],
            })}
            redirectPath={'/create-profile'}
        />,
        fetchData: (dispatch: any, params: any) => ForumActions.getForumDetails(params.groupId)(dispatch),
    },
    {
        path: '/groups/:groupId',
        element: <ViewGroup />,
        fetchData: (dispatch: any, params: any) => ForumActions.getForumDetails(params.groupId)(dispatch),
    },
    {
        path: '/create-forum',
        element: <AuthRoute
            component={CreateForum}
            isAuthorized={routePropsConfig.isAuthorized({
                type: AccessCheckType.ALL,
                levels: [AccessLevels.EMAIL_VERIFIED],
            })}
            redirectPath={'/create-profile'}
        />,
    },
    {
        // EMAIL_VERIFIED is accepted too, because saving the form completes the profile. Without it this
        // check sent people away in the middle of the page, before they could enter the texted code.
        // CreateProfile itself turns away someone who arrives with a complete profile.
        path: '/create-profile',
        element: <AuthRoute
            component={CreateProfile}
            isAuthorized={routePropsConfig.isAuthorized({
                type: AccessCheckType.ANY,
                levels: [AccessLevels.EMAIL_VERIFIED, AccessLevels.EMAIL_VERIFIED_MISSING_PROPERTIES],
            })}
            redirectPath={'/login'}
        />,
    },
    {
        // Standalone phone (re)verification, and the web fallback for the
        // `therr.com/verify-phone` link that opens the mobile app when it is installed.
        // ANY rather than ALL: users mid-onboarding hold MISSING_PROPERTIES while users
        // whose MOBILE_VERIFIED was revoked by a phone change hold plain EMAIL_VERIFIED,
        // and both need this screen.
        path: '/verify-phone',
        element: <AuthRoute
            component={VerifyPhone}
            isAuthorized={routePropsConfig.isAuthorized({
                type: AccessCheckType.ANY,
                levels: [AccessLevels.EMAIL_VERIFIED, AccessLevels.EMAIL_VERIFIED_MISSING_PROPERTIES],
            })}
            redirectPath={'/login'}
        />,
    },
    {
        path: '/users/change-password',
        element: <AuthRoute
            component={ChangePassword}
            isAuthorized={routePropsConfig.isAuthorized({
                type: AccessCheckType.ANY,
                levels: [AccessLevels.EMAIL_VERIFIED, AccessLevels.EMAIL_VERIFIED_MISSING_PROPERTIES],
            })}
            redirectPath={'/create-profile'}
        />,
    },
    {
        path: '/reset-password',
        element: <ResetPassword />,
    },
    {
        path: '/verify-account',
        element: <EmailVerification />,
    },
    {
        path: '/verify-account',
        element: <EmailVerification />,
    },
    {
        path: '/emails/unsubscribe',
        element: <EmailPreferences />,
    },
    {
        path: '/app-feedback',
        element: <AppFeedback />,
    },
    {
        path: '/child-safety',
        element: <ChildSafety />,
    },
    {
        // Public API onboarding explainer. Intentionally unauthenticated: it is the
        // link target from the marketing site, and its CTA adapts to the visitor's
        // account stage rather than dumping everyone on a login page.
        path: '/api-access',
        element: <ApiAccess />,
    },
    {
        path: '/delete-account',
        element: <DeleteAccount />,
    },
    {
        path: '/achievements',
        element: <Home />,
    },
    {
        path: '/login',
        element: <Login />,
    },
    {
        path: '/register',
        element: <Register />,
    },
    {
        // Magic invite-link landing — pre-filled signup from a per-invite token.
        // More specific than /invite/:username so it takes precedence.
        path: '/invite/link/:token',
        element: <InviteLinkLanding />,
    },
    {
        path: '/invite/:username',
        element: <InviteLanding />,
    },
    {
        // The app shares a bare /invite when the sharer has no username yet.
        path: '/invite',
        element: <InviteLanding />,
    },
    {
        path: '/claim-pact/:token',
        element: <ClaimPactLanding />,
    },
    {
        path: '/user/profile',
        element: <AuthRoute
            render={() => <UserProfile />}
            isAuthorized={routePropsConfig.isAuthorized({
                type: AccessCheckType.ALL,
                levels: [AccessLevels.EMAIL_VERIFIED],
            })}
            redirectPath={'/create-profile'}
        />,
    },
    {
        path: '/user/edit-profile',
        element: <AuthRoute
            render={() => <EditProfile />}
            isAuthorized={routePropsConfig.isAuthorized({
                type: AccessCheckType.ALL,
                levels: [AccessLevels.EMAIL_VERIFIED],
            })}
            redirectPath={'/create-profile'}
        />,
    },
    {
        path: '/spaces/manage',
        element: <AuthRoute
            component={ManageSpaces}
            isAuthorized={routePropsConfig.isAuthorized({
                type: AccessCheckType.ALL,
                levels: [AccessLevels.EMAIL_VERIFIED],
            })}
            redirectPath={'/create-profile'}
        />,
    },
    {
        path: '/spaces/new',
        element: <AuthRoute
            component={CreateSpace}
            isAuthorized={routePropsConfig.isAuthorized({
                type: AccessCheckType.ALL,
                levels: [AccessLevels.EMAIL_VERIFIED],
            })}
            redirectPath={'/create-profile'}
        />,
    },
    {
        path: '/spaces/:spaceId/edit',
        element: <AuthRoute
            component={EditSpace}
            isAuthorized={routePropsConfig.isAuthorized({
                type: AccessCheckType.ALL,
                levels: [AccessLevels.EMAIL_VERIFIED],
            })}
            redirectPath={'/create-profile'}
        />,
    },
    {
        path: '/explore',
        element: <AuthRoute
            component={Explore}
            isAuthorized={routePropsConfig.isAuthorized({
                type: AccessCheckType.ALL,
                levels: [AccessLevels.EMAIL_VERIFIED],
            })}
            redirectPath={'/create-profile'}
        />,
    },
    {
        path: '/posts/moments',
        element: <AuthRoute
            component={ExploreMoments}
            isAuthorized={routePropsConfig.isAuthorized({
                type: AccessCheckType.ALL,
                levels: [AccessLevels.EMAIL_VERIFIED],
            })}
            redirectPath={'/create-profile'}
        />,
    },
    {
        path: '/posts/thoughts',
        element: <AuthRoute
            component={ExploreThoughts}
            isAuthorized={routePropsConfig.isAuthorized({
                type: AccessCheckType.ALL,
                levels: [AccessLevels.EMAIL_VERIFIED],
            })}
            redirectPath={'/create-profile'}
        />,
    },
    {
        path: '/users',
        element: <AuthRoute
            component={ExplorePeople}
            isAuthorized={routePropsConfig.isAuthorized({
                type: AccessCheckType.ALL,
                levels: [AccessLevels.EMAIL_VERIFIED],
            })}
            redirectPath={'/create-profile'}
        />,
    },
    {
        path: '/bookmarks',
        element: <AuthRoute
            component={Bookmarks}
            isAuthorized={routePropsConfig.isAuthorized({
                type: AccessCheckType.ALL,
                levels: [AccessLevels.EMAIL_VERIFIED],
            })}
            redirectPath={'/create-profile'}
        />,
    },
    {
        path: '/bookmarks/lists/:listId',
        element: <AuthRoute
            component={BookmarkListDetail}
            isAuthorized={routePropsConfig.isAuthorized({
                type: AccessCheckType.ALL,
                levels: [AccessLevels.EMAIL_VERIFIED],
            })}
            redirectPath={'/create-profile'}
        />,
    },
    {
        path: '/discovered',
        element: <AuthRoute
            component={Discovered}
            isAuthorized={routePropsConfig.isAuthorized({
                type: AccessCheckType.ALL,
                levels: [AccessLevels.EMAIL_VERIFIED],
            })}
            redirectPath={'/create-profile'}
        />,
    },
    {
        path: '/user/go-mobile',
        element: <AuthRoute
            component={UnderConstruction}
            isAuthorized={routePropsConfig.isAuthorized({
                type: AccessCheckType.ALL,
                levels: [AccessLevels.EMAIL_VERIFIED],
            })}
            redirectPath={'/create-profile'}
        />,
    },
    {
        path: '/thoughts/:thoughtId',
        element: <ViewThought />,
        // TODO: Add fetchData once getThoughtDetails API supports unauthenticated access (like moments/spaces)
        // The SSR template (thoughts.hbs) and renderThoughtView are ready for when the endpoint is public
    },
    {
        path: '/moments/:momentId',
        element: <ViewMoment />,
        fetchData: (dispatch: any, params: any) => MapActions.getMomentDetails(params.momentId, {
            withMedia: true,
            withUser: true,
        })(dispatch),
    },
    {
        path: '/locations/cities',
        element: <CitiesHub />,
    },
    {
        path: '/locations/categories',
        element: <CategoriesHub />,
    },
    {
        path: '/locations',
        element: <ListSpaces />,
        fetchData: (dispatch: any, params: any, query: any = {}) => {
            const lat = parseFloat(query.lat) || DEFAULT_LATITUDE;
            const lng = parseFloat(query.lng) || DEFAULT_LONGITUDE;
            const radius = parseFloat(query.r) || 40075 * (1000 / 2);
            const searchQuery = query.q || '';
            const hasCoords = !Number.isNaN(parseFloat(query.lat)) && !Number.isNaN(parseFloat(query.lng));
            const queryParams: any = {
                itemsPerPage: DEFAULT_ITEMS_PER_PAGE,
                pageNumber: 1,
                latitude: lat,
                longitude: lng,
                filterBy: 'distance',
            };
            // Only use text search when there's a query but no geocoded coordinates
            if (searchQuery && !hasCoords) {
                queryParams.filterBy = 'notificationMsg';
                queryParams.filterOperator = 'ilike';
                queryParams.query = searchQuery;
            }
            return MapActions.listSpaces(queryParams, {
                distanceOverride: radius,
            })(dispatch);
        },
    },
    {
        // City Pulse landing page — SSR-aware, editorial + Therr-data hybrid.
        // See docs ViewCityPulse.tsx and handlers/cityPulse.ts.
        path: '/locations/city/:citySlug',
        element: <ViewCityPulse />,
        fetchData: (dispatch: any, params: any, query: any = {}) => {
            const city = Cities.CitySlugMap[params.citySlug];
            if (!city) return Promise.resolve();
            const locale = (query.locale as string) || undefined;
            return MapActions.getCityPulse(params.citySlug, locale)(dispatch);
        },
    },
    {
        // Dual-purpose: city+category (e.g. /locations/city/denver-co/restaurants)
        // or city page number (e.g. /locations/city/denver-co/2)
        path: '/locations/city/:citySlug/:categorySlug',
        element: <ListSpaces />,
        fetchData: (dispatch: any, params: any, query: any = {}) => {
            const city = Cities.CitySlugMap[params.citySlug];
            if (!city) return Promise.resolve();
            const radius = parseFloat(query.r) || 50000;
            const categoryKey = Categories.SlugToCategoryMap[params.categorySlug];
            if (categoryKey) {
                // City + category landing page
                return MapActions.listSpaces({
                    itemsPerPage: DEFAULT_ITEMS_PER_PAGE,
                    pageNumber: 1,
                    latitude: city.lat,
                    longitude: city.lng,
                    filterBy: 'distance',
                }, { category: categoryKey, distanceOverride: radius })(dispatch);
            }
            // Treat as city page number
            const pageNumber = parseInt(params.categorySlug || '1', 10);
            if (Number.isNaN(pageNumber)) return Promise.resolve();
            return MapActions.listSpaces({
                itemsPerPage: DEFAULT_ITEMS_PER_PAGE,
                pageNumber,
                latitude: city.lat,
                longitude: city.lng,
                filterBy: 'distance',
            }, { distanceOverride: radius })(dispatch);
        },
    },
    {
        path: '/locations/city/:citySlug/:categorySlug/:pageNumber',
        element: <ListSpaces />,
        fetchData: (dispatch: any, params: any, query: any = {}) => {
            const city = Cities.CitySlugMap[params.citySlug];
            if (!city) return Promise.resolve();
            const categoryKey = Categories.SlugToCategoryMap[params.categorySlug];
            if (!categoryKey) return Promise.resolve();
            const pageNumber = parseInt(params.pageNumber || '1', 10);
            if (Number.isNaN(pageNumber)) return Promise.resolve();
            const radius = parseFloat(query.r) || 50000;
            return MapActions.listSpaces({
                itemsPerPage: DEFAULT_ITEMS_PER_PAGE,
                pageNumber,
                latitude: city.lat,
                longitude: city.lng,
                filterBy: 'distance',
            }, { category: categoryKey, distanceOverride: radius })(dispatch);
        },
    },
    {
        path: '/locations/:categorySlug',
        element: <ListSpaces />,
        fetchData: (dispatch: any, params: any, query: any = {}) => {
            const lat = parseFloat(query.lat) || DEFAULT_LATITUDE;
            const lng = parseFloat(query.lng) || DEFAULT_LONGITUDE;
            const radius = parseFloat(query.r) || 40075 * (1000 / 2);
            const categoryKey = Categories.SlugToCategoryMap[params.categorySlug];
            if (categoryKey) {
                return MapActions.listSpaces({
                    itemsPerPage: DEFAULT_ITEMS_PER_PAGE,
                    pageNumber: 1,
                    latitude: lat,
                    longitude: lng,
                    filterBy: 'distance',
                }, {
                    category: categoryKey,
                    distanceOverride: radius,
                })(dispatch);
            }
            // Check if slug is a known city (e.g. /locations/chicago-il)
            const city = Cities.CitySlugMap[params.categorySlug];
            if (city) {
                const cityRadius = parseFloat(query.r) || 50000;
                return MapActions.listSpaces({
                    itemsPerPage: DEFAULT_ITEMS_PER_PAGE,
                    pageNumber: 1,
                    latitude: city.lat,
                    longitude: city.lng,
                    filterBy: 'distance',
                }, { distanceOverride: cityRadius })(dispatch);
            }
            // Treat as page number
            const pageNumber = parseInt(params.categorySlug || '1', 10);
            if (Number.isNaN(pageNumber)) return Promise.resolve();
            const searchQuery = query.q || '';
            const hasCoords = !Number.isNaN(parseFloat(query.lat)) && !Number.isNaN(parseFloat(query.lng));
            const queryParams: any = {
                itemsPerPage: DEFAULT_ITEMS_PER_PAGE,
                pageNumber,
                latitude: lat,
                longitude: lng,
                filterBy: 'distance',
            };
            if (searchQuery && !hasCoords) {
                queryParams.filterBy = 'notificationMsg';
                queryParams.filterOperator = 'ilike';
                queryParams.query = searchQuery;
            }
            return MapActions.listSpaces(queryParams, {
                distanceOverride: radius,
            })(dispatch);
        },
    },
    {
        path: '/locations/:categorySlug/:pageNumber',
        element: <ListSpaces />,
        fetchData: (dispatch: any, params: any, query: any = {}) => {
            const categoryKey = Categories.SlugToCategoryMap[params.categorySlug];
            if (!categoryKey) return Promise.resolve();
            const lat = parseFloat(query.lat) || DEFAULT_LATITUDE;
            const lng = parseFloat(query.lng) || DEFAULT_LONGITUDE;
            const radius = parseFloat(query.r) || 40075 * (1000 / 2);
            const pageNumber = parseInt(params.pageNumber || '1', 10);
            return MapActions.listSpaces({
                itemsPerPage: DEFAULT_ITEMS_PER_PAGE,
                pageNumber,
                latitude: lat,
                longitude: lng,
                filterBy: 'distance',
            }, {
                category: categoryKey,
                distanceOverride: radius,
            })(dispatch);
        },
    },
    {
        path: '/events/:eventId',
        element: <ViewEvent />,
        fetchData: (dispatch: any, params: any) => MapActions.getEventDetails(params.eventId, {
            withMedia: true,
            withUser: true,
            withRatings: true,
        })(dispatch),
    },
    {
        path: '/spaces/:spaceId',
        element: <ViewSpace />,
        fetchData: (dispatch: any, params: any) => MapActions.getSpaceDetails(params.spaceId, {
            withMedia: true,
            withUser: true,
            withRatings: true,
            withEvents: true,
        })(dispatch),
    },
    {
        path: '/spaces/:spaceId/:spaceSlug',
        element: <ViewSpace />,
        fetchData: (dispatch: any, params: any) => MapActions.getSpaceDetails(params.spaceId, {
            withMedia: true,
            withUser: true,
            withRatings: true,
            withEvents: true,
        })(dispatch),
    },
    {
        path: '/users/:userId/locations',
        element: <UserLocations />,
        fetchData: (dispatch: any, params: any) => UsersActions.get(params.userId)(dispatch),
    },
    {
        path: '/users/:userId',
        element: <ViewUser onInitMessaging={routePropsConfig.onInitMessaging} />,
        fetchData: (dispatch: any, params: any) => UsersActions.get(params.userId)(dispatch),
    },
    {
        // Public profile by username — used by user-profile QR codes.
        path: '/u/:userName',
        element: <ViewUser onInitMessaging={routePropsConfig.onInitMessaging} />,
        fetchData: (dispatch: any, params: any) => UsersActions.getByUserName(params.userName)(dispatch),
    },

    {
        path: '/guides',
        element: <GuidesIndex />,
    },
    {
        path: '/guides/city/:citySlug',
        element: <GuidesIndex filterMode="city" />,
    },
    {
        path: '/guides/category/:categorySlug',
        element: <GuidesIndex filterMode="category" />,
    },
    {
        path: '/guides/hashtag/:hashtag',
        element: <GuidesIndex filterMode="hashtag" />,
    },
    {
        path: '/guides/:slug',
        element: <Guide />,
        fetchData: (dispatch: any, params: any) => {
            const post = params.slug ? getGuide(params.slug) : null;
            if (!post || post.status !== 'published') return Promise.resolve();
            const collectIds = (sections: IPostSection[] = []): string[] => {
                const ids: string[] = [];
                sections.forEach((s) => {
                    if (s.type === 'space-list') s.items.forEach((i) => ids.push(i.spaceId));
                    if (s.type === 'walkable-route') s.stops.forEach((stop) => ids.push(stop.spaceId));
                });
                return ids;
            };
            const allIds = new Set<string>(collectIds(post.sections));
            Object.values(post.locales || {}).forEach((loc) => {
                if (loc?.sections) collectIds(loc.sections).forEach((id) => allIds.add(id));
            });
            return Promise.all(Array.from(allIds).map((spaceId) => MapActions.getSpaceDetails(spaceId as any, {
                withMedia: true,
            })(dispatch).catch(() => undefined)));
        },
    },

    {
        // Public shareable list page — SSR-rendered for SEO.
        // Data is fetched via the auth-optional
        // /user-lists/public/:ownerUserId/:listSlug endpoint and populates
        // the `activeUserList` Redux slice.
        path: '/lists/:ownerUserId/:listSlug',
        element: <PublicListView />,
        fetchData: (dispatch: any, params: any) => ContentActions.fetchPublicUserList(
            params.ownerUserId,
            params.listSlug,
        )(dispatch).catch(() => undefined),
    },

    // If no route matches, return NotFound component
    {
        path: '*',
        element: <PageNotFound />,
    },
];

export default getRoutes;
