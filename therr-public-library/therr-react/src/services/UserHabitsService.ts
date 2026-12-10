/* eslint-disable class-methods-use-this */
import axios from 'axios';

export interface ICreateUserHabitGoalBody {
    name: string;
    description?: string;
    category?: string;
    emoji?: string;
    goalType?: string;
    frequencyType?: string;
    frequencyCount?: number;
    targetDaysOfWeek?: number[];
}

/**
 * Either point at an existing habit goal, or supply one to create and track in
 * the same request. The second form keeps the "track this on my own" branch of
 * the pact wizard to a single call, so a failure cannot strand a habit goal
 * with nothing tracking it.
 */
export interface ICreateUserHabitBody {
    habitGoalId?: string;
    goal?: ICreateUserHabitGoalBody;
}

/**
 * The per-habit notification switches. Partial on purpose: send only what the
 * user changed, so a client that predates a category cannot reset it.
 *
 * `notifyPartnerActivity` is the one people reach for first — it is what turns
 * off "your partner missed a day, send them a nudge?" while leaving the user's
 * own reminders alone.
 */
export interface IUserHabitNotificationPreferencesBody {
    notifyReminders?: boolean;
    notifyStreakAlerts?: boolean;
    notifyPartnerActivity?: boolean;
    notifyPactUpdates?: boolean;
}

class UserHabitsService {
    /**
     * `timeZone` is the device's IANA zone. Each habit's `weekProgress` and `pause` describe the
     * user's own "today", which the service only knows from the account's saved zone; without this
     * an account that never saved one gets its rest days for the service's fallback zone.
     */
    getUserHabits = (status?: 'active' | 'archived', timeZone?: string) => {
        const params = new URLSearchParams();
        if (status) params.append('status', status);
        if (timeZone) params.append('timeZone', timeZone);
        const queryString = params.toString() ? `?${params.toString()}` : '';

        return axios({
            method: 'get',
            url: `/users-service/habits/user-habits${queryString}`,
        });
    };

    getEligibility = () => axios({
        method: 'get',
        url: '/users-service/habits/user-habits/eligibility',
    });

    create = (data: ICreateUserHabitBody) => axios({
        method: 'post',
        url: '/users-service/habits/user-habits',
        data,
    });

    archive = (id: string) => axios({
        method: 'put',
        url: `/users-service/habits/user-habits/${id}/archive`,
    });

    restore = (id: string) => axios({
        method: 'put',
        url: `/users-service/habits/user-habits/${id}/restore`,
    });

    /**
     * Keep a habit whose invite went unanswered as a solo one: abandons the
     * outstanding pact and re-gates on the solo-unlock threshold. A 403
     * `solo-locked` (with `invitedCount`/`requiredCount`) means the caller has
     * not invited enough distinct people yet — the client renders progress rather
     * than treating it as a hard error.
     */
    continueSolo = (id: string) => axios({
        method: 'put',
        url: `/users-service/habits/user-habits/${id}/continue-solo`,
    });

    /**
     * Pause a habit: its streak holds, it spends no freezes, it cannot break the overall daily
     * streak, and its reminders stop until the user resumes or checks in. A 409 carries `error`:
     * `habit-already-paused`, `habit-pause-cooldown` (with `pauseAvailableOn`) or `habit-archived`.
     *
     * `timeZone` is the device zone, used only when the account has no saved one.
     */
    pause = (id: string, data: { timeZone?: string } = {}) => axios({
        method: 'put',
        url: `/users-service/habits/user-habits/${id}/pause`,
        data,
    });

    /** Resume a paused habit. From today it counts again; the paused days stay excused. */
    resume = (id: string, data: { timeZone?: string } = {}) => axios({
        method: 'put',
        url: `/users-service/habits/user-habits/${id}/resume`,
        data,
    });

    /**
     * The user finished the share sheet for their invite link from their solo-grace habit
     * (#3267). Counts as one invite toward keeping that habit; idempotent. 404 when `id` is not
     * the caller's grace habit. Answers `{ soloGrace }`.
     */
    markSoloGraceInviteShared = (id: string) => axios({
        method: 'post',
        url: `/users-service/habits/user-habits/${id}/invite-shared`,
    });

    updateNotificationPreferences = (id: string, data: IUserHabitNotificationPreferencesBody) => axios({
        method: 'put',
        url: `/users-service/habits/user-habits/${id}/notification-preferences`,
        data,
    });
}

export default new UserHabitsService();
