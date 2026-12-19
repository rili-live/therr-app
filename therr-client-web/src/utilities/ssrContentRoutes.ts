/**
 * Public pages whose route body is rendered on the server, not only after the
 * client mounts (#3530).
 *
 * Layout withholds the route body until componentDidMount on every other path,
 * which never runs during renderToString, so those pages reach crawlers as a
 * header and nothing else. The pages listed here are the ones whose content is
 * the reason they are indexed: a space's name, address and hours, and the
 * /locations directory that links to them.
 *
 * Two rules for adding a path:
 * - Keep this a pure function of the pathname. The client's first render has
 *   to be the same as the server's, or hydrateRoot throws the markup away.
 * - Check the route's component renders under renderToString: no `window.*`
 *   or `document.*` in a constructor or render (the server stubs both as empty
 *   objects), and no lazy-loaded component (the server renders those as null,
 *   the client as a Suspense fallback).
 */
const SSR_CONTENT_PATH_PATTERNS: RegExp[] = [
    // /spaces/:spaceId and /spaces/:spaceId/:spaceSlug. Not the signed-in pages
    // that share the prefix: /spaces/manage, /spaces/new, /spaces/:spaceId/edit.
    /^\/spaces\/(?!manage$|new$)[^/]+(\/(?!edit$)[^/]+)?\/?$/,
    // /locations, its hubs, city pages and category pages.
    /^\/locations(\/[^/]+)*\/?$/,
];

const isSsrContentPath = (pathname: string): boolean => SSR_CONTENT_PATH_PATTERNS
    .some((re) => re.test(pathname || ''));

export default isSsrContentPath;
