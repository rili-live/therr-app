import { isRunningInFirebaseTestLab } from './analyticsCollection';

/**
 * Adds `isTestDevice: true` to a registration request sent from a Firebase Test Lab device
 * (Google Play's pre-launch report; Android setting `firebase.test.lab = "true"`). users-service
 * uses it to label the account `isTestUser` so reports can tell these signups apart from real
 * users. A label only: it changes nothing about the account. See docs/TEST_ACCOUNTS.md.
 *
 * On an ordinary device the request is returned unchanged rather than carrying `false`, so a
 * real user's signup is byte-for-byte what it was before. Never throws:
 * `isRunningInFirebaseTestLab` already reads a missing native module as "not Test Lab".
 */
export const withTestDeviceFlag = <T extends object>(
    registration: T,
    isTestDevice: boolean = isRunningInFirebaseTestLab(),
): T & { isTestDevice?: true } => (isTestDevice ? { ...registration, isTestDevice: true } : registration);
