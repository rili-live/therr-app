import { HabitsActionTypes } from '../../types/redux/habits';
import { ContentActionTypes } from '../../types/redux/content';
import HabitGoalsService, { ICreateHabitGoalBody, IUpdateHabitGoalBody } from '../../services/HabitGoalsService';
import PactsService, { ICreatePactBody, IBulkInvitePactBody, ISetPactPledgeBody } from '../../services/PactsService';
import HabitCheckinsService, { ICreateCheckinBody, IUpdateCheckinBody } from '../../services/HabitCheckinsService';
import StreaksService from '../../services/StreaksService';
import DailyStreakService from '../../services/DailyStreakService';
import UserHabitsService, {
    ICreateUserHabitBody,
    IUserHabitNotificationPreferencesBody,
} from '../../services/UserHabitsService';
import JournalService, { ICreateJournalEntryBody, IUpdateJournalEntryBody } from '../../services/JournalService';
import HabitsLifetimeService, { IVerifyLifetimePurchaseBody } from '../../services/HabitsLifetimeService';
import HabitsPremiumService, { IVerifyPremiumPurchaseBody } from '../../services/HabitsPremiumService';

const Habits = {
    // Habit Goals
    getUserGoals: (limit?: number, offset?: number) => (dispatch: any) => {
        dispatch({ type: HabitsActionTypes.HABITS_LOADING });
        return HabitGoalsService.getUserGoals(limit, offset).then((response: any) => {
            if (response?.isOfflineFallback) return undefined;
            dispatch({
                type: HabitsActionTypes.GET_USER_HABIT_GOALS,
                data: response.data,
            });
            return response.data;
        }).finally(() => {
            dispatch({ type: HabitsActionTypes.HABITS_LOADED });
        });
    },

    getTemplates: (category?: string, limit?: number, offset?: number) => (dispatch: any) => HabitGoalsService
        .getTemplates(category, limit, offset).then((response: any) => {
            if (response?.isOfflineFallback) return undefined;
            dispatch({
                type: HabitsActionTypes.GET_HABIT_GOAL_TEMPLATES,
                data: response.data,
            });
            return response.data;
        }),

    createGoal: (data: ICreateHabitGoalBody) => (dispatch: any) => HabitGoalsService.create(data).then((response) => {
        dispatch({
            type: HabitsActionTypes.CREATE_HABIT_GOAL,
            data: response.data,
        });
        return response.data;
    }),

    updateGoal: (id: string, data: IUpdateHabitGoalBody) => (dispatch: any) => HabitGoalsService
        .update(id, data).then((response) => {
            dispatch({
                type: HabitsActionTypes.UPDATE_HABIT_GOAL,
                data: response.data,
            });
            return response.data;
        }),

    // Pacts
    getUserPacts: (status?: string, limit?: number, offset?: number) => (dispatch: any) => {
        dispatch({ type: HabitsActionTypes.HABITS_LOADING });
        return PactsService.getUserPacts(status, limit, offset).then((response: any) => {
            if (response?.isOfflineFallback) return undefined;
            dispatch({
                type: HabitsActionTypes.GET_USER_PACTS,
                data: response.data,
            });
            return response.data;
        }).finally(() => {
            dispatch({ type: HabitsActionTypes.HABITS_LOADED });
        });
    },

    getActivePacts: () => (dispatch: any) => PactsService.getActivePacts().then((response: any) => {
        if (response?.isOfflineFallback) return undefined;
        dispatch({
            type: HabitsActionTypes.GET_ACTIVE_PACTS,
            data: response.data,
        });
        return response.data;
    }),

    getPendingInvites: () => (dispatch: any) => PactsService.getPendingInvites().then((response: any) => {
        if (response?.isOfflineFallback) return undefined;
        dispatch({
            type: HabitsActionTypes.GET_PENDING_INVITES,
            data: response.data,
        });
        return response.data;
    }),

    getPactDetails: (id: string) => (dispatch: any) => PactsService.get(id).then((response: any) => {
        if (response?.isOfflineFallback) return undefined;
        dispatch({
            type: HabitsActionTypes.GET_PACT_DETAILS,
            data: response.data,
        });
        return response.data;
    }),

    createPact: (data: ICreatePactBody) => (dispatch: any) => PactsService.create(data).then((response) => {
        dispatch({
            type: HabitsActionTypes.CREATE_PACT,
            data: response.data,
        });
        return response.data;
    }),

    bulkInvitePact: (data: IBulkInvitePactBody) => (dispatch: any) => PactsService.bulkInvite(data).then((response) => {
        dispatch({
            type: HabitsActionTypes.CREATE_PACT,
            data: response.data,
        });
        return response.data;
    }),

    nudgePact: (id: string) => (dispatch: any) => PactsService.nudge(id).then((response) => {
        dispatch({
            type: HabitsActionTypes.NUDGE_PACT,
            data: response.data,
        });
        return response.data;
    }),

    cheerPactMember: (id: string, userId: string) => (dispatch: any) => PactsService.cheer(id, userId).then((response) => {
        dispatch({
            type: HabitsActionTypes.CHEER_PACT_MEMBER,
            data: { pactId: id, userId },
        });
        return response.data;
    }),

    acceptPact: (id: string) => (dispatch: any) => PactsService.accept(id).then((response) => {
        dispatch({
            type: HabitsActionTypes.ACCEPT_PACT,
            data: response.data,
        });
        return response.data;
    }),

    declinePact: (id: string) => (dispatch: any) => PactsService.decline(id).then((response) => {
        dispatch({
            type: HabitsActionTypes.DECLINE_PACT,
            data: { id },
        });
        return response.data;
    }),

    abandonPact: (id: string) => (dispatch: any) => PactsService.abandon(id).then((response) => {
        dispatch({
            type: HabitsActionTypes.ABANDON_PACT,
            data: response.data,
        });
        return response.data;
    }),

    // RENEW_PACT rather than CREATE_PACT, which this used to reuse on the grounds that a
    // renewal *is* a new pact. It is, but the reducer's job is not the same one:
    //
    //   - The cycle just superseded has to leave the list. CREATE_PACT only unshifts, so
    //     both cycles stayed and the re-commit read as the app having duplicated the pact.
    //   - The response may be a pact already in state. Renewal is idempotent server-side
    //     (a second tap answers 200 with the existing successor), and unshifting that
    //     would put the same pact in the list twice — turning a fix for the duplicate into
    //     another way to see one.
    renewPact: (id: string, durationDays?: number) => (dispatch: any) => PactsService
        .renew(id, durationDays).then((response) => {
            dispatch({
                type: HabitsActionTypes.RENEW_PACT,
                data: response.data,
            });
            return response.data;
        }),

    addPactMembers: (id: string, partnerUserIds: string[]) => (dispatch: any) => PactsService
        .addMembers(id, partnerUserIds).then((response) => {
            dispatch({
                type: HabitsActionTypes.UPDATE_PACT,
                data: response.data,
            });
            return response.data;
        }),

    removePactMember: (id: string, userId: string) => (dispatch: any) => PactsService
        .removeMember(id, userId).then((response) => {
            dispatch({
                type: HabitsActionTypes.UPDATE_PACT,
                data: response.data,
            });
            return response.data;
        }),

    handOverPact: (id: string, userId: string) => (dispatch: any) => PactsService
        .handOver(id, userId).then((response) => {
            dispatch({
                type: HabitsActionTypes.UPDATE_PACT,
                data: response.data,
            });
            return response.data;
        }),

    continueSoloPact: (id: string) => (dispatch: any) => PactsService.continueSolo(id).then((response) => {
        dispatch({
            type: HabitsActionTypes.UPDATE_PACT,
            data: response.data,
        });
        return response.data;
    }),

    // `userId` is the caller: the endpoint only ever touches the caller's own membership, and the
    // reducer needs it to find that member row.
    setPactPledge: (id: string, userId: string, data: ISetPactPledgeBody) => (dispatch: any) => PactsService
        .setPledge(id, data).then((response) => {
            dispatch({
                type: HabitsActionTypes.SET_PACT_MEMBER_PLEDGE,
                data: { pactId: id, userId, pledge: response.data?.pledge ?? null },
            });
            return response.data;
        }),

    removePactPledge: (id: string, userId: string) => (dispatch: any) => PactsService
        .removePledge(id).then((response) => {
            dispatch({
                type: HabitsActionTypes.SET_PACT_MEMBER_PLEDGE,
                data: { pactId: id, userId, pledge: null },
            });
            return response.data;
        }),

    honourPactPledge: (id: string, userId: string, weekStartDate: string) => (dispatch: any) => PactsService
        .honourPledge(id, weekStartDate).then((response) => {
            dispatch({
                type: HabitsActionTypes.HONOUR_PACT_PLEDGE,
                data: { pactId: id, userId, miss: response.data?.miss ?? null },
            });
            return response.data;
        }),

    // Open pacts. Only the two that change a pact already in the store are actions; the open-pact
    // list and a pact's join requests are screen-local reads (PactsService directly).
    setPactOpen: (id: string, isOpen: boolean) => (dispatch: any) => PactsService
        .setOpen(id, isOpen).then((response) => {
            dispatch({
                type: HabitsActionTypes.SET_PACT_OPEN,
                data: { pactId: id, isOpen: !!response.data?.isOpen },
            });
            return response.data;
        }),

    // Approving changes the pact's membership — and may start it — but the endpoint answers with
    // the bare pact row, so the hydrated detail is re-read rather than patched.
    //
    // `awaitingCapacity` is carried onto the result when the server held the approval because the
    // requester has no free habit slot (they are invited, not yet in), so the screen can say so.
    approvePactJoinRequest: (id: string, requestId: string) => (dispatch: any) => PactsService
        .approveJoinRequest(id, requestId)
        .then((approveResponse: any) => PactsService.get(id).then((response: any) => {
            dispatch({
                type: HabitsActionTypes.GET_PACT_DETAILS,
                data: response.data,
            });
            return approveResponse?.data?.awaitingCapacity
                ? { ...response.data, awaitingCapacity: true }
                : response.data;
        })),

    // Checkins
    getTodayCheckins: (habitGoalId?: string, timeZone?: string) => (dispatch: any) => HabitCheckinsService
        .getTodayCheckins(habitGoalId, timeZone).then((response: any) => {
            if (response?.isOfflineFallback) return undefined;
            dispatch({
                type: HabitsActionTypes.GET_TODAY_CHECKINS,
                data: response.data,
            });
            return response.data;
        }),

    getCheckinsByRange: (startDate: string, endDate: string, habitGoalId?: string) => (dispatch: any) => HabitCheckinsService
        .getByDateRange(startDate, endDate, habitGoalId).then((response: any) => {
            if (response?.isOfflineFallback) return undefined;
            dispatch({
                type: HabitsActionTypes.GET_CHECKINS_BY_RANGE,
                data: response.data,
            });
            return response.data;
        }),

    /**
     * Proof media for one check-in.
     *
     * Deliberately dispatches nothing. Proofs are per-day-sheet data — opened,
     * looked at, closed — and the only place to put them in the habits slice
     * would be alongside `checkins`, where they would need invalidating on
     * every month change and every re-check-in for a benefit no screen has.
     * Kept as an action rather than a direct service call so the connected
     * screens keep reaching data through one channel.
     */
    getCheckinProofs: (checkinId: string) => () => HabitCheckinsService
        .getProofs(checkinId).then((response: any) => {
            if (response?.isOfflineFallback) return undefined;
            return response.data?.proofs || [];
        }),

    createCheckin: (data: ICreateCheckinBody) => (dispatch: any) => HabitCheckinsService
        .create(data).then((response) => {
            dispatch({
                type: HabitsActionTypes.CREATE_CHECKIN,
                data: response.data,
            });
            // The check-in response carries the app-level daily streak as of this check-in,
            // including whether a celebration is owed. Storing it here means the celebration
            // runs off the same response that produced it rather than a follow-up fetch that
            // could resolve after the toast has already gone.
            if (response.data?.dailyStreak) {
                dispatch({
                    type: HabitsActionTypes.SET_DAILY_STREAK,
                    data: response.data.dailyStreak,
                });
            }
            return response.data;
        }),

    updateCheckin: (id: string, data: IUpdateCheckinBody) => (dispatch: any) => HabitCheckinsService
        .update(id, data).then((response) => {
            dispatch({
                type: HabitsActionTypes.UPDATE_CHECKIN,
                data: response.data,
            });
            return response.data;
        }),

    skipCheckin: (id: string, notes?: string) => (dispatch: any) => HabitCheckinsService
        .skip(id, notes).then((response) => {
            dispatch({
                type: HabitsActionTypes.SKIP_CHECKIN,
                data: response.data,
            });
            return response.data;
        }),

    // Share a check-in's proof photo publicly as a post. The response carries `sharedThoughtId`
    // (and the created `thought` on first share); the dispatch merges just that id onto the
    // matching check-in so the "shared" state shows without a refetch — see the SHARE_CHECKIN
    // reducer case, which is a merge rather than the full-object replace UPDATE_CHECKIN does.
    //
    // On a first share the post is also inserted at the head of the active-thoughts stream, the
    // way `createThought` does for a composed post. The server activates it for the author
    // too, so the next feed fetch agrees — but the feed is otherwise fed by the distributor, and
    // an author whose own share is not in front of them the moment it succeeds reads it as a
    // failed share. `content` is a redux-persist whitelisted slice, so the row survives a cold
    // start until the server copy replaces it.
    shareCheckin: (id: string, message?: string) => (dispatch: any) => HabitCheckinsService
        .share(id, message).then((response) => {
            dispatch({
                type: HabitsActionTypes.SHARE_CHECKIN,
                data: { id, sharedThoughtId: response.data?.sharedThoughtId },
            });
            const thought = response.data?.thought;
            if (thought?.id && !response.data?.alreadyShared) {
                dispatch({
                    type: ContentActionTypes.INSERT_ACTIVE_THOUGHTS,
                    data: [thought],
                });
            }
            return response.data;
        }),

    // Daily streak (app-level, across all habits)
    getDailyStreak: (timeZone?: string) => (dispatch: any) => DailyStreakService
        .getMine(timeZone).then((response: any) => {
            if (response?.isOfflineFallback) return undefined;
            dispatch({
                type: HabitsActionTypes.GET_DAILY_STREAK,
                data: response.data,
            });
            return response.data;
        }),

    /**
     * Gate today's celebration server-side, then clear it locally. Dispatched optimistically:
     * the screen has already been shown, so a failed write must not leave the queue believing
     * a celebration is still owed and re-showing it on the next foreground.
     */
    markDailyStreakCelebrated: (date: string, timeZone?: string) => (dispatch: any) => {
        dispatch({ type: HabitsActionTypes.DAILY_STREAK_CELEBRATED, data: { date } });
        return DailyStreakService.markCelebrated(date, timeZone).then((response: any) => response?.data);
    },

    acknowledgePlacement: (periodId: string) => (dispatch: any) => {
        dispatch({ type: HabitsActionTypes.ACKNOWLEDGE_PLACEMENT, data: { periodId } });
        return DailyStreakService.acknowledgePlacement(periodId).then((response: any) => response?.data);
    },

    // Streaks
    getUserStreaks: (isActive?: boolean) => (dispatch: any) => StreaksService
        .getUserStreaks(isActive).then((response: any) => {
            if (response?.isOfflineFallback) return undefined;
            dispatch({
                type: HabitsActionTypes.GET_USER_STREAKS,
                data: response.data,
            });
            return response.data;
        }),

    getActiveStreaks: () => (dispatch: any) => StreaksService.getActiveStreaks().then((response: any) => {
        if (response?.isOfflineFallback) return undefined;
        dispatch({
            type: HabitsActionTypes.GET_ACTIVE_STREAKS,
            data: response.data,
        });
        return response.data;
    }),

    getStreakByHabit: (habitGoalId: string) => (dispatch: any) => StreaksService
        .getByHabit(habitGoalId).then((response: any) => {
            if (response?.isOfflineFallback) return undefined;
            dispatch({
                type: HabitsActionTypes.GET_STREAK_BY_HABIT,
                data: response.data,
            });
            return response.data;
        }),

    getMilestones: () => (dispatch: any) => StreaksService.getMilestones().then((response: any) => {
        if (response?.isOfflineFallback) return undefined;
        dispatch({
            type: HabitsActionTypes.GET_MILESTONES,
            data: response.data,
        });
        return response.data;
    }),

    useGraceDay: (id: string) => (dispatch: any) => StreaksService.useGraceDay(id).then((response) => {
        dispatch({
            type: HabitsActionTypes.USE_GRACE_DAY,
            data: response.data,
        });
        return response.data;
    }),

    // Tracked habits (solo/personal)
    getUserHabits: (status?: 'active' | 'archived', timeZone?: string) => (dispatch: any) => {
        dispatch({ type: HabitsActionTypes.HABITS_LOADING });
        return UserHabitsService.getUserHabits(status, timeZone).then((response: any) => {
            if (response?.isOfflineFallback) return undefined;
            dispatch({
                type: HabitsActionTypes.GET_USER_HABITS,
                data: response.data,
            });
            return response.data;
        }).finally(() => {
            dispatch({ type: HabitsActionTypes.HABITS_LOADED });
        });
    },

    getUserHabitEligibility: () => (dispatch: any) => UserHabitsService.getEligibility()
        .then((response: any) => {
            if (response?.isOfflineFallback) return undefined;
            dispatch({
                type: HabitsActionTypes.GET_USER_HABIT_ELIGIBILITY,
                data: response.data,
            });
            return response.data;
        }),

    startUserHabit: (data: ICreateUserHabitBody) => (dispatch: any) => UserHabitsService.create(data)
        .then((response: any) => {
            dispatch({
                type: HabitsActionTypes.CREATE_USER_HABIT,
                data: response.data,
            });
            return response.data;
        }),

    archiveUserHabit: (id: string) => (dispatch: any) => UserHabitsService.archive(id)
        .then((response: any) => {
            dispatch({
                type: HabitsActionTypes.ARCHIVE_USER_HABIT,
                data: response.data,
            });
            return response.data;
        }),

    restoreUserHabit: (id: string) => (dispatch: any) => UserHabitsService.restore(id)
        .then((response: any) => {
            dispatch({
                type: HabitsActionTypes.RESTORE_USER_HABIT,
                data: response.data,
            });
            return response.data;
        }),

    // Returns the updated habit detail (or throws the axios error so the caller
    // can read a 403 `solo-locked` / 402 cap payload and route accordingly). The
    // reducer merges the detail the same way archive/restore do.
    continueSoloUserHabit: (id: string) => (dispatch: any) => UserHabitsService.continueSolo(id)
        .then((response: any) => {
            dispatch({
                type: HabitsActionTypes.CONTINUE_SOLO_USER_HABIT,
                data: response.data,
            });
            return response.data;
        }),

    /**
     * Pause / resume a habit. Both answer with `{ habit, ... }` (the full detail under `habit`),
     * which the reducer merges in; the rest of the body — the reminder dates, or whether a resume
     * was an undo — is returned for the screen to describe. A 409 rejects with the axios error so
     * the caller can read `error` / `pauseAvailableOn`.
     */
    pauseUserHabit: (id: string, data: { timeZone?: string } = {}) => (dispatch: any) => UserHabitsService.pause(id, data)
        .then((response: any) => {
            dispatch({
                type: HabitsActionTypes.PAUSE_USER_HABIT,
                data: response.data?.habit,
            });
            return response.data;
        }),

    resumeUserHabit: (id: string, data: { timeZone?: string } = {}) => (dispatch: any) => UserHabitsService.resume(id, data)
        .then((response: any) => {
            dispatch({
                type: HabitsActionTypes.RESUME_USER_HABIT,
                data: response.data?.habit,
            });
            return response.data;
        }),

    /**
     * Flip one or more of a habit's notification categories.
     *
     * Send only what changed. The endpoint writes a partial, so a screen that
     * knows about three categories cannot reset a fourth it has never heard of —
     * which is what keeps an older install from undoing a preference set on a
     * newer one. The reducer merges the returned row the same way archive does.
     */
    updateHabitNotificationPreferences: (
        id: string,
        data: IUserHabitNotificationPreferencesBody,
    ) => (dispatch: any) => UserHabitsService.updateNotificationPreferences(id, data)
        .then((response: any) => {
            dispatch({
                type: HabitsActionTypes.UPDATE_USER_HABIT_NOTIFICATION_PREFERENCES,
                data: response.data,
            });
            return response.data;
        }),

    // Journal
    /**
     * Pass `before` to page. The reducer appends rather than replaces when a
     * cursor was supplied, so a paged load cannot wipe the feed the user is
     * already scrolled into.
     */
    getJournalFeed: (options: { before?: string | null; limit?: number } = {}) => (dispatch: any) => {
        if (!options.before) {
            dispatch({ type: HabitsActionTypes.HABITS_LOADING });
        }
        return JournalService.getFeed(options).then((response: any) => {
            if (response?.isOfflineFallback) return undefined;
            dispatch({
                type: options.before
                    ? HabitsActionTypes.APPEND_JOURNAL_FEED
                    : HabitsActionTypes.GET_JOURNAL_FEED,
                data: response.data,
            });
            return response.data;
        }).finally(() => {
            if (!options.before) {
                dispatch({ type: HabitsActionTypes.HABITS_LOADED });
            }
        });
    },

    createJournalEntry: (data: ICreateJournalEntryBody) => (dispatch: any) => JournalService.create(data)
        .then((response: any) => {
            dispatch({
                type: HabitsActionTypes.CREATE_JOURNAL_ENTRY,
                data: response.data,
            });
            return response.data;
        }),

    updateJournalEntry: (id: string, data: IUpdateJournalEntryBody) => (dispatch: any) => JournalService
        .update(id, data).then((response: any) => {
            dispatch({
                type: HabitsActionTypes.UPDATE_JOURNAL_ENTRY,
                data: response.data,
            });
            return response.data;
        }),

    deleteJournalEntry: (id: string) => (dispatch: any) => JournalService.delete(id)
        .then((response: any) => {
            dispatch({
                type: HabitsActionTypes.DELETE_JOURNAL_ENTRY,
                data: { id },
            });
            return response.data;
        }),

    // Lifetime founder offer
    getLifetimeOffer: () => (dispatch: any) => HabitsLifetimeService.getOffer()
        .then((response: any) => {
            if (response?.isOfflineFallback) return undefined;
            dispatch({
                type: HabitsActionTypes.GET_LIFETIME_OFFER,
                data: response.data,
            });
            return response.data;
        }),

    /**
     * Returns the granted access levels alongside the purchase so the caller
     * can refresh the user record — the entitlement lives on the user, not in
     * habits state, and the paywall must not linger after a successful buy.
     */
    verifyLifetimePurchase: (data: IVerifyLifetimePurchaseBody) => (dispatch: any) => HabitsLifetimeService
        .verifyPurchase(data).then((response: any) => {
            dispatch({
                type: HabitsActionTypes.VERIFY_LIFETIME_PURCHASE,
                data: response.data,
            });
            return response.data;
        }),

    // Premium subscription offer
    getPremiumOffer: () => (dispatch: any) => HabitsPremiumService.getOffer()
        .then((response: any) => {
            if (response?.isOfflineFallback) return undefined;
            dispatch({
                type: HabitsActionTypes.GET_PREMIUM_OFFER,
                data: response.data,
            });
            return response.data;
        }),

    /**
     * Returns the granted access levels alongside the subscription so the caller
     * can refresh the user record — the entitlement lives on the user, not in
     * habits state, and the paywall must not linger after a successful subscribe.
     */
    verifyPremiumPurchase: (data: IVerifyPremiumPurchaseBody) => (dispatch: any) => HabitsPremiumService
        .verifyPurchase(data).then((response: any) => {
            dispatch({
                type: HabitsActionTypes.VERIFY_PREMIUM_PURCHASE,
                data: response.data,
            });
            return response.data;
        }),

    // Reset
    reset: () => (dispatch: any) => {
        dispatch({ type: HabitsActionTypes.RESET_HABITS });
    },
};

export default Habits;
