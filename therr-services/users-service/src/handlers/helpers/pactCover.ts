import Store from '../../store';
import { addDays, getLocalDate, resolveCheckinTimeZone } from '../../utilities/dailyStreak';

/** The first day a member counts from, in their own time zone. Null: from the start of the pact. */
export const getFirstDayAsMember = (joinedAt: Date | string | null | undefined, timeZone: string): string | null => (
    joinedAt ? getLocalDate(timeZone, new Date(joinedAt)) : null
);

const maxDate = (a: string, b: string): string => (a > b ? a : b);

/**
 * The days in [from, upTo] that this person's pacts on a habit won while they were in them. Such a day
 * is not held against their own streak, also once the pact has ended or was renewed (#3832).
 *
 * The one place the check-in, the screens and the reminders read them from, so they agree. (A pact list
 * reads them for everyone at once, by the same rule: `loadLiveStreakCounts`.) Days a pact
 * won before someone joined, or while they were away and came back, are not theirs: `joinedAt` is set
 * anew on a return. A member row without one was there from the start.
 */
export const loadDaysWonAsMember = async (userId: string, habitGoalId: string, from: string, upTo: string): Promise<Set<string>> => {
    const pacts = (await Store.pacts.getCoveringByUserAndHabitGoal(userId, habitGoalId)) || [];
    // The day someone joined depends on their time zone, so it is read only when it can matter: it is
    // never later than the day after the UTC one.
    const joinedDuring = pacts.filter(({ joinedAt }) => joinedAt
        && addDays(new Date(joinedAt).toISOString().slice(0, 10), 1) > from);
    const wholeRange = pacts.filter((pact) => !joinedDuring.includes(pact)).map(({ id }) => id);
    const reads = [Store.pactStreakDays.getCreditedDatesForPacts(wholeRange, from, upTo)];

    if (joinedDuring.length) {
        const [user] = await Store.users.getUserById(userId, ['id', 'settingsTimezone']);
        const timeZone = resolveCheckinTimeZone(user?.settingsTimezone);
        joinedDuring.forEach(({ id, joinedAt }) => reads.push(Store.pactStreakDays.getCreditedDatesForPacts(
            [id],
            maxDate(from, getFirstDayAsMember(joinedAt, timeZone) as string),
            upTo,
        )));
    }

    const won = await Promise.all(reads);
    return new Set(won.flatMap((dates) => [...dates]));
};

export default loadDaysWonAsMember;
