import qs from 'qs';

/**
 * A habits.therr.com/habits/<habitGoalId> link, as retention emails send it (#3286):
 * `?checkin=1&utm_source=email&utm_medium=retention&utm_campaign=<variant>`.
 *
 * Host-anchored, so a Therr path that happens to contain "habits/" never matches. Pure, so the
 * routing decision in Layout.handleAppUniversalLinkURL is testable without mounting Layout.
 */
export interface IHabitDeepLink {
    habitGoalId: string;
    highlightCheckin: boolean;
    utm: { source?: string; medium?: string; campaign?: string };
}

const HABIT_LINK_RE = /habits\.therr\.com\/habits\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:[/?#]|$)/i;

const asString = (value: unknown): string | undefined => (typeof value === 'string' && value ? value : undefined);

export const parseHabitDeepLink = (url?: string | null): IHabitDeepLink | null => {
    if (!url) {
        return null;
    }
    const match = url.match(HABIT_LINK_RE);
    if (!match) {
        return null;
    }
    const query = qs.parse(url.split('?')[1]?.split('#')[0] || '');
    return {
        habitGoalId: match[1],
        highlightCheckin: query.checkin === '1' || query.checkin === 'true',
        utm: {
            source: asString(query.utm_source),
            medium: asString(query.utm_medium),
            campaign: asString(query.utm_campaign),
        },
    };
};
