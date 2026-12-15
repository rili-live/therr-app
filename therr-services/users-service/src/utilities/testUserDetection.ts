import normalizeEmail from 'normalize-email';

/**
 * Whether a new signup is a test account rather than a real user, for `main.users."isTestUser"`.
 *
 * A **label for reports**, nothing more: it changes no behaviour. It is not
 * `AccessLevels.TEST_ACCOUNT`, which sandboxes an account (private posts, no leaderboard, a
 * separate open-pact pool, content purge) and is granted only from TEST_ACCOUNT_EMAILS by
 * `testAccountCleanupWorker`. A Play closed tester is a real person who should still pair with
 * real users, so the two stay separate. See docs/TEST_ACCOUNTS.md.
 *
 * A signup is a test user when any of these holds:
 *   - the app reported a Firebase Test Lab device (`isTestDevice`), which is what Google Play's
 *     pre-launch report runs on. Client-reported and unverifiable, which is fine for a label
 *     that grants and withholds nothing.
 *   - the email is on Test Lab's own Google account domain, which its devices sign in with.
 *   - the email is on PLAY_CLOSED_TESTER_EMAILS (comma-separated), the Play closed-testing
 *     track's tester list.
 */

export const TEST_LAB_EMAIL_DOMAIN = '@cloudtestlabaccounts.com';

export type TestUserReason = 'testDevice' | 'testLabEmail' | 'closedTesterEmail';

// normalize-email lowercases and, for gmail, drops dots and +tags: the same form signup stores,
// so a tester listed as First.Last@gmail.com matches a signup typed as firstlast@gmail.com.
const safeNormalizeEmail = (email?: string): string => {
    if (!email || typeof email !== 'string') {
        return '';
    }
    try {
        return normalizeEmail(email.trim());
    } catch {
        return email.trim().toLowerCase();
    }
};

export const getClosedTesterEmails = (env: { [key: string]: string | undefined } = process.env): Set<string> => new Set(
    (env.PLAY_CLOSED_TESTER_EMAILS || '')
        .split(',')
        .map((email) => safeNormalizeEmail(email))
        .filter((email) => !!email),
);

/**
 * The first reason this signup counts as a test user, or undefined for a real user. Never
 * throws: a malformed env var or email reads as "not a test user", because a label must never
 * cost a registration.
 */
export const getTestUserReason = (
    signup: { email?: string; isTestDevice?: unknown },
    env: { [key: string]: string | undefined } = process.env,
): TestUserReason | undefined => {
    // Strictly boolean true: the gateway validates it as a boolean, and a stray "false" string
    // reaching here directly must not label a real user.
    if (signup.isTestDevice === true) {
        return 'testDevice';
    }

    const email = safeNormalizeEmail(signup.email);
    if (!email) {
        return undefined;
    }
    if (email.endsWith(TEST_LAB_EMAIL_DOMAIN)) {
        return 'testLabEmail';
    }
    if (getClosedTesterEmails(env).has(email)) {
        return 'closedTesterEmail';
    }

    return undefined;
};

export const isTestUserSignup = (
    signup: { email?: string; isTestDevice?: unknown },
    env: { [key: string]: string | undefined } = process.env,
): boolean => !!getTestUserReason(signup, env);
