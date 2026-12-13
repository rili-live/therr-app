import axios from 'axios';

export interface IBuddyQuestCompletion {
    /** Whether this win paid the bonus point; false once today's point is earned. */
    awarded: boolean;
    bonusXp: number;
    localDate: string;
}

interface ICompleteQuestParams {
    /** The device zone; the server uses it only when the account has no saved zone. */
    timeZone?: string | null;
    score: number;
    durationMs: number;
    enemiesDefeated: number;
}

/**
 * Buddy Quest's one server call: report a win. The server pays one bonus point the first time
 * per local day (see users-service handlers/buddyQuest.ts). Mobile-only, so it lives here rather
 * than in therr-react.
 */
class BuddyQuestService {
    completeQuest = ({ timeZone, ...result }: ICompleteQuestParams) => axios({
        method: 'post',
        url: '/users-service/habits/buddy-quest/me/completed',
        data: timeZone ? { ...result, timeZone } : result,
    });
}

export default new BuddyQuestService();
