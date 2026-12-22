import axios, { AxiosRequestConfig } from 'axios';
import { internalRestRequest, IInternalConfig } from 'therr-js-utilities/internal-rest-request';
import { Socket } from 'socket.io';

interface IDecodedUserToken {
    id: string,
    userName: string,
    email: string,
    phoneNumber: string,
    isSSO: boolean,
    accessLevels?: string[],
    iat: number,
    exp: number,
    locale: string;
}

export default (
    internalConfig: IInternalConfig,
    config: AxiosRequestConfig,
    socket: Socket,
    decodedAuthenticationToken: IDecodedUserToken,
) => internalRestRequest({
    headers: {
        ...internalConfig.headers,
        authorization: `Bearer ${(socket.handshake.query as any).token}`,
        'x-userid': decodedAuthenticationToken.id || '',
        // From the verified token, the same way the gateway forwards it. Downstream services read it to
        // recognize a store-review / QA account (`isTestAccount`), whose likes, messages and connection
        // replies must not notify a real user (docs/TEST_ACCOUNTS.md, #3073).
        'x-user-access-levels': JSON.stringify(decodedAuthenticationToken.accessLevels || []),
        'x-localecode': (socket.handshake.query as any).localeCode || decodedAuthenticationToken.locale || 'en-us',
    },
}, {
    ...config,
});
