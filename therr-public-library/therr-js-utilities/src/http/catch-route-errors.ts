import handleHttpError, { HandleHttpError } from './async-handler';

/**
 * Makes every handler on an Express 4 router (nested routers included) answer 500 when its promise
 * rejects.
 *
 * Express 4 ignores the promise a handler returns. An error thrown inside an `async` handler, but
 * outside its own `.catch`, therefore becomes an unhandled rejection, and each service exits on
 * those. One bad request then takes the whole service down until the container restarts.
 *
 * Call it once, on the root router, after all routes are registered. Handlers that catch their own
 * errors, and errors thrown synchronously (Express handles those), behave as before.
 *
 * @example
 *   app.use(API_BASE_ROUTE, catchRouteErrors(router));
 */
const catchRouteErrors = <T>(router: T, onError: HandleHttpError = handleHttpError): T => {
    const visited = new Set<any>();

    const wrapHandler = (handler: any) => (req: any, res: any, next: any) => {
        const result = handler(req, res, next);

        if (typeof result?.catch === 'function') {
            result.catch((reason: any) => {
                const err = reason instanceof Error ? reason : new Error(String(reason));

                // The caller already has an answer, so only log
                if (res.headersSent) {
                    console.error('UNCAUGHT_ROUTE_ERROR (after response):', err); // eslint-disable-line no-console
                    return;
                }

                onError({ err, res, message: 'UNCAUGHT_ROUTE:ERROR' });
            });
        }

        return result;
    };

    const wrapStack = (stack: any[]) => {
        stack.forEach((layer) => {
            // OpenTelemetry's Express instrumentation, when active, puts a plain function in front of a
            // nested router and keeps the router in `__original`.
            // eslint-disable-next-line no-underscore-dangle
            const nested = [layer.handle, layer.handle?.__original].find((handle) => Array.isArray(handle?.stack));

            if (layer.route) {
                wrapStack(layer.route.stack);
            } else if (nested) {
                if (!visited.has(nested)) {
                    visited.add(nested);
                    wrapStack(nested.stack);
                }
            } else if (layer.handle.length < 4) { // Express tells error handlers apart by their 4 arguments
                layer.handle = wrapHandler(layer.handle); // eslint-disable-line no-param-reassign
            }
        });
    };

    visited.add(router);
    wrapStack((router as any).stack);

    return router;
};

export default catchRouteErrors;
