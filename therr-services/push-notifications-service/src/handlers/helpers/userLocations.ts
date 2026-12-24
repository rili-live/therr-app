import logSpan from 'therr-js-utilities/log-or-update-span';
import { internalRestRequest, InternalConfigHeaders } from 'therr-js-utilities/internal-rest-request';
import * as globalConfig from '../../../../../global-config';

const getUserLocations = (userId: string, headers: InternalConfigHeaders) => internalRestRequest({
    headers,
}, {
    method: 'get',
    url: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}/users-locations/${userId}`,
}).catch((err) => {
    logSpan({
        level: 'error',
        messageOrigin: 'API_SERVER',
        messages: ['Error while fetching userLocations'],
        traceArgs: {
            'error.message': err?.message,
        },
    });
});

// Locations where the user lives or is temporarily staying (home, hotel, apartment, etc.)
const getUserDwellingLocations = (userId: string, headers: InternalConfigHeaders) => internalRestRequest({
    headers,
}, {
    method: 'get',
    url: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}/users-locations/${userId}/dwellings`,
}).catch((err) => {
    logSpan({
        level: 'error',
        messageOrigin: 'API_SERVER',
        messages: ['Error while fetching userLocation dwellings'],
        traceArgs: {
            'error.message': err?.message,
        },
    });
});

const createUserLocation = (userId: string, headers: InternalConfigHeaders, userLocation: {
    latitude: number;
    longitude: number;
    /** ISO 8601. Only for a location recorded earlier; without it the visit counts as now. */
    visitedAt?: string;
    // latitudeRounded?: number;
    // longitudeRounded?: number;
    // visitCount?: number;
}) => internalRestRequest({
    headers,
}, {
    method: 'post',
    url: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}/users-locations/${userId}`,
    data: {
        latitude: userLocation.latitude,
        longitude: userLocation.longitude,
        visitedAt: userLocation.visitedAt,
    },
}).catch((err) => {
    logSpan({
        level: 'error',
        messageOrigin: 'API_SERVER',
        messages: ['Error while saving userLocations'],
        traceArgs: {
            'error.message': err?.message,
        },
    });
});

const updateUserLocation = (userLocationId: string, headers: InternalConfigHeaders, data: {
    lastPushNotificationSent: Date,
}) => internalRestRequest({
    headers,
}, {
    method: 'put',
    url: `${globalConfig[process.env.NODE_ENV].baseUsersServiceRoute}/users-locations/${userLocationId}`,
    data: {
        lastPushNotificationSent: data.lastPushNotificationSent,
    },
}).catch((err) => {
    logSpan({
        level: 'error',
        messageOrigin: 'API_SERVER',
        messages: ['Error while updating userLocation'],
        traceArgs: {
            'error.message': err?.message,
        },
    });
});

export {
    getUserLocations,
    getUserDwellingLocations,
    createUserLocation,
    updateUserLocation,
};
