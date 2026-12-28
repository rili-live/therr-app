import express from 'express';
import crypto from 'crypto';
import axios from 'axios';
import { createProxyMiddleware } from 'http-proxy-middleware';
import { AccessLevels } from 'therr-js-utilities/constants';
import logSpan from 'therr-js-utilities/log-or-update-span';
import * as globalConfig from '../../../../global-config';
import handleServiceRequest from '../../middleware/handleServiceRequest';
import { validate } from '../../validation';
import {
    createCheckInLimiter,
    createActivityLimiter,
    createEventLimiter,
    createMomentLimiter,
    createSpaceLimiter,
    pairingFeedbackLimiter,
    correctionsLimiterPerIpBurst,
    correctionsLimiterPerIpHour,
    correctionsLimiterPerIdentity,
    placesApiLimiter,
    geocodeApiLimiter,
} from './limitation/map';
import { createCheckInValidation, getSignedUrlValidation } from './validation';
import {
    createAreaValidation,
    updateAreaValidation,
    searchAreasValidation,
    searchMyAreasValidation,
    deleteAreasValidation,
} from './validation/areas';
import {
    createIntegratedMomentValidation,
    dynamicCreateIntegratedMomentValidation,
    getMomentDetailsValidation,
} from './validation/moments';
import {
    getSpaceDetailsValidation,
    getSpacePairingsValidation,
    updateSpaceValidation,
    submitPairingFeedbackValidation,
    submitCorrectionValidation,
    getCorrectionsSummaryValidation,
} from './validation/spaces';
import { getClientIp } from '../../utilities/clientIp';
import handleHttpError from '../../utilities/handleHttpError';
import isAmbiguousPath from '../../utilities/isAmbiguousPath';
import CacheStore from '../../store';
import authenticate from '../../middleware/authenticate';
import authenticateOptional from '../../middleware/authenticateOptional';
import authorize, { AccessCheckType } from '../../middleware/authorize';
import { createEventValidations, getEventDetailsValidation } from './validation/events';
import { createActivityValidations } from './validation/activities';

const mapsServiceRouter = express.Router();

/**
 * Moment, event and space details depend on who asks: maps-service refuses or trims private ones,
 * and adds the caller's own reaction. The cache holds one copy per area, so only signed-out callers,
 * who all get the same answer, may read it or fill it.
 */
const getSharedAreaDetails = (areaType: 'moments' | 'events' | 'spaces', areaId: string, req) => (req['x-userid']
    ? Promise.resolve(undefined)
    : CacheStore.mapsService.getAreaDetails(areaType, areaId));

const setSharedAreaDetails = (areaType: 'moments' | 'events' | 'spaces') => (response, reqBody, req) => {
    if (!req['x-userid'] && reqBody.withMedia && reqBody.withUser) {
        CacheStore.mapsService.setAreaDetails(areaType, response);
    }
};

// Media
mapsServiceRouter.post('/media/signed-urls', validate, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseMapsServiceRoute}`,
    method: 'post',
}));

// Activities
mapsServiceRouter.get('/activities/connections', createActivityLimiter, createActivityValidations, validate, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseMapsServiceRoute}`,
    method: 'get',
}));
mapsServiceRouter.post('/activities/generate', createActivityLimiter, createActivityValidations, validate, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseMapsServiceRoute}`,
    method: 'post',
}));

// Events
// Limited to prevent abuse
mapsServiceRouter.post('/events', createEventLimiter, createEventValidations, validate, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseMapsServiceRoute}`,
    method: 'post',
}));

mapsServiceRouter.put('/events/:eventId', updateAreaValidation, validate, async (req, res, next) => {
    await CacheStore.mapsService.invalidateAreaDetails('events', req.params.eventId);

    if (req.body.spaceId) {
        CacheStore.mapsService.invalidateAreaDetails('spaces', req.body.spaceId);
    }

    return next();
}, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseMapsServiceRoute}`,
    method: 'put',
}));

mapsServiceRouter.post('/events/:eventId/details', authenticateOptional, getEventDetailsValidation, validate, async (req, res, next) => {
    const eventDetails = await getSharedAreaDetails('events', req.params.eventId, req);

    if (eventDetails) {
        return res.status(200).send({ ...eventDetails, cached: true });
    }

    if (req.body.spaceId) {
        CacheStore.mapsService.invalidateAreaDetails('spaces', req.body.spaceId);
    }

    return next();
}, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseMapsServiceRoute}`,
    method: 'post',
}, setSharedAreaDetails('events')));

mapsServiceRouter.post('/events/search', authenticateOptional, searchAreasValidation, validate, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseMapsServiceRoute}`,
    method: 'post',
}));

mapsServiceRouter.post('/events/search/me', searchMyAreasValidation, validate, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseMapsServiceRoute}`,
    method: 'post',
}));

mapsServiceRouter.post('/events/search/for-space-ids', validate, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseMapsServiceRoute}`,
    method: 'post',
}));

mapsServiceRouter.get('/events/signed-url/public', getSignedUrlValidation, validate, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseMapsServiceRoute}`,
    method: 'get',
}));

mapsServiceRouter.get('/events/signed-url/private', getSignedUrlValidation, validate, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseMapsServiceRoute}`,
    method: 'get',
}));

mapsServiceRouter.delete('/events', deleteAreasValidation, validate, (req, res, next) => {
    // TODO: Invalidate spaces since events are listed on spaces
    // OR load space events from a separate endpoint
    (req.body?.ids || []).forEach((id) => {
        CacheStore.mapsService.invalidateAreaDetails('events', id);
    });

    return next();
}, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseMapsServiceRoute}`,
    method: 'delete',
}));

// Moments
// Limited to prevent abuse
// TODO: We should add backend logic to ensure user location isn't being spoofed (rapidly changing location)
mapsServiceRouter.post('/moments', createMomentLimiter, createAreaValidation, validate, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseMapsServiceRoute}`,
    method: 'post',
}));

mapsServiceRouter.post('/moments/integrated', createIntegratedMomentValidation, validate, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseMapsServiceRoute}`,
    method: 'post',
}));

mapsServiceRouter.post('/moments/integrated/dynamic', dynamicCreateIntegratedMomentValidation, validate, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseMapsServiceRoute}`,
    method: 'post',
}));

mapsServiceRouter.put('/moments/:momentId', updateAreaValidation, validate, async (req, res, next) => {
    await CacheStore.mapsService.invalidateAreaDetails('moments', req.params.momentId);

    return next();
}, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseMapsServiceRoute}`,
    method: 'put',
}));

mapsServiceRouter.get('/moments/integrated/:userId', validate, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseMapsServiceRoute}`,
    method: 'get',
}));

mapsServiceRouter.post('/moments/:momentId/details', authenticateOptional, getMomentDetailsValidation, validate, async (req, res, next) => {
    const momentDetails = await getSharedAreaDetails('moments', req.params.momentId, req);

    if (momentDetails) {
        return res.status(200).send({ ...momentDetails, cached: true });
    }

    return next();
}, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseMapsServiceRoute}`,
    method: 'post',
}, setSharedAreaDetails('moments')));

mapsServiceRouter.post('/moments/search', authenticateOptional, searchAreasValidation, validate, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseMapsServiceRoute}`,
    method: 'post',
}));

mapsServiceRouter.post('/moments/search/me', searchMyAreasValidation, validate, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseMapsServiceRoute}`,
    method: 'post',
}));

mapsServiceRouter.post('/moments/search/for-space-ids', validate, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseMapsServiceRoute}`,
    method: 'post',
}));

mapsServiceRouter.get('/moments/signed-url/public', getSignedUrlValidation, validate, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseMapsServiceRoute}`,
    method: 'get',
}));

mapsServiceRouter.get('/moments/signed-url/private', getSignedUrlValidation, validate, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseMapsServiceRoute}`,
    method: 'get',
}));

mapsServiceRouter.delete('/moments', deleteAreasValidation, validate, (req, res, next) => {
    (req.body?.ids || []).forEach((id) => {
        CacheStore.mapsService.invalidateAreaDetails('moments', id);
    });

    return next();
}, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseMapsServiceRoute}`,
    method: 'delete',
}));

// Spaces
mapsServiceRouter.post('/spaces', createSpaceLimiter, createAreaValidation, validate, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseMapsServiceRoute}`,
    method: 'post',
}));

mapsServiceRouter.put('/spaces/:spaceId', updateSpaceValidation, validate, async (req, res, next) => {
    await CacheStore.mapsService.invalidateAreaDetails('spaces', req.params.spaceId);

    return next();
}, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseMapsServiceRoute}`,
    method: 'put',
}));

// Space Pairings
mapsServiceRouter.get('/spaces/:spaceId/pairings', authenticateOptional, getSpacePairingsValidation, validate, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseMapsServiceRoute}`,
    method: 'get',
}));

mapsServiceRouter.post(
    '/spaces/:spaceId/pairings/feedback',
    pairingFeedbackLimiter,
    authenticateOptional,
    submitPairingFeedbackValidation,
    validate,
    handleServiceRequest({
        basePath: `${globalConfig[process.env.NODE_ENV].baseMapsServiceRoute}`,
        method: 'post',
    }),
);

// Space Corrections (crowdsourced business info edits)
// For anonymous submissions, compute a salted hash of the visitor's IP + x-anon-session-id
// here at the gateway, the only service that knows the visitor's address,
// and forward it as x-correction-identity-hash. Maps-service is internal-only,
// so trusting that header is safe.
const computeCorrectionIdentity = (req, res, next) => {
    if (req['x-userid']) {
        return next();
    }
    const anonSessionId = (req.headers['x-anon-session-id'] || '').toString().trim();
    if (!anonSessionId) {
        return res.status(400).send({ message: 'MISSING_ANON_SESSION_ID', statusCode: 400 });
    }
    const salt = process.env.CORRECTION_IDENTITY_SALT
        || (process.env.NODE_ENV !== 'production' ? 'dev-correction-salt' : '');
    if (!salt) {
        return res.status(500).send({ message: 'CORRECTION_CONFIG_ERROR', statusCode: 500 });
    }
    req.headers['x-correction-identity-hash'] = crypto
        .createHash('sha256')
        .update(`${salt}:${getClientIp(req)}:${anonSessionId}`)
        .digest('hex');
    return next();
};

mapsServiceRouter.post(
    '/spaces/:spaceId/corrections',
    correctionsLimiterPerIpBurst,
    correctionsLimiterPerIpHour,
    authenticateOptional,
    correctionsLimiterPerIdentity,
    submitCorrectionValidation,
    validate,
    computeCorrectionIdentity,
    handleServiceRequest({
        basePath: `${globalConfig[process.env.NODE_ENV].baseMapsServiceRoute}`,
        method: 'post',
    }, (response, reqBody) => {
        // When the maps-service auto-applies a correction, invalidate the
        // space-details cache so the new value is visible immediately.
        if (response?.status === 'applied' && reqBody) {
            // spaceId is on the URL; not available to this callback directly.
            // The maps-service echoes it via the response.
            const spaceId = response.spaceId || response.id;
            if (spaceId) {
                CacheStore.mapsService.invalidateAreaDetails('spaces', spaceId);
            }
        }
    }),
);

mapsServiceRouter.get(
    '/spaces/:spaceId/corrections/summary',
    authenticate,
    getCorrectionsSummaryValidation,
    validate,
    handleServiceRequest({
        basePath: `${globalConfig[process.env.NODE_ENV].baseMapsServiceRoute}`,
        method: 'get',
    }),
);

mapsServiceRouter.post('/spaces/:spaceId/details', authenticateOptional, getSpaceDetailsValidation, validate, async (req, res, next) => {
    const spaceDetails = await getSharedAreaDetails('spaces', req.params.spaceId, req);

    if (spaceDetails) {
        return res.status(200).send({ ...spaceDetails, cached: true });
    }

    return next();
}, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseMapsServiceRoute}`,
    method: 'post',
}, setSharedAreaDetails('spaces')));

// Public version of search
mapsServiceRouter.post('/spaces/list', searchAreasValidation, validate, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseMapsServiceRoute}`,
    method: 'post',
}));

mapsServiceRouter.post('/spaces/search', authenticateOptional, searchAreasValidation, validate, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseMapsServiceRoute}`,
    method: 'post',
}));

mapsServiceRouter.post('/spaces/search/me', searchMyAreasValidation, validate, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseMapsServiceRoute}`,
    method: 'post',
}));

mapsServiceRouter.get('/spaces/signed-url/public', getSignedUrlValidation, validate, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseMapsServiceRoute}`,
    method: 'get',
}));

mapsServiceRouter.get('/spaces/signed-url/private', getSignedUrlValidation, validate, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseMapsServiceRoute}`,
    method: 'get',
}));

mapsServiceRouter.delete('/spaces', deleteAreasValidation, validate, (req, res, next) => {
    (req.body?.ids || []).forEach((id) => {
        CacheStore.mapsService.invalidateAreaDetails('spaces', id);
    });

    return next();
}, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseMapsServiceRoute}`,
    method: 'delete',
}));

// Space Metrics
// Limited to prevent abuse
// TODO: We should add backend logic to ensure user location isn't being spoofed (rapidly changing location)
mapsServiceRouter.post('/space-metrics/check-in', createMomentLimiter, createCheckInLimiter, createCheckInValidation, validate, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseMapsServiceRoute}`,
    method: 'post',
}));
mapsServiceRouter.get('/space-metrics/:spaceId', validate, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseMapsServiceRoute}`,
    method: 'get',
}));
mapsServiceRouter.get('/space-metrics/:spaceId/engagement', validate, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseMapsServiceRoute}`,
    method: 'get',
}));

// Dashboard
mapsServiceRouter.post('/spaces/request-claim', createAreaValidation, validate, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseMapsServiceRoute}`,
    method: 'post',
}));
mapsServiceRouter.post('/spaces/request-claim/:spaceId', validate, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseMapsServiceRoute}`,
    method: 'post',
}));
mapsServiceRouter.post('/spaces/request-approve/:spaceId', validate, authorize(
    {
        type: AccessCheckType.ALL,
        levels: [
            AccessLevels.SUPER_ADMIN,
        ],
    },
), handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseMapsServiceRoute}`,
    method: 'post',
}));

// Space display requests (physical QR coasters, table tents, window clings for claimed businesses)
mapsServiceRouter.post('/space-display-requests', validate, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseMapsServiceRoute}`,
    method: 'post',
}));
mapsServiceRouter.get('/space-display-requests', validate, authorize(
    {
        type: AccessCheckType.ALL,
        levels: [
            AccessLevels.SUPER_ADMIN,
        ],
    },
), handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseMapsServiceRoute}`,
    method: 'get',
}));

// City Pulse — editorial + Therr-data aggregate used by the /locations/city/:slug SSR page.
// Public endpoint (no auth required); cached in Redis for 15 minutes per (slug, locale).
//
// Both the gateway and the maps-service handler normalize locale identically
// (exact-match against the supported set, else fall back to "en-us"), so the
// key we read from matches `response.locale` we write under.
const SUPPORTED_PULSE_LOCALES = ['en-us', 'es', 'fr-ca'];
const normalizePulseLocale = (raw: unknown): string => {
    const value = Array.isArray(raw) ? raw[0] : raw;
    const str = typeof value === 'string' ? value : '';
    return SUPPORTED_PULSE_LOCALES.includes(str) ? str : 'en-us';
};

mapsServiceRouter.get('/cities/:slug/pulse', authenticateOptional, async (req: any, res, next) => {
    const { slug } = req.params;
    const locale = normalizePulseLocale(req.query?.locale || req.headers['x-localecode']);

    const cached = await CacheStore.mapsService.getCityPulse(slug, locale);

    if (cached) {
        return res.status(200).send({ ...cached, cached: true });
    }

    return next();
}, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseMapsServiceRoute}`,
    method: 'get',
}, (response) => {
    // maps-service's response body carries a normalized `locale`. Cache under it.
    // Use a shorter TTL when wiki content is still empty (cold cache, background
    // refresh in flight) so users get the editorial layer within minutes, not
    // at the end of a full 15-minute window.
    if (response?.city?.slug && response?.locale) {
        const hasWiki = !!(response.wiki?.summary);
        const ttl = hasWiki ? 900 : 120; // 15 min normal, 2 min when wiki is still loading
        return CacheStore.mapsService.setCityPulse(
            response.city.slug,
            response.locale,
            response,
            ttl,
        );
    }
    return undefined;
}));

// External APIs - Nominatim geocoding proxy with rate limiting and caching
mapsServiceRouter.get('/geocode', geocodeApiLimiter, async (req, res) => {
    const { q } = req.query;

    if (!q || typeof q !== 'string' || !q.trim()) {
        return res.status(400).json({ message: 'Query parameter "q" is required' });
    }

    const cacheKey = crypto.createHash('sha256').update(`geocode:${q.trim().toLowerCase()}`).digest('hex');
    const cached = await CacheStore.mapsService.getGeocodingResponse(cacheKey);

    if (cached) {
        return res.status(200).json(cached);
    }

    try {
        const response = await axios.get('https://nominatim.openstreetmap.org/search', {
            params: {
                q: q.trim(),
                format: 'json',
                limit: 1,
                addressdetails: 1,
            },
            headers: {
                'User-Agent': 'Therr App (https://www.therr.com)',
            },
            timeout: 5000,
        });

        const results = response.data;

        if (!results || results.length === 0) {
            const emptyData = { results: [] };
            // Cache empty results too (shorter TTL) to avoid re-fetching gibberish queries
            CacheStore.mapsService.setGeocodingResponse(cacheKey, emptyData);
            return res.status(200).json(emptyData);
        }

        const result = results[0];
        const data = {
            results: [{
                latitude: parseFloat(result.lat),
                longitude: parseFloat(result.lon),
                displayName: result.display_name,
                boundingBox: result.boundingbox?.map(parseFloat) || [],
                type: result.type,
                class: result.class,
            }],
        };

        CacheStore.mapsService.setGeocodingResponse(cacheKey, data);

        return res.status(200).json(data);
    } catch (err) {
        logSpan({
            level: 'error',
            messageOrigin: 'API_GATEWAY_MAPS_ROUTER',
            messages: ['Geocoding proxy error'],
            traceArgs: { 'error.message': err instanceof Error ? err.message : String(err) },
        });
        return res.status(502).json({ message: 'Geocoding service unavailable' });
    }
});

// External APIs - Mapbox Search proxy with rate limiting and caching
const MAPBOX_ACCESS_TOKEN = process.env.MAPBOX_ACCESS_TOKEN || '';

mapsServiceRouter.get('/mapbox/search', placesApiLimiter, async (req, res) => {
    const {
        q, latitude, longitude, limit: resultLimit, language, sessionToken,
    } = req.query;

    if (!q || typeof q !== 'string' || !q.trim()) {
        return res.status(400).json({ message: 'Query parameter "q" is required' });
    }

    if (!MAPBOX_ACCESS_TOKEN) {
        return res.status(503).json({ message: 'Mapbox search is not configured' });
    }

    const cacheKey = crypto.createHash('sha256').update(
        `mapbox:${q.trim().toLowerCase()}:${latitude}:${longitude}:${language || 'en'}`,
    ).digest('hex');
    const cached = await CacheStore.mapsService.getPlacesResponse(cacheKey);

    if (cached) {
        return res.status(200).json(cached);
    }

    try {
        const params: Record<string, string> = {
            q: q.trim(),
            access_token: MAPBOX_ACCESS_TOKEN,
            limit: String(resultLimit || 5),
            language: String(language || 'en'),
        };

        if (latitude && longitude) {
            params.proximity = `${longitude},${latitude}`;
        }

        if (sessionToken && typeof sessionToken === 'string') {
            params.session_token = sessionToken;
        }

        const response = await axios.get('https://api.mapbox.com/search/searchbox/v1/suggest', {
            params,
            timeout: 5000,
        });

        const data = response.data;
        CacheStore.mapsService.setPlacesResponse(cacheKey, data);

        return res.status(200).json(data);
    } catch (err) {
        logSpan({
            level: 'error',
            messageOrigin: 'API_GATEWAY_MAPS_ROUTER',
            messages: ['Mapbox search proxy error'],
            traceArgs: { 'error.message': err instanceof Error ? err.message : String(err) },
        });
        return res.status(502).json({ message: 'Mapbox search service unavailable' });
    }
});

mapsServiceRouter.get('/mapbox/retrieve/:mapboxId', placesApiLimiter, async (req, res) => {
    const { mapboxId } = req.params;
    const { sessionToken } = req.query;

    if (!mapboxId) {
        return res.status(400).json({ message: 'mapboxId is required' });
    }

    if (!MAPBOX_ACCESS_TOKEN) {
        return res.status(503).json({ message: 'Mapbox search is not configured' });
    }

    const cacheKey = crypto.createHash('sha256').update(`mapbox-retrieve:${mapboxId}`).digest('hex');
    const cached = await CacheStore.mapsService.getPlacesResponse(cacheKey);

    if (cached) {
        return res.status(200).json(cached);
    }

    try {
        const params: Record<string, string> = {
            access_token: MAPBOX_ACCESS_TOKEN,
        };

        if (sessionToken && typeof sessionToken === 'string') {
            params.session_token = sessionToken;
        }

        const response = await axios.get(
            `https://api.mapbox.com/search/searchbox/v1/retrieve/${encodeURIComponent(mapboxId)}`,
            { params, timeout: 5000 },
        );

        const data = response.data;
        CacheStore.mapsService.setPlacesResponse(cacheKey, data);

        return res.status(200).json(data);
    } catch (err) {
        logSpan({
            level: 'error',
            messageOrigin: 'API_GATEWAY_MAPS_ROUTER',
            messages: ['Mapbox retrieve proxy error'],
            traceArgs: { 'error.message': err instanceof Error ? err.message : String(err) },
        });
        return res.status(502).json({ message: 'Mapbox retrieve service unavailable' });
    }
});

// The proxy below forwards the path itself, so it needs the check handleServiceRequest makes
mapsServiceRouter.use('/place', (req, res, next) => (isAmbiguousPath(req.url)
    ? handleHttpError({ res, message: 'Invalid request path', statusCode: 400 })
    : next()));

// External APIs - Google Places proxy with rate limiting and caching
mapsServiceRouter.get('/place/*', placesApiLimiter, async (req, res, next) => {
    // Cache GET requests (autocomplete, details) using query string as key
    const cacheKey = crypto.createHash('sha256').update(`${req.path}:${JSON.stringify(req.query)}`).digest('hex');
    const cached = await CacheStore.mapsService.getPlacesResponse(cacheKey);

    if (cached) {
        return res.status(200).json(cached);
    }

    // Store cache key on request for the proxy response handler
    (req as any).placesCacheKey = cacheKey;
    return next();
});

mapsServiceRouter.use('/place', createProxyMiddleware({
    target: 'https://maps.googleapis.com',
    pathRewrite: (path) => `${path.replace('/v1/maps-service/place', '/maps/api/place')}&key=${process.env.GOOGLE_MAPS_PLACES_SERVER_SIDE_API_KEY}`,
    changeOrigin: true,
    proxyTimeout: 10000, // 10s timeout to prevent hanging requests
    selfHandleResponse: true,
    onProxyRes: (proxyRes, req, res) => {
        let body = '';
        proxyRes.on('data', (chunk) => { body += chunk; });
        proxyRes.on('error', () => {
            if (!res.headersSent) {
                res.status(502).json({ message: 'Upstream connection error' });
            }
        });
        proxyRes.on('end', () => {
            const statusCode = proxyRes.statusCode || 500;
            res.status(statusCode);
            Object.keys(proxyRes.headers).forEach((key) => {
                if (proxyRes.headers[key]) {
                    res.setHeader(key, proxyRes.headers[key] as string);
                }
            });

            // Cache successful GET responses
            if (statusCode === 200 && req.method === 'GET' && (req as any).placesCacheKey) {
                try {
                    const parsed = JSON.parse(body);
                    CacheStore.mapsService.setPlacesResponse((req as any).placesCacheKey, parsed);
                } catch (e) {
                    // Non-JSON response, skip caching
                }
            }

            res.end(body);
        });
    },
}));

export default mapsServiceRouter;
