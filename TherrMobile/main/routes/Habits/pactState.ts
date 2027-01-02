import {
    IHabitCheckin, IHabitGoal, IPact, IPactMember, IUserHabit,
} from 'therr-react/types';
import { getOpenPause } from './habitPause';
import { getHabitRisk } from './habitRisk';

/**
 * A habit goal paired with the state of the pact(s) it belongs to. A goal is
 * only checkin-able once one of its pacts is live; while every pact is still
 * awaiting an invitee, the habit is listed separately as pending.
 *
 * Kept free of react-native imports so it stays unit-testable without the
 * native module graph the dashboard route pulls in.
 */
export interface IHabitWithPactState {
    goal: IHabitGoal;
    partnerNames: string[];
    awaitingPartnerNames: string[];
    /**
     * The tracking row for this goal, when one is loaded. Carries the id the
     * archive / continue-solo actions address and the `status` the archived
     * filter reads. Undefined when the user-habit list has not loaded yet — the
     * card then renders read-only, without the two decision buttons.
     */
    userHabit?: IUserHabit;
}

const getMemberDisplayName = (member: IPactMember): string => {
    const fullName = `${member.firstName || ''} ${member.lastName || ''}`.trim();
    return fullName || member.userName || '';
};

/**
 * A pact must keep at least this many members to remain a pact. Mirrors
 * `MIN_PACT_MEMBERS` in users-service (`utilities/pactStreak.ts`), which is the authority —
 * the server re-checks removal and 409s one that would drop below it, so a drift here only
 * shows the wrong affordance rather than corrupting anything.
 */
export const MIN_PACT_MEMBERS = 2;

/**
 * Whether the current user may add or remove members on this pact: only the creator, and only
 * while the pact is still live (pending or active) and not a finished cycle awaiting re-commit.
 *
 * Also requires the server-derived `activeMemberCount`, which only a users-service that has the
 * member add/remove routes hydrates. The mobile release and the backend release ship on
 * independent pipelines, so an app that offered "add members" against an older service would
 * 404 at the gateway on every tap; hiding the affordance until the field appears is the safe
 * direction, the same one `canRemovePactMember` takes.
 */
export const canManagePactMembers = (
    pact: { creatorUserId?: string; status?: string; activeMemberCount?: number } | null | undefined,
    currentUserId?: string,
): boolean => {
    if (!pact || !currentUserId || pact.creatorUserId !== currentUserId) {
        return false;
    }
    if (typeof pact.activeMemberCount !== 'number') {
        return false;
    }
    if (isPactRenewable(pact)) {
        return false;
    }
    return pact.status === 'active' || pact.status === 'pending';
};

/**
 * Ids of everyone still on the pact — active members and open invites. These are the people
 * the add-members picker must not offer: the server drops them from the request (a `left` or
 * `removed` member may be re-invited, an active or pending one may not), so offering them
 * would either 400 with nothing else selected or make the "invited N" toast overcount.
 */
export const getNonTerminalPactMemberIds = (
    pact: { members?: Array<{ userId?: string; status?: string }> } | null | undefined,
): string[] => (pact?.members || [])
    .filter((m) => !!m?.userId && (m.status === 'active' || m.status === 'pending'))
    .map((m) => m.userId as string);

/**
 * Whether a specific member may be removed by the creator right now.
 *
 * A pending invite is always removable (rescinding it never touches the active group). An
 * active member is removable only while more than the minimum would remain — otherwise the
 * last remaining member takes the continue-solo path instead. Uses the server-derived
 * `activeMemberCount`; when it is absent (older service) an active member is treated as not
 * removable, the safe direction, since the floor cannot be verified client-side.
 */
export const canRemovePactMember = (
    pact: { activeMemberCount?: number } | null | undefined,
    member: { role?: string; status?: string } | null | undefined,
): boolean => {
    if (!pact || !member || member.role !== 'partner') {
        return false;
    }
    if (member.status === 'pending') {
        return true;
    }
    if (member.status !== 'active') {
        return false;
    }
    return typeof pact.activeMemberCount === 'number'
        && pact.activeMemberCount - 1 >= MIN_PACT_MEMBERS;
};

/**
 * Who the current user can hand this pact to: its other active members, the most recently active
 * first. Empty for anyone but the host, and for a pact that is not running.
 *
 * Goes by `daysSinceActive`, which only a users-service that can hand a pact over sends. Against an
 * older one the action would 404, so it is not offered.
 */
export const getHandOverCandidates = (pact: IPact | null | undefined, currentUserId?: string): IPactMember[] => {
    if (!pact || !currentUserId || pact.creatorUserId !== currentUserId || pact.status !== 'active' || isPactRenewable(pact)) {
        return [];
    }
    return (pact.members || [])
        .filter((member) => member.userId !== currentUserId
            && member.status === 'active'
            && typeof member.daysSinceActive === 'number')
        .sort((a, b) => (a.daysSinceActive as number) - (b.daysSinceActive as number));
};

/** Still in the pact or still invited. Someone who declined, left or was removed keeps a closed row on it. */
export const isOpenPactMember = (member: { status?: string }): boolean => member.status === 'pending' || member.status === 'active';

/**
 * Names of everyone but the current user who is a partner on the given pacts or invited to them,
 * optionally narrowed to a single membership status.
 */
export const getPartnerNames = (
    pacts: IPact[],
    currentUserId?: string,
    memberStatus?: string,
): string[] => pacts.reduce((acc: string[], pact: IPact) => {
    (pact.members || []).forEach((member: IPactMember) => {
        if (member.userId === currentUserId || member.role !== 'partner') {
            return;
        }
        if (memberStatus ? member.status !== memberStatus : !isOpenPactMember(member)) {
            return;
        }
        const name = getMemberDisplayName(member);
        if (name && !acc.includes(name)) {
            acc.push(name);
        }
    });
    return acc;
}, []);

/**
 * Has this user sent a pact invite that is still waiting on the invitee?
 *
 * This is what releases the onboarding gate alongside an active pact. Gating
 * purely on acceptance made the user's own progress depend on someone else's
 * action: a friend who installed the app a week later — or never — left the
 * inviter parked on the overlay indefinitely with nothing they could do.
 *
 * Reads `pacts` (everything the user is party to) rather than `pendingInvites`,
 * which holds invitations *received*. The predicate is creator-side on purpose:
 * being invited by someone else is not evidence that this user did the inviting.
 */
export const hasSentPactInvite = (
    pacts: IPact[],
    currentUserId?: string,
): boolean => (pacts || []).some(
    (pact) => pact.status === 'pending' && !!currentUserId && pact.creatorUserId === currentUserId,
);

/**
 * Has this user actually started tracking a habit?
 *
 * The third condition that releases the onboarding overlay, and the one that
 * has to distinguish a habit from the *intent* to have one. The create-habit
 * wizard writes the habit goal first and only then makes the call that begins
 * tracking it, so any failure in between — the free-tier cap answering 402, the
 * solo threshold answering 403, a dropped connection — leaves a goal behind
 * with nothing tracking it. Counting goals therefore lifted this overlay for a
 * user holding nothing, dropping them on a dashboard with no habits and no
 * onboarding to explain it.
 *
 * `activeHabitCount` is the server's own count of habits being tracked, and it
 * covers both routes into one: joining or creating a pact calls
 * `userHabits.getOrCreate` the same as the solo path does, so a user whose only
 * pact has since completed still counts here.
 *
 * `trackedHabitCount` is the locally held list, checked first because the
 * server count is only as fresh as the last dashboard refresh. Starting a habit
 * navigates straight here, and `CREATE_USER_HABIT` lands in the store well
 * before the refetch it races — without this the overlay flashed back at the
 * user in the moment they had just succeeded. It is a within-session list that
 * starts empty and is only ever added to by a confirmed start, so it can raise
 * this answer but never staleley hold it true across a launch.
 *
 * Falls back to the goal count while eligibility has not loaded. There is no
 * count to consult then, and flashing the full-screen overlay at someone who
 * has used the app for months is worse than briefly trusting a goal that is
 * almost always real.
 */
export const hasTrackedHabit = (
    activeHabitCount: number | null | undefined,
    trackedHabitCount: number,
    habitGoalCount: number,
): boolean => {
    if (trackedHabitCount > 0) {
        return true;
    }

    return typeof activeHabitCount === 'number' ? activeHabitCount > 0 : habitGoalCount > 0;
};

/**
 * Splits the habit list by whether its pact has started. Goals with no pact at
 * all are treated as live so a habit can never become un-checkin-able through
 * missing pact data.
 *
 * `userHabits` is the tracking registry. When supplied it does two things:
 *
 *   - **Hides archived habits.** Archiving is the user saying "stop bugging me
 *     about this"; the reminders already stop server-side, and the dashboard has
 *     to match by dropping the row from the active list. Passing an empty list
 *     (the default) skips the filter, so callers that do not load the registry —
 *     and the existing unit tests — behave exactly as before.
 *   - **Attaches the tracking row** to each entry, so the awaiting-partner card
 *     can offer "continue solo" / "archive" against the right habit id.
 *
 * The goal is matched to its tracking row by `habitGoalId`.
 */
export const splitHabitsByPactState = (
    habitGoals: IHabitGoal[],
    activePacts: IPact[],
    allPacts: IPact[],
    currentUserId?: string,
    userHabits: IUserHabit[] = [],
): { live: IHabitWithPactState[]; pending: IHabitWithPactState[] } => {
    const userHabitByGoalId = new Map<string, IUserHabit>();
    userHabits.forEach((habit) => {
        userHabitByGoalId.set(habit.habitGoalId, habit);
    });

    return habitGoals.reduce(
        (acc: { live: IHabitWithPactState[]; pending: IHabitWithPactState[] }, goal) => {
            const userHabit = userHabitByGoalId.get(goal.id);

            // An archived habit is intentionally muted — keep it off the active
            // dashboard entirely. A goal with no tracking row loaded is left in
            // (undefined status is not "archived"), so an unloaded registry can
            // never make habits vanish.
            if (userHabit?.status === 'archived') {
                return acc;
            }

            const goalActivePacts = activePacts.filter((p) => p.habitGoalId === goal.id);
            const goalPendingPacts = allPacts.filter(
                (p) => p.habitGoalId === goal.id && p.status === 'pending',
            );

            if (goalActivePacts.length > 0 || goalPendingPacts.length === 0) {
                acc.live.push({
                    goal,
                    partnerNames: getPartnerNames(goalActivePacts, currentUserId, 'active'),
                    awaitingPartnerNames: [],
                    userHabit,
                });
            } else {
                acc.pending.push({
                    goal,
                    partnerNames: [],
                    awaitingPartnerNames: getPartnerNames(goalPendingPacts, currentUserId),
                    userHabit,
                });
            }

            return acc;
        },
        { live: [], pending: [] },
    );
};

/**
 * Today's completed check-ins over the habits still open today. Only habits with a live pact are
 * checkin-able, so counting the pending ones in the denominator would make "today" unreachable —
 * and so would counting a habit that owes nothing today: one that is paused, on a rest day, or
 * already at its weekly target. Those count only once they are checked in anyway.
 *
 * Whether a habit owes anything is `getHabitRisk`'s answer, the one that orders the list, so the
 * total agrees with what the cards say. `total` is therefore 0 on a day of nothing but rest days,
 * which is not the same as having no habits.
 *
 * Shared by the dashboard's header ring and the home-screen widget — including the widget's
 * background refresh, which has no dashboard to ask.
 */
export const countTodayProgress = (
    liveHabits: IHabitWithPactState[],
    todayCheckins: IHabitCheckin[] | null | undefined,
): { done: number; total: number } => {
    // Habits done, not rows: right after a check-in the list can hold two rows for one habit, the
    // optimistic one and the server's, until the next refetch.
    const doneGoalIds = new Set((todayCheckins || [])
        .filter((checkin) => checkin.status === 'completed')
        .map((checkin) => checkin.habitGoalId));
    const isOpenToday = ({ userHabit }: IHabitWithPactState) => {
        const risk = getHabitRisk({
            isCompletedToday: false,
            weekProgress: userHabit?.weekProgress,
            // Only separates "at risk" from "due", and both are open.
            streakCount: 0,
            isPaused: !!getOpenPause(userHabit),
        });
        // 'done' with no check-in today: the week's target is already met.
        return risk !== 'paused' && risk !== 'restDay' && risk !== 'done';
    };
    const done = liveHabits.filter(({ goal }) => doneGoalIds.has(goal.id)).length;
    const open = liveHabits.filter((entry) => !doneGoalIds.has(entry.goal.id) && isOpenToday(entry)).length;
    return { done, total: done + open };
};

/**
 * Has this cycle already been continued by a re-commit?
 *
 * `supersededByPactId` is derived server-side and names the newest cycle that
 * continues this pact — absent when the only renewal was declined or abandoned,
 * which is what makes such a pact re-committable again.
 *
 * The list read leaves superseded cycles out, so most screens never see one.
 * The exception is the pact reached deliberately, through a successor's
 * "extended from" link: there the pact is history, and it must read as history
 * rather than offering to start a cycle that already exists.
 */
export const isPactSuperseded = (
    pact: { supersededByPactId?: string | null } | null | undefined,
): boolean => !!pact?.supersededByPactId;

/**
 * Whether a pact's cycle is over and can therefore be renewed.
 *
 * Mirrors `isPactRenewable` in users-service (`src/utilities/pactHelpers.ts`),
 * which is the authority — the server re-checks this and 400s a renewal it
 * disagrees with, so a drift here shows the wrong CTA rather than corrupting
 * anything. It is duplicated instead of shared because the helper lives in a
 * backend service, not in a library mobile consumes.
 *
 * The `active`-past-`endDate` arm is the one that earns its keep. The nightly
 * digest sweep is what marks a finished pact `expired`, so between a pact's end
 * and the next sweep its status still reads `active`. Gating on status alone
 * would tell a user who opens the app that morning that a pact which visibly
 * ended is still running, and hide the one CTA the screen exists to offer.
 *
 * `abandoned` and `pending` are deliberately absent: someone who walked away
 * should start fresh deliberately, and a pending pact never had a cycle to
 * finish.
 *
 * The supersession arm has no counterpart in the server helper, because the
 * server answers the same question in two steps — `isPactRenewable`, then a
 * separate successor lookup. Here it has to be one answer, since every CTA on
 * both screens is drawn from this predicate: a cycle that has already been
 * continued must not offer to continue it a second time. That combination —
 * the CTA staying live on a pact that had already been renewed — is how one tap
 * per duplicate pact used to reach the server at all.
 */
export const isPactRenewable = (
    pact: {
        status?: string;
        endDate?: Date | string | null;
        supersededByPactId?: string | null;
    } | null | undefined,
    now: Date = new Date(),
): boolean => {
    if (!pact || isPactSuperseded(pact)) {
        return false;
    }
    if (pact.status === 'completed' || pact.status === 'expired') {
        return true;
    }
    if (pact.status !== 'active' || !pact.endDate) {
        return false;
    }

    const endDate = new Date(pact.endDate);
    if (Number.isNaN(endDate.getTime())) {
        return false;
    }

    return now.getTime() > endDate.getTime();
};

/** Most relevant first: the pact being kept now, then one waiting to start, then a finished cycle. */
const HABIT_PACT_STATUS_RANK: Record<string, number> = {
    active: 0,
    pending: 1,
    completed: 2,
    expired: 2,
};

/**
 * The pact the habit detail screen links to: the one this habit is being kept under.
 *
 * A habit can sit under several pacts — renewed cycles, a second group, an invite nobody
 * answered — so this picks one rather than listing them: an active pact over a pending one over
 * a finished one, newest first within each. An abandoned pact is one the user walked away from,
 * and a superseded cycle has a successor to link to instead, so neither is offered.
 *
 * Reads both lists because each misses pacts the other holds: `activePacts` is fetched on its
 * own and can be fresher, and `pacts` is the only one carrying pending and finished pacts.
 */
export const getHabitPact = (
    habitGoalId: string,
    activePacts: IPact[] = [],
    allPacts: IPact[] = [],
): IPact | undefined => {
    const byId = new Map<string, IPact>();
    [...allPacts, ...activePacts].forEach((pact) => {
        if (pact?.habitGoalId === habitGoalId
            && HABIT_PACT_STATUS_RANK[pact.status] !== undefined
            && !isPactSuperseded(pact)) {
            byId.set(pact.id, pact);
        }
    });

    return [...byId.values()].sort((a, b) => (HABIT_PACT_STATUS_RANK[a.status] - HABIT_PACT_STATUS_RANK[b.status])
        || (new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()))[0];
};

/** How long after a pact ends the Habits tab keeps offering to renew it (#3271). */
export const ENDED_PACT_RENEW_WINDOW_DAYS = 14;

/**
 * The pact this habit was kept under that ended in the last ENDED_PACT_RENEW_WINDOW_DAYS days and can
 * still be renewed, or undefined.
 *
 * Every pact used to end at day 30 with the renew button only on the Pacts tab, and 0 of 19 expired
 * pacts were renewed: the habit quietly turned solo on the screen people actually open. Built on
 * `getHabitPact`, so a habit with a live (active or pending) pact never offers this — that pact
 * ranks first and is not renewable — and neither does a cycle that has already been continued.
 */
export const getRecentlyEndedPact = (
    habitGoalId: string,
    activePacts: IPact[] = [],
    allPacts: IPact[] = [],
    now: Date = new Date(),
): IPact | undefined => {
    const pact = getHabitPact(habitGoalId, activePacts, allPacts);
    if (!pact || !isPactRenewable(pact, now) || !pact.endDate) {
        return undefined;
    }
    const endedAt = new Date(pact.endDate).getTime();
    if (Number.isNaN(endedAt) || now.getTime() - endedAt > ENDED_PACT_RENEW_WINDOW_DAYS * 24 * 60 * 60 * 1000) {
        return undefined;
    }
    return pact;
};

/** The one other member a pact screen compares the user with: somebody in it now, before anyone who declined or left. */
export const getComparedMember = (pact?: IPact, currentUserId?: string): IPactMember | undefined => {
    const others = (pact?.members || []).filter((member: IPactMember) => member.userId !== currentUserId);
    return others.find((member) => member.status === 'active') || others.find(isOpenPactMember) || others[0];
};

/**
 * Everyone in the pact but the current user, by display name, whatever their role. A pact that has
 * ended names the people who left it too: leaving is often what ended it.
 */
export const getOtherMemberNames = (pact: IPact, currentUserId?: string): string[] => (pact.members || [])
    .filter((member: IPactMember) => member.userId !== currentUserId
        && (isOpenPactMember(member) || (pact.status !== 'pending' && pact.status !== 'active')))
    .map(getMemberDisplayName)
    .filter((name, index, names) => !!name && names.indexOf(name) === index);
