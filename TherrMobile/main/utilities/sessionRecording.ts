import { Platform } from 'react-native';

/**
 * LogRocket session recording, on Android release builds only.
 *
 * Not on iOS: App Store guideline 2.5.14 wants explicit consent and a visible indicator
 * before an app records what someone does, and the app has neither (#3228). The iOS pod is
 * left out as well (react-native.config.js), so the module may only be required behind
 * this check.
 */
export const isSessionRecordingEnabled = (): boolean => !__DEV__ && Platform.OS === 'android';

/**
 * Whether a body may hold a credential, in which case none of it is recorded. "token" covers the
 * refresh token too: whoever holds one can sign in as the user.
 */
const hasCredentials = (body: any): boolean => /password|token|verificationCode/i.test(body?.toString() || '');

const getLogRocket = () => require('@logrocket/react-native').default;

export const startSessionRecording = () => {
    if (!isSessionRecordingEnabled()) {
        return;
    }

    getLogRocket().init('pibaqj/therr-app-mobile', {
        network: {
            requestSanitizer: request => {
                if (request.headers.authorization) {
                    request.headers.authorization = '';
                }
                if (hasCredentials(request.body)) {
                    request.body = '';
                }

                return request;
            },
            responseSanitizer: response => {
                if (hasCredentials(response.body)) {
                    response.body = '';
                }

                return response;
            },
        },
        console: {
            shouldAggregateConsoleErrors: true,
        },
        redactionTags: ['RedactionString'],
    });
};

export const identifySessionUser = (details: { id?: any; firstName?: string; lastName?: string; email?: string }) => {
    if (!isSessionRecordingEnabled() || !details.id) {
        return;
    }

    getLogRocket().identify(details.id, {
        name: `${details.firstName} ${details.lastName}`,
        email: details.email,
    });
};
