import jwt from 'jsonwebtoken';
import unless from 'express-unless';
import { hasValidStandardClaims } from 'therr-js-utilities/constants';
import { getClientIp } from '../utilities/clientIp';
import handleHttpError from '../utilities/handleHttpError';
import isBlacklisted from '../utilities/isBlacklisted';
import { isTokenRevoked } from '../store/redisClient';
import authenticateApiKey from './authenticateApiKey';

const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET) {
    throw new Error('api-gateway: JWT_SECRET environment variable is required');
}

const verifyJwt = (token: string, secret: string): Promise<any> => new Promise((resolve, reject) => {
    jwt.verify(token, secret, (err, decoded) => {
        if (err) {
            return reject(err);
        }
        return resolve(decoded);
    });
});

const authenticate = async (req, res, next) => {
    try {
        // Support API key authentication via x-api-key header
        if (req.headers['x-api-key']) {
            return authenticateApiKey(req, res, next);
        }

        if (req.headers.authorization?.split(' ')[0] === 'Bearer') {
            const decoded = await verifyJwt(req.headers.authorization.split(' ')[1], JWT_SECRET);

            // Revoked by a server-side logout, or minted before the user's last password change.
            // 401, like an expired token: clients try a refresh, which users-service refuses for
            // the same reason, and then sign out.
            if (await isTokenRevoked(decoded)) {
                return handleHttpError({
                    res,
                    message: 'Token has been revoked',
                    statusCode: 401,
                });
            }

            // Validate standard registered claims (iss/aud). Backward-compatible:
            // legacy tokens that predate claims-hardening carry no iss/aud and are
            // allowed through; a token that carries a MISMATCHED claim is rejected
            // (signals a forged/foreign token).
            if (!hasValidStandardClaims(decoded)) {
                return handleHttpError({
                    res,
                    message: "Invalid 'authorization.' Token issuer or audience is invalid.",
                    statusCode: 401,
                });
            }

            if (isBlacklisted(getClientIp(req))
            || (decoded && decoded.isBlocked && decoded.isBlocked === true && !req.path.includes('users-service/auth/logout'))) {
                return handleHttpError({
                    res,
                    message: "Invalid 'authorization.' User is blocked.",
                    statusCode: 403,
                });
            }

            // Multi-app brand binding. New JWTs carry a `brand` claim; reject requests where the
            // client's x-brand-variation header doesn't match (or is absent — legitimate niche
            // clients always set it via their axios interceptor). Without the missing-header
            // case, an attacker could simply strip x-brand-variation to bypass enforcement.
            // Legacy tokens (no claim) stay exempt so existing sessions keep working until they
            // refresh into branded tokens. Logout is exempt so users in a confused state can
            // always sign out.
            if (decoded?.brand && !req.path.includes('users-service/auth/logout')) {
                const requestBrand = req.headers['x-brand-variation'];
                if (!requestBrand || requestBrand !== decoded.brand) {
                    return handleHttpError({
                        res,
                        message: "Invalid 'authorization.' Token brand does not match request brand.",
                        statusCode: 401,
                    });
                }
            }

            req['x-userid'] = decoded.id;
            req['x-username'] = decoded.userName;
            req['x-user-access-levels'] = decoded.accessLevels ? JSON.stringify(decoded.accessLevels) : '[]';
            req['x-organizations'] = decoded.organizations ? JSON.stringify(decoded.organizations) : '{}';

            return next();
        }

        return handleHttpError({
            res,
            message: "Invalid 'authorization' header provided",
            statusCode: 401,
        });
    } catch (err: any) {
        if (err.name === 'TokenExpiredError') {
            return handleHttpError({
                res,
                err,
                message: err.message,
                statusCode: 401,
            });
        }
        if (err.name === 'JsonWebTokenError') {
            return handleHttpError({
                res,
                err,
                message: err.message,
                statusCode: 403,
            });
        }

        return handleHttpError({ err, res, message: 'SQL:AUTH_ROUTES:ERROR' });
    }
};

authenticate.unless = unless;

export default authenticate;
