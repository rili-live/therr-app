import {
    IDailyBonus,
    IDailyStreak,
    IDailyStreakPendingPlacement,
    IDailyStreakWeekDay,
} from 'therr-react/types';
import { getLeaderboardLeagueIndex } from 'therr-js-utilities/config';
import { navigationRef, RootNavigation } from '../components/RootNavigation';
import { ICompanionStageUp } from './companionCelebration';

/**
 * What a celebration screen renders. Streaks and placements are decided server-side — the
 * client never infers that one is owed (see `pendingCelebration` on GET /habits/daily-streak/me),
 * so two devices cannot both celebrate the same day.
 *
 * The companion stage-up is the exception, because the companion's stage is itself derived on
 * the device (utilities/companionGrowth.ts): utilities/companionCelebration.ts remembers the last
 * stage shown per user, so it is owed once per device rather than once per account.
 */
export type ICelebration =
    | {
        type: 'streak';
        streak: number;
        week: IDailyStreakWeekDay[];
        milestone: boolean;
        perfectWeek: boolean;
        newLongest: boolean;
        /** The local day being celebrated; POSTed back on dismiss to gate the next one. */
        date: string;
        /** The day's bonus, already paid at check-in; revealed after the streak. Absent on older servers. */
        dailyBonus?: IDailyBonus | null;
    }
    | {
        type: 'placement';
        periodId: string;
        periodStart: string;
        periodEnd: string;
        placement: number;
        participants: number;
        score: number;
        /**
         * The league the week was played in and the league the close moved the user to. Both null
         * when the week closed without leagues. See `getPlacementLeagueMove`.
         */
        leagueFrom?: string | null;
        leagueTo: string | null;
    }
    | ({
        type: 'companion';
        /** Whose stage-up this is — recorded as seen against this user on dismiss. */
        userId: string;
    } & ICompanionStageUp);

/**
 * Celebrations are queued rather than navigated to directly, for two reasons.
 *
 * 1. **They must not pre-empt the check-in flow.** Checking in shows a toast offering the
 *    note/photo screen. Navigating to a full-screen celebration the instant the request
 *    resolves would tear that away mid-gesture. So the toast blocks the queue, and the screen
 *    it opens keeps it blocked until it closes — save or cancel.
 * 2. **Two can be owed at once.** A placement from a period that closed overnight and today's
 *    streak both come back from the same fetch. They are shown in order, placement first: it is
 *    the rarer and more consequential of the two, and a streak screen shown first would be
 *    dismissed on the way to something the user did not know was coming.
 *
 * `block()` and `unblock()` are counted rather than boolean. The toast and the screen it opens
 * overlap — the screen mounts before the toast's own dismissal unblocks — and a boolean would
 * let the first `unblock` release the queue while the second holder is still on screen.
 */
class CelebrationQueue {
    private queue: ICelebration[] = [];

    private blockers = 0;

    /** True while a celebration screen is on screen, so the next one waits for its dismissal. */
    private isPresenting = false;

    /**
     * Everything presented this session, the one on screen included. The server only stops
     * returning a celebration once the dismiss write lands, and that write is fire-and-forget —
     * so a fetch in flight when the user taps Continue (a foreground, a second check-in, the
     * cold-start fetch) still carries it. Without this the queue re-presented the screen the
     * user had just dismissed, which reads as Continue doing nothing.
     */
    private presented: ICelebration[] = [];

    /** Called once, the next time the queue goes idle; see `onceIdle`. */
    private idleListeners: Array<() => void> = [];

    enqueue(celebration: ICelebration) {
        // A placement and a streak can arrive from the same fetch on every foreground. Dropping
        // a duplicate here keeps a re-fetch (a second foreground before the user dismisses)
        // from stacking the same screen twice, or bringing back one already shown.
        const isDuplicate = (other: ICelebration) => CelebrationQueue.isSame(other, celebration);
        if (this.queue.some(isDuplicate) || this.presented.some(isDuplicate)) {
            return;
        }
        this.queue.push(celebration);
        // Placement before streak, regardless of arrival order.
        this.queue.sort((a, b) => CelebrationQueue.priority(a) - CelebrationQueue.priority(b));
        this.flush();
    }

    block() {
        this.blockers += 1;
    }

    unblock() {
        this.blockers = Math.max(0, this.blockers - 1);
        this.flush();
        this.notifyIdle();
    }

    /** Called by the celebration screen as it unmounts, to release the next one. */
    onDismissed() {
        this.isPresenting = false;
        this.flush();
        this.notifyIdle();
    }

    /**
     * Run `listener` once, the next time the queue is idle: the last celebration dismissed and the
     * last holder (the note/photo screen, a check-in toast) gone. Lighter feedback that had to
     * stand down for a celebration uses this to come back afterwards instead of being lost. Both
     * releases happen as a screen unmounts, so the screen underneath is focused again by then.
     *
     * Only the transitions that can make the queue idle (`unblock`, `onDismissed`) notify, so a
     * listener added while the queue is already idle waits for the next time; callers check
     * `isIdle` first. Returns an unsubscribe.
     */
    onceIdle(listener: () => void): () => void {
        this.idleListeners.push(listener);
        return () => {
            this.idleListeners = this.idleListeners.filter((other) => other !== listener);
        };
    }

    private notifyIdle() {
        if (!this.isIdle || !this.idleListeners.length) {
            return;
        }
        const listeners = this.idleListeners;
        this.idleListeners = [];
        listeners.forEach((listener) => listener());
    }

    flush() {
        if (this.blockers > 0 || this.isPresenting || !this.queue.length) {
            return;
        }
        // `RootNavigation.navigate` is a silent no-op until the container is ready. Shifting
        // and marking `isPresenting` before that would drop the celebration AND wedge the queue
        // for the rest of the session, since nothing would ever call `onDismissed`. Leave it
        // queued; the next enqueue / unblock re-flushes once the navigator is up.
        if (!navigationRef.isReady()) {
            return;
        }
        const next = this.queue.shift();
        if (!next) {
            return;
        }
        this.isPresenting = true;
        this.presented.push(next);
        RootNavigation.navigate('Celebration', next);
    }

    /** Test and sign-out affordance: drop anything pending without showing it. */
    reset() {
        this.queue = [];
        this.blockers = 0;
        this.isPresenting = false;
        this.presented = [];
        this.idleListeners = [];
    }

    get size() {
        return this.queue.length;
    }

    get isBlocked() {
        return this.blockers > 0;
    }

    /**
     * Nothing on screen, nothing waiting and nothing holding the queue. Lighter feedback (a
     * toast) checks this so it never lands on top of a celebration or the note/photo screen.
     */
    get isIdle() {
        return this.blockers === 0 && !this.isPresenting && this.queue.length === 0;
    }

    /**
     * Placement, then streak, then companion. The companion growing is usually a consequence of
     * the day the streak screen celebrates, so it reads best as the encore.
     */
    private static priority(celebration: ICelebration): number {
        if (celebration.type === 'placement') return 0;
        if (celebration.type === 'streak') return 1;
        return 2;
    }

    private static isSame(a: ICelebration, b: ICelebration): boolean {
        if (a.type !== b.type) {
            return false;
        }
        if (a.type === 'placement' && b.type === 'placement') {
            return a.periodId === b.periodId;
        }
        if (a.type === 'streak' && b.type === 'streak') {
            return a.date === b.date;
        }
        if (a.type === 'companion' && b.type === 'companion') {
            return a.userId === b.userId && a.stageIndex === b.stageIndex;
        }
        return false;
    }
}

export const celebrationQueue = new CelebrationQueue();

/** Placements at or above this get the full screen; the rest an inline card on the board. */
export const PODIUM_PLACEMENT_MAX = 3;

/**
 * Queue the streak celebration a daily-streak payload says is owed, if any.
 *
 * Whether one is owed is entirely `pendingCelebration` — the server sets it only while the last
 * upheld day is today and today has not been celebrated. Passing a payload with no pending
 * celebration is the normal case (every check-in after the first of the day) and does nothing.
 */
export const enqueueStreakCelebration = (dailyStreak?: IDailyStreak | null) => {
    const pending = dailyStreak?.pendingCelebration;
    if (!pending) {
        return;
    }

    celebrationQueue.enqueue({
        type: 'streak',
        streak: pending.streak,
        week: dailyStreak?.week || [],
        milestone: pending.kind === 'milestone',
        perfectWeek: pending.isPerfectWeek,
        newLongest: pending.isNewLongest,
        date: dailyStreak?.today || '',
        dailyBonus: pending.dailyBonus || null,
    });
};

/**
 * Queue the full-screen celebrations for podium placements. Anything below the podium is
 * deliberately not queued — the leaderboard renders it as a dismissible inline card instead,
 * because "you finished 7th of 22" does not warrant taking over the screen.
 */
export const enqueuePlacementCelebrations = (placements?: IDailyStreakPendingPlacement[] | null) => {
    (placements || [])
        .filter((placement) => placement.placement <= PODIUM_PLACEMENT_MAX)
        .forEach((placement) => celebrationQueue.enqueue({
            type: 'placement',
            periodId: placement.periodId,
            periodStart: placement.periodStart,
            periodEnd: placement.periodEnd,
            placement: placement.placement,
            participants: placement.participants,
            score: placement.score,
            leagueFrom: placement.leagueFrom,
            leagueTo: placement.leagueTo,
        }));
};

/**
 * Which way a closed week moved the user between leagues, by position on the brand's ladder.
 * Null when the week closed without leagues or the user stayed put — staying is not news, and a
 * placement screen that says "you are still in Sapling" every week reads as a nag.
 */
export const getPlacementLeagueMove = (
    brand: string,
    placement: { leagueFrom?: string | null; leagueTo?: string | null },
): 'promoted' | 'demoted' | null => {
    if (!placement.leagueFrom || !placement.leagueTo || placement.leagueFrom === placement.leagueTo) {
        return null;
    }
    const fromIndex = getLeaderboardLeagueIndex(brand, placement.leagueFrom);
    const toIndex = getLeaderboardLeagueIndex(brand, placement.leagueTo);
    if (fromIndex < 0 || toIndex === fromIndex) {
        return null;
    }
    return toIndex > fromIndex ? 'promoted' : 'demoted';
};

/**
 * Everything a daily-streak fetch may owe the user, in the order it should be shown. The queue
 * sorts placement ahead of streak itself, so the call order here does not matter — but both are
 * enqueued from one place so no caller can forget half of it.
 */
export const enqueueCelebrationsFromSummary = (dailyStreak?: IDailyStreak | null) => {
    enqueuePlacementCelebrations(dailyStreak?.pendingPlacements);
    enqueueStreakCelebration(dailyStreak);
};

/** Queue the companion stage-up celebration, if one is owed. */
export const enqueueCompanionCelebration = (userId: string, stageUp?: ICompanionStageUp | null) => {
    if (!userId || !stageUp) {
        return;
    }
    celebrationQueue.enqueue({ type: 'companion', userId, ...stageUp });
};

export default celebrationQueue;
