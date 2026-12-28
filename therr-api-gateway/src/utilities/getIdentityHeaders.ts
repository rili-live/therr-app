/**
 * The identity a downstream service sees. Services trust these headers as they are, so they come
 * only from what the auth middleware (`authenticate`, `authenticateOptional`, `authenticateApiKey`,
 * `authenticateUnsubscribe`) set on the request, never from the headers a client sent. On a public
 * route with no verified credential they are empty: the caller is anonymous.
 */
const getIdentityHeaders = (req: any) => ({
    'x-userid': req['x-userid'] || '',
    'x-username': req['x-username'] || '',
    'x-user-access-levels': req['x-user-access-levels'] || '',
    'x-organizations': req['x-organizations'] || '',
});

export default getIdentityHeaders;
