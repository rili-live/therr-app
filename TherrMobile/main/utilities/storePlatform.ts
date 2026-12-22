import { Platform } from 'react-native';

/**
 * Whether this platform has a store the app can sell through. Android only for now:
 * iOS purchases would need StoreKit and a server that can verify them (#3223).
 *
 * The offers' `isStoreConfigured` cannot answer this. It says the *server* holds Google
 * Play credentials, so it is true for an iPhone too. Every upgrade entry point has to ask
 * both, or it opens a paywall with nothing to buy.
 *
 * Kept out of `habitsBilling` so the pure offer helpers can use it without pulling in the
 * billing module.
 */
export const isStorePlatform = (): boolean => Platform.OS === 'android';

export default isStorePlatform;
