import * as bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import { v4 as uuidv4 } from 'uuid';
import { JWT_ISSUER, JWT_AUDIENCE } from 'therr-js-utilities/constants';
import config from '../config';

const saltRounds = 12;

export const hashPassword = (password: string) => bcrypt.hash(password, saltRounds);

/**
 * The session generation a token was minted at (`tv` claim), or of a user row (`tokenVersion`).
 *
 * A password change bumps `main.users."tokenVersion"`, and any token minted at an older version is
 * refused: at refresh by `handlers/auth.ts`, and per request by the gateway's `authenticate`
 * middleware, which reads the claim under the same name. Tokens and rows that predate the column
 * have none, and count as 0.
 */
export const TOKEN_VERSION_CLAIM = 'tv';
export const getTokenVersion = (value?: number | string | null) => Number(value) || 0;

/**
 * Per-device logout (#3378). Every refresh token is stamped `trk`, which tells the api-gateway it
 * records this token in Redis at mint, so a stamped token whose key is gone was revoked. The id
 * token minted beside it carries that refresh token's `jti` as `rjti`, so logging out revokes the
 * logged-out device's refresh token and no other. Tokens without these claims predate them and
 * keep the old behaviour until they age out.
 */
export const REFRESH_TRACKED_CLAIM = 'trk';
export const REFRESH_JTI_CLAIM = 'rjti';

export const createUserToken = (user: any, userOrgs: any[], rememberMe?: boolean, brand?: string, refreshJti?: string) => {
    const {
        id,
        userName,
        email,
        phoneNumber,
        integrations,
        isBlocked,
        isSSO,
        accessLevels,
        tokenVersion,
    } = user;
    const mappedUserOrgs = userOrgs
        .filter((o) => o.inviteStatus === 'accepted' && o.isEnabled)
        .reduce((acc, cur) => {
            acc[cur.organizationId] = cur.accessLevels;
            return acc;
        }, {});
    const jti = uuidv4();

    // brand is omitted when undefined so legacy callers and pre-multi-app tokens already
    // in the wild keep their existing payload shape. Gateway treats a missing claim as
    // legacy / cross-brand-allowed.
    const payload: Record<string, any> = {
        jti,
        id,
        userName,
        email,
        phoneNumber,
        isBlocked,
        integrations,
        isSSO: isSSO || false,
        accessLevels,
        organizations: mappedUserOrgs,
        [TOKEN_VERSION_CLAIM]: getTokenVersion(tokenVersion),
    };
    if (brand) {
        payload.brand = brand;
    }
    if (refreshJti) {
        payload[REFRESH_JTI_CLAIM] = refreshJti;
    }

    // Standard registered claims (iss/aud/sub/nbf) are added via sign options.
    // `jti` and `id` stay in the payload for backward compatibility — existing
    // consumers read `decoded.id`, and `sub` is added alongside (not instead) so
    // nothing that reads `id` breaks.
    return jwt.sign(
        payload,
        config.jwtSecret,
        {
            algorithm: 'HS256',
            expiresIn: rememberMe ? '7d' : '1d',
            issuer: JWT_ISSUER,
            audience: JWT_AUDIENCE,
            subject: String(id),
            notBefore: 0,
        },
    );
};

/**
 * `tokenVersion` is the user row's `tokenVersion`. Pass it from the same row the id token was
 * minted from: a refresh token minted below the row's version is refused at its first refresh.
 */
export const createRefreshToken = (userId: string, rememberMe?: boolean, brand?: string, tokenVersion?: number | null) => {
    const jti = uuidv4();

    const payload: Record<string, any> = {
        jti,
        id: userId,
        type: 'refresh',
        [TOKEN_VERSION_CLAIM]: getTokenVersion(tokenVersion),
        [REFRESH_TRACKED_CLAIM]: 1,
    };
    if (brand) {
        payload.brand = brand;
    }

    const token = jwt.sign(
        payload,
        config.jwtSecret,
        {
            algorithm: 'HS256',
            expiresIn: rememberMe ? '90d' : '30d',
            issuer: JWT_ISSUER,
            audience: JWT_AUDIENCE,
            subject: String(userId),
            notBefore: 0,
        },
    );

    return {
        token, jti, brand,
    };
};

export const createUserEmailToken = (user: { id: string, email: string }) => {
    const {
        id,
        email,
    } = user;

    // Sign the JWT
    return jwt.sign(
        {
            id,
            email,
        },
        config.jwtEmailSecret,
        {
            algorithm: 'HS256',
            expiresIn: '24h',
        },
    );
};
