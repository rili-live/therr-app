import AsyncStorage from '@react-native-async-storage/async-storage';
import { MMKV } from 'react-native-mmkv';

// Keys that contain sensitive data and should use secure storage when available.
// `therrKnownProfiles` holds no credentials, but it does hold contact info for every account
// that has signed in on this device, so it gets the same protection.
const SECURE_KEYS = ['therrRefreshToken', 'therrUser', 'therrKnownProfiles'];

let Keychain: any = null;

try {
    Keychain = require('react-native-keychain');
} catch {
    // react-native-keychain not installed, fall back to MMKV
}

const KEYCHAIN_SERVICE = 'therr-secure-storage';
const MIGRATION_FLAG = 'therr_secure_migration_v1';
const MMKV_MIGRATION_FLAG = 'therr_mmkv_migration_v1';
const MMKV_NON_SECURE_KEYS = ['therrSession', 'therrUserSettings'];

const mmkv = new MMKV({ id: 'therr-storage' });

// Options applied to every secure Keychain write.
//  - `service` namespaces our entries (iOS Keychain Services / Android Keystore).
//  - `accessible = AFTER_FIRST_UNLOCK` keeps tokens readable after a device
//    reboot once the user has unlocked once, including background / cold
//    launches (e.g. waking from a push). The library default (WHEN_UNLOCKED)
//    makes reads fail when the device is locked, which surfaces as a spurious
//    logout because the refresh token can't be read.
const getSecureWriteOptions = () => {
    const options: any = { service: KEYCHAIN_SERVICE };
    const accessible = Keychain?.ACCESSIBLE?.AFTER_FIRST_UNLOCK;
    if (accessible) {
        options.accessible = accessible;
    }
    return options;
};

const REFRESH_TOKEN_KEY = 'therrRefreshToken';
let refreshTokenVersion = 0;

const SecureStorage = {
    /**
     * Goes up whenever the refresh token is stored or removed: a sign-in, a logout, a password change.
     * It changes when the call is made, not when the Keychain is done, so work that waited for something
     * can tell whether the session it started in has ended, without reading the Keychain (#3701).
     */
    getRefreshTokenVersion: () => refreshTokenVersion,

    setItem: async (key: string, value: string): Promise<void> => {
        // Never persist an empty/undefined secret over a (possibly valid)
        // existing one — that would strand the session. Callers must explicitly
        // clear via removeItem/multiRemove instead.
        if (SECURE_KEYS.includes(key) && (value === undefined || value === null || value === '')) {
            return;
        }
        if (key === REFRESH_TOKEN_KEY) {
            refreshTokenVersion += 1;
        }
        if (Keychain && SECURE_KEYS.includes(key)) {
            try {
                await Keychain.setInternetCredentials(
                    key,
                    key,
                    value,
                    getSecureWriteOptions(),
                );
                return;
            } catch {
                // Fall through to MMKV
            }
        }
        mmkv.set(key, value);
    },

    getItem: async (key: string): Promise<string | null> => {
        if (Keychain && SECURE_KEYS.includes(key)) {
            try {
                const credentials = await Keychain.getInternetCredentials(key, { service: KEYCHAIN_SERVICE });
                if (credentials) {
                    return credentials.password;
                }
                // Keychain returned nothing — fall through to MMKV / AsyncStorage
                // (handles pre-migration data)
            } catch {
                // Fall through to MMKV / AsyncStorage
            }
        }
        const mmkvValue = mmkv.getString(key);
        if (mmkvValue !== undefined) {
            return mmkvValue;
        }
        // Pre-MMKV-migration fallback: legacy data may still live in AsyncStorage.
        // Kept for one release to tolerate downgrades and stragglers that haven't
        // executed migrateAsyncStorageToMMKV yet. Safe to remove in a follow-up PR.
        return AsyncStorage.getItem(key);
    },

    removeItem: async (key: string): Promise<void> => {
        if (key === REFRESH_TOKEN_KEY) {
            refreshTokenVersion += 1;
        }
        if (Keychain && SECURE_KEYS.includes(key)) {
            try {
                await Keychain.resetInternetCredentials({ server: key });
            } catch {
                // Continue to also clean MMKV / AsyncStorage
            }
        }
        mmkv.delete(key);
        // Also clean legacy AsyncStorage copy to avoid stale reads in mixed-state installs.
        await AsyncStorage.removeItem(key);
    },

    multiRemove: async (keys: string[]): Promise<void> => {
        if (keys.includes(REFRESH_TOKEN_KEY)) {
            refreshTokenVersion += 1;
        }
        const secureKeys = keys.filter((k) => SECURE_KEYS.includes(k));

        if (Keychain && secureKeys.length > 0) {
            await Promise.all(
                secureKeys.map((key) => Keychain.resetInternetCredentials({ server: key }).catch(() => {})),
            );
        }

        keys.forEach((k) => mmkv.delete(k));
        // Also clean legacy AsyncStorage copies (covers both secure and non-secure keys).
        await AsyncStorage.multiRemove(keys);
    },

    // One-shot copy of non-secure keys from AsyncStorage to MMKV. Runs once per
    // install (gated by MMKV_MIGRATION_FLAG). Legacy AsyncStorage data is NOT
    // deleted here so users can downgrade safely; a follow-up release will
    // clean it up and drop the AsyncStorage dependency.
    migrateAsyncStorageToMMKV: async (): Promise<void> => {
        try {
            if (mmkv.getString(MMKV_MIGRATION_FLAG)) return;

            for (const key of MMKV_NON_SECURE_KEYS) {
                try {
                    const value = await AsyncStorage.getItem(key);
                    if (value) {
                        mmkv.set(key, value);
                    }
                } catch {
                    // Per-key migration failed; the flag is still set below so we
                    // don't block startup. Missing data will surface as a re-login
                    // or settings reset at worst — not a crash.
                }
            }

            // Forward the Keychain-migration flag so migrateToSecureStorage doesn't
            // re-run after AsyncStorage is eventually removed.
            try {
                const secureFlag = await AsyncStorage.getItem(MIGRATION_FLAG);
                if (secureFlag) {
                    mmkv.set(MIGRATION_FLAG, secureFlag);
                }
            } catch {
                // Non-fatal; migrateToSecureStorage will re-check AsyncStorage this run
            }

            mmkv.set(MMKV_MIGRATION_FLAG, '1');
        } catch {
            // Migration check failed; will retry on next launch
        }
    },

    // Migrates existing tokens from AsyncStorage to Keychain (runs once per install)
    migrateToSecureStorage: async (): Promise<void> => {
        if (!Keychain) return;

        try {
            // Check MMKV first, then AsyncStorage (supports installs before and after
            // migrateAsyncStorageToMMKV has forwarded the flag).
            const alreadyMigrated = mmkv.getString(MIGRATION_FLAG)
                || (await AsyncStorage.getItem(MIGRATION_FLAG));
            if (alreadyMigrated) return;

            for (const key of SECURE_KEYS) {
                try {
                    const value = await AsyncStorage.getItem(key);
                    if (value) {
                        await Keychain.setInternetCredentials(
                            key,
                            key,
                            value,
                            getSecureWriteOptions(),
                        );
                    }
                } catch {
                    // Migration failed for this key; getItem fallback will still find it in AsyncStorage
                }
            }

            mmkv.set(MIGRATION_FLAG, '1');
            await AsyncStorage.setItem(MIGRATION_FLAG, '1');
        } catch {
            // Migration check failed; will retry on next launch
        }
    },
};

export default SecureStorage;
