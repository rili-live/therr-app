import { produce } from 'immer';
import { SocketClientActionTypes } from 'therr-js-utilities/constants';
import { IHabitsState, HabitsActionTypes, IUserHabitEligibility } from '../../types/redux/habits';

/**
 * Mirror what the server reports for a paid account (users-service `getSoloEligibility`): no
 * habit cap, and solo habits with no invite requirement or grace window. Applied on a verified
 * purchase so the screen the user bought from unlocks without waiting for a refetch.
 */
const liftFreeTierLimits = (draft: IUserHabitEligibility) => {
    draft.isAtHabitLimit = false;
    draft.habitLimitReason = null;
    draft.canCreateSolo = true;
    draft.isSoloUnlockedByEntitlement = true;
    draft.isSoloGraceAvailable = false;
    draft.soloGrace = null;
};

const initialState: IHabitsState = {
    habitGoals: [],
    templates: [],
    pacts: [],
    activePacts: [],
    pendingInvites: [],
    checkins: [],
    todayCheckins: [],
    streaks: [],
    activeStreaks: [],
    milestones: [],
    userHabits: [],
    userHabitEligibility: null,
    journalFeed: [],
    journalCursor: null,
    journalHasMore: false,
    lifetimeOffer: null,
    premiumOffer: null,
    dailyStreak: null,
    isLoading: false,
};

const habits = produce((draft: IHabitsState, action: any) => {
    switch (action.type) {
        // Loading
        case HabitsActionTypes.HABITS_LOADING:
            draft.isLoading = true;
            break;
        case HabitsActionTypes.HABITS_LOADED:
            draft.isLoading = false;
            break;

        // Habit Goals
        case HabitsActionTypes.GET_USER_HABIT_GOALS:
            draft.habitGoals = action.data || [];
            break;
        case HabitsActionTypes.GET_HABIT_GOAL_TEMPLATES:
            draft.templates = action.data || [];
            break;
        case HabitsActionTypes.CREATE_HABIT_GOAL:
            draft.habitGoals.unshift(action.data);
            break;
        case HabitsActionTypes.UPDATE_HABIT_GOAL: {
            const goalIndex = draft.habitGoals.findIndex((g) => g.id === action.data.id);
            if (goalIndex > -1) {
                draft.habitGoals[goalIndex] = action.data;
            }
            break;
        }

        // Pacts
        case HabitsActionTypes.GET_USER_PACTS:
            draft.pacts = action.data || [];
            break;
        case HabitsActionTypes.GET_ACTIVE_PACTS:
            draft.activePacts = action.data || [];
            break;
        case HabitsActionTypes.GET_PENDING_INVITES:
            draft.pendingInvites = action.data || [];
            break;
        case HabitsActionTypes.GET_PACT_DETAILS: {
            const pactIndex = draft.pacts.findIndex((p) => p.id === action.data.id);
            if (pactIndex > -1) {
                draft.pacts[pactIndex] = action.data;
            } else {
                draft.pacts.push(action.data);
            }
            break;
        }
        case HabitsActionTypes.CREATE_PACT:
            // A request sent again after a lost answer returns the pact it already created (#3773),
            // which a refetch may have put in the list by now.
            draft.pacts = [action.data, ...draft.pacts.filter((p) => !action.data?.id || p.id !== action.data.id)];
            break;
        case HabitsActionTypes.RENEW_PACT: {
            // A renewal replaces its predecessor in the list rather than joining it. The
            // server already leaves superseded cycles out of the list read; doing the same
            // thing locally is what stops the old cycle sitting next to the new one — and
            // still offering its re-commit button — until the next refetch.
            const renewed = action.data;
            if (!renewed?.id) {
                break;
            }

            const predecessorId = renewed.renewedFromPactId;
            (['pacts', 'activePacts', 'pendingInvites'] as const).forEach((key) => {
                if (predecessorId) {
                    const dropIdx = draft[key].findIndex((p) => p.id === predecessorId);
                    if (dropIdx > -1) {
                        draft[key].splice(dropIdx, 1);
                    }
                }
                // Upsert, never append: renewal is idempotent server-side, so a second tap
                // returns a pact that is already here.
                const idx = draft[key].findIndex((p) => p.id === renewed.id);
                if (idx > -1) {
                    draft[key][idx] = renewed;
                }
            });

            if (!draft.pacts.some((p) => p.id === renewed.id)) {
                draft.pacts.unshift(renewed);
            }
            // A renewal with no one left to invite is activated immediately, so it belongs
            // in the checkin-able list right away. One that is still `pending` joins
            // activePacts through ACCEPT_PACT, like every other pact.
            if (renewed.status === 'active' && !draft.activePacts.some((p) => p.id === renewed.id)) {
                draft.activePacts.push(renewed);
            }
            break;
        }
        case HabitsActionTypes.NUDGE_PACT: {
            // `nudgeResults` is a transient, per-partner outcome list for the
            // caller (toast copy) — keep it out of persisted pact state.
            const updatedPact = { ...(action.data || {}) };
            delete updatedPact.nudgeResults;
            (['pacts', 'activePacts', 'pendingInvites'] as const).forEach((key) => {
                const idx = draft[key].findIndex((p) => p.id === updatedPact.id);
                if (idx > -1) {
                    draft[key][idx] = updatedPact;
                }
            });
            break;
        }
        case HabitsActionTypes.ACCEPT_PACT: {
            // Move from pending invites to active pacts
            draft.pendingInvites = draft.pendingInvites.filter((p) => p.id !== action.data.id);
            draft.activePacts.push(action.data);
            const pIdx = draft.pacts.findIndex((p) => p.id === action.data.id);
            if (pIdx > -1) {
                draft.pacts[pIdx] = action.data;
            }
            break;
        }
        case HabitsActionTypes.DECLINE_PACT:
            draft.pendingInvites = draft.pendingInvites.filter((p) => p.id !== action.data.id);
            break;
        case HabitsActionTypes.ABANDON_PACT: {
            draft.activePacts = draft.activePacts.filter((p) => p.id !== action.data.id);
            // A group member leaving gets the pact back still live — it carries on for everyone
            // else. Storing that would show the leaver a running pact they are no longer in, so
            // it is dropped, which is also what the server's list does on the next fetch. Ending
            // the pact (creator or 1:1 partner) returns it abandoned, which stays as history.
            if (action.data.status === 'pending' || action.data.status === 'active') {
                draft.pacts = draft.pacts.filter((p) => p.id !== action.data.id);
                break;
            }
            const abandonIdx = draft.pacts.findIndex((p) => p.id === action.data.id);
            if (abandonIdx > -1) {
                draft.pacts[abandonIdx] = action.data;
            }
            break;
        }
        case HabitsActionTypes.UPDATE_PACT: {
            // Member add/remove and solo continuation each return the same pact with a changed
            // membership/shape. Upsert it wherever it already lives; never append, so a stale
            // action cannot resurrect a pact that has since left a list.
            const updatedPact = action.data;
            if (updatedPact?.id) {
                (['pacts', 'activePacts', 'pendingInvites'] as const).forEach((key) => {
                    const idx = draft[key].findIndex((p) => p.id === updatedPact.id);
                    if (idx > -1) {
                        draft[key][idx] = updatedPact;
                    }
                });
            }
            break;
        }
        case HabitsActionTypes.CHEER_PACT_MEMBER: {
            const { pactId, userId } = action.data || {};
            (['pacts', 'activePacts'] as const).forEach((key) => {
                const member = draft[key].find((p) => p.id === pactId)?.members?.find((m) => m.userId === userId);
                if (member) {
                    member.cheeredToday = true;
                }
            });
            break;
        }
        case HabitsActionTypes.SET_PACT_OPEN: {
            const { pactId, isOpen } = action.data || {};
            if (!pactId) {
                break;
            }
            (['pacts', 'activePacts', 'pendingInvites'] as const).forEach((key) => {
                const pact = draft[key].find((p) => p.id === pactId);
                if (pact) {
                    pact.isOpen = !!isOpen;
                }
            });
            break;
        }
        case HabitsActionTypes.SET_PACT_MEMBER_PLEDGE: {
            const { pactId, userId, pledge } = action.data || {};
            if (!pactId || !userId) {
                break;
            }
            (['pacts', 'activePacts', 'pendingInvites'] as const).forEach((key) => {
                const pact = draft[key].find((p) => p.id === pactId);
                const member = pact?.members?.find((m) => m.userId === userId);
                if (member) {
                    member.pledge = pledge ?? null;
                }
            });
            break;
        }
        case HabitsActionTypes.HONOUR_PACT_PLEDGE: {
            const { pactId, userId, miss } = action.data || {};
            if (!pactId || !userId || !miss) {
                break;
            }
            (['pacts', 'activePacts', 'pendingInvites'] as const).forEach((key) => {
                const pact = draft[key].find((p) => p.id === pactId);
                if (!pact) {
                    return;
                }
                if (pact.myPledgeMiss?.weekStartDate === miss.weekStartDate) {
                    pact.myPledgeMiss = null;
                }
                const member = pact.members?.find((m) => m.userId === userId);
                if (member) {
                    member.honouredPledge = miss;
                }
            });
            break;
        }

        // Checkins
        case HabitsActionTypes.GET_TODAY_CHECKINS:
            draft.todayCheckins = action.data || [];
            break;
        case HabitsActionTypes.GET_CHECKINS_BY_RANGE:
            draft.checkins = action.data || [];
            break;
        case HabitsActionTypes.CREATE_CHECKIN: {
            const existingIdx = draft.todayCheckins.findIndex(
                (c) => c.habitGoalId === action.data.habitGoalId && c.scheduledDate === action.data.scheduledDate,
            );
            if (existingIdx > -1) {
                draft.todayCheckins[existingIdx] = action.data;
            } else {
                draft.todayCheckins.unshift(action.data);
            }
            break;
        }
        case HabitsActionTypes.UPDATE_CHECKIN:
        case HabitsActionTypes.SKIP_CHECKIN: {
            const checkinIdx = draft.todayCheckins.findIndex((c) => c.id === action.data.id);
            if (checkinIdx > -1) {
                draft.todayCheckins[checkinIdx] = action.data;
            }
            break;
        }

        // Merge, not replace: the share response is only `{ id, sharedThoughtId }`, so overwriting
        // the row (as UPDATE_CHECKIN does with a full check-in) would drop every other field.
        //
        // Both collections, because a check-in is shared from either place: `todayCheckins` backs
        // the dashboard, and `checkins` is the range load the calendar and day sheet render. A
        // share from a past day only ever touches `checkins`, so updating `todayCheckins` alone
        // leaves the calendar showing "not shared" until the next refetch — which is the refetch
        // this merge exists to avoid.
        case HabitsActionTypes.SHARE_CHECKIN: {
            (['todayCheckins', 'checkins'] as const).forEach((key) => {
                const checkinIdx = draft[key].findIndex((c) => c.id === action.data.id);
                if (checkinIdx > -1) {
                    draft[key][checkinIdx].sharedThoughtId = action.data.sharedThoughtId;
                }
            });
            break;
        }

        // Streaks
        // Daily streak (app-level)
        case HabitsActionTypes.GET_DAILY_STREAK:
        case HabitsActionTypes.SET_DAILY_STREAK: {
            // The check-in response carries no `pendingPlacements` (that read belongs to the
            // summary endpoint), so a SET must not wipe placements a GET already loaded.
            const merged = {
                ...(draft.dailyStreak || {}),
                ...action.data,
                pendingPlacements: action.data?.pendingPlacements
                    || draft.dailyStreak?.pendingPlacements
                    || [],
            };
            // Nor does it carry `isAtStakeToday`, and the merge above would keep the summary's
            // stale `true` past the very check-in that settled it. A today that now reads upheld
            // is never at stake; otherwise (a backdated check-in, say) the last answer stands.
            if (typeof action.data?.isAtStakeToday !== 'boolean'
                && (merged.week || []).some((day: any) => day.isToday && day.status === 'upheld')) {
                merged.isAtStakeToday = false;
            }
            draft.dailyStreak = merged;
            return draft;
        }
        case HabitsActionTypes.DAILY_STREAK_CELEBRATED:
            if (draft.dailyStreak) {
                draft.dailyStreak.pendingCelebration = null;
            }
            return draft;
        case HabitsActionTypes.ACKNOWLEDGE_PLACEMENT:
            if (draft.dailyStreak?.pendingPlacements) {
                draft.dailyStreak.pendingPlacements = draft.dailyStreak.pendingPlacements
                    .filter((placement) => placement.periodId !== action.data?.periodId);
            }
            return draft;

        case HabitsActionTypes.GET_USER_STREAKS:
            draft.streaks = action.data || [];
            break;
        case HabitsActionTypes.GET_ACTIVE_STREAKS:
            draft.activeStreaks = action.data || [];
            break;
        case HabitsActionTypes.GET_STREAK_BY_HABIT: {
            const streakIdx = draft.streaks.findIndex((s) => s.habitGoalId === action.data.habitGoalId);
            if (streakIdx > -1) {
                draft.streaks[streakIdx] = action.data;
            } else if (action.data.id) {
                draft.streaks.push(action.data);
            }
            break;
        }
        case HabitsActionTypes.GET_MILESTONES:
            draft.milestones = action.data || [];
            break;
        case HabitsActionTypes.USE_GRACE_DAY: {
            const graceIdx = draft.streaks.findIndex((s) => s.id === action.data.id);
            if (graceIdx > -1) {
                draft.streaks[graceIdx] = action.data;
            }
            const graceActiveIdx = draft.activeStreaks.findIndex((s) => s.id === action.data.id);
            if (graceActiveIdx > -1) {
                draft.activeStreaks[graceActiveIdx] = action.data;
            }
            break;
        }

        // Tracked habits (solo/personal)
        case HabitsActionTypes.GET_USER_HABITS:
            draft.userHabits = action.data?.userHabits || [];
            break;
        case HabitsActionTypes.GET_USER_HABIT_ELIGIBILITY:
            draft.userHabitEligibility = action.data || null;
            break;
        case HabitsActionTypes.CREATE_USER_HABIT: {
            const existingIdx = draft.userHabits.findIndex((h) => h.id === action.data?.id);
            if (existingIdx > -1) {
                draft.userHabits[existingIdx] = action.data;
            } else {
                draft.userHabits.unshift(action.data);
            }
            break;
        }
        case HabitsActionTypes.ARCHIVE_USER_HABIT:
        case HabitsActionTypes.RESTORE_USER_HABIT:
        case HabitsActionTypes.UPDATE_USER_HABIT_NOTIFICATION_PREFERENCES:
        case HabitsActionTypes.PAUSE_USER_HABIT:
        case HabitsActionTypes.RESUME_USER_HABIT:
        case HabitsActionTypes.CONTINUE_SOLO_USER_HABIT: {
            const habitIdx = draft.userHabits.findIndex((h) => h.id === action.data?.id);
            if (habitIdx > -1) {
                // The archive/restore endpoints return the bare tracking row
                // rather than the joined detail shape, so merge instead of
                // replacing — otherwise the list loses the goal name and streak
                // and the row renders blank until the next full fetch. Merging is
                // right for continue-solo too: it returns the full detail, so the
                // merge simply overwrites every field (including the now-null
                // pendingPactId) while never blanking a row.
                draft.userHabits[habitIdx] = { ...draft.userHabits[habitIdx], ...action.data };
            }
            break;
        }

        // Journal
        case HabitsActionTypes.GET_JOURNAL_FEED:
            draft.journalFeed = action.data?.items || [];
            draft.journalCursor = action.data?.nextCursor || null;
            draft.journalHasMore = !!action.data?.hasMore;
            break;
        case HabitsActionTypes.APPEND_JOURNAL_FEED:
            draft.journalFeed.push(...(action.data?.items || []));
            draft.journalCursor = action.data?.nextCursor || null;
            draft.journalHasMore = !!action.data?.hasMore;
            break;
        case HabitsActionTypes.CREATE_JOURNAL_ENTRY:
            // Prepended optimistically in feed shape so a new note appears at
            // the top of today without waiting for a refetch. A save tried again can answer
            // with an entry a refetch already listed, so that copy goes first.
            draft.journalFeed = draft.journalFeed.filter(
                (item) => !(item.type === 'note' && item.id === action.data.id),
            );
            draft.journalFeed.unshift({
                id: action.data.id,
                type: 'note',
                occurredAt: action.data.occurredAt,
                entryDate: action.data.entryDate,
                body: action.data.body,
                habitGoalId: action.data.habitGoalId,
            });
            break;
        case HabitsActionTypes.UPDATE_JOURNAL_ENTRY: {
            const entryIdx = draft.journalFeed.findIndex(
                (item) => item.type === 'note' && item.id === action.data?.id,
            );
            if (entryIdx > -1) {
                draft.journalFeed[entryIdx] = {
                    ...draft.journalFeed[entryIdx],
                    body: action.data.body,
                    habitGoalId: action.data.habitGoalId,
                };
            }
            break;
        }
        case HabitsActionTypes.DELETE_JOURNAL_ENTRY:
            draft.journalFeed = draft.journalFeed.filter(
                (item) => !(item.type === 'note' && item.id === action.data?.id),
            );
            break;

        // Lifetime founder offer
        case HabitsActionTypes.GET_LIFETIME_OFFER:
            draft.lifetimeOffer = action.data || null;
            break;
        case HabitsActionTypes.VERIFY_LIFETIME_PURCHASE:
            if (draft.lifetimeOffer) {
                draft.lifetimeOffer.purchase = action.data?.purchase || null;
                draft.lifetimeOffer.isEntitled = true;
            }
            // The habit cap and the solo invite requirement are lifted from here
            // on, so the cached eligibility snapshot would otherwise keep the
            // paywall and the "invite N more" lock showing until refetch.
            if (draft.userHabitEligibility) {
                liftFreeTierLimits(draft.userHabitEligibility);
            }
            break;

        // Premium subscription offer
        case HabitsActionTypes.GET_PREMIUM_OFFER:
            draft.premiumOffer = action.data || null;
            break;
        // Build the offer when it is missing rather than dropping the result on the floor.
        // A verify does not imply a preceding GET_PREMIUM_OFFER: a restore-purchases flow, or
        // a purchase completed from a store callback after the paywall unmounted, verifies
        // against an empty slice. Guarding on `if (draft.premiumOffer)` alone made those paths
        // silently no-op, leaving `isEntitled` false and the paywall up until the next refetch
        // — which is exactly the stale state the eligibility reset below exists to prevent.
        //
        // `isStoreConfigured: true` is not an assumption: the server only reaches a successful
        // verify by calling Play, so a response here proves the credentials are in place. The
        // productId comes off the returned subscription, which is the SKU that was just bought.
        case HabitsActionTypes.VERIFY_PREMIUM_PURCHASE:
            if (draft.premiumOffer) {
                draft.premiumOffer.subscription = action.data?.subscription || null;
                draft.premiumOffer.isEntitled = true;
            } else {
                draft.premiumOffer = {
                    productId: action.data?.subscription?.productId || '',
                    isEntitled: true,
                    subscription: action.data?.subscription || null,
                    isStoreConfigured: true,
                };
            }
            // Premium lifts the same free-tier limits the founder unlock does, so
            // the cached eligibility snapshot would otherwise keep the paywall and
            // the solo lock showing until the next refetch.
            if (draft.userHabitEligibility) {
                liftFreeTierLimits(draft.userHabitEligibility);
            }
            break;

        // Reset
        case HabitsActionTypes.RESET_HABITS:
        case SocketClientActionTypes.LOGOUT:
            return initialState;

        default:
            break;
    }
}, initialState);

export default habits;
