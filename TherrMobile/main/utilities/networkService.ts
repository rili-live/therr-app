import NetInfo, { NetInfoState } from '@react-native-community/netinfo';
import { NetworkActionTypes } from 'therr-react/types';
import { notifyReconnect } from './reconnectListeners';

let unsubscribe: (() => void) | null = null;
let wasConnected: boolean | null = null;

const startNetworkListener = (dispatch: any) => {
    if (unsubscribe) return; // Already listening

    unsubscribe = NetInfo.addEventListener((state: NetInfoState) => {
        const isConnected = !!state.isConnected;
        if (isConnected && wasConnected === false) {
            // The offline check-in queue drains on this (#3282).
            notifyReconnect();
        }
        wasConnected = isConnected;
        dispatch({
            type: NetworkActionTypes.SET_NETWORK_STATUS,
            data: {
                isConnected: !!state.isConnected,
            },
        });
    });
};

const stopNetworkListener = () => {
    if (unsubscribe) {
        unsubscribe();
        unsubscribe = null;
    }
};

const checkIsConnected = async (): Promise<boolean> => {
    const state = await NetInfo.fetch();
    return !!state.isConnected;
};

export {
    startNetworkListener,
    stopNetworkListener,
    checkIsConnected,
};
