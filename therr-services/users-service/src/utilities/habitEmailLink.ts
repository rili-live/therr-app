/**
 * The button URL for a habits email (#3286).
 *
 * Retention and first-habit emails used to link to the bare app host, with no habit path, no UTM
 * and no check-in intent, so a return from email could neither land on the habit nor be counted:
 * email returned 0 of 55 lapsed users and nobody could say why. Now:
 *
 *   https://habits.therr.com/habits/<habitGoalId>?checkin=1&utm_source=email&utm_medium=<medium>&utm_campaign=<campaign>
 *
 * The app owns every habits.therr.com URL through App Links, so with the app installed this opens
 * HabitDetail (TherrMobile Layout.handleAppUniversalLinkURL). Without it, the web server sends
 * Android to Play with the UTM as the install referrer and everyone else to the web app's habit.
 *
 * Pure. Without a habit (the first-habit nudge, sent before there is one) it links to the app host
 * with the UTM only.
 */
export interface IHabitEmailLinkArgs {
    appHost: string;
    habitGoalId?: string | null;
    /** utm_medium: which family of email. */
    medium: 'retention' | 'onboarding';
    /** utm_campaign: the variant, e.g. `comeback`, `first-checkin`, `first-habit-nudge`. */
    campaign: string;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const buildHabitEmailLink = ({
    appHost, habitGoalId, medium, campaign,
}: IHabitEmailLinkArgs): string => {
    const host = appHost.replace(/\/+$/, '');
    const hasHabit = !!habitGoalId && UUID_RE.test(habitGoalId);
    const params = new URLSearchParams();
    if (hasHabit) {
        params.set('checkin', '1');
    }
    params.set('utm_source', 'email');
    params.set('utm_medium', medium);
    params.set('utm_campaign', campaign);
    return `${host}${hasHabit ? `/habits/${habitGoalId}` : '/'}?${params.toString()}`;
};
