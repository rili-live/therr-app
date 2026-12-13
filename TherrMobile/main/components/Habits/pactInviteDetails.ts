import { getCadenceLabel } from '../../routes/Pacts/cadenceOptions';
import { formatCalendarDate } from '../../utilities/formatCalendarDate';

/**
 * The fields the pending-invite list adds for the invite card (#3461).
 *
 * Declared here rather than read off `therr-react/types`' `IPact`, for the same reason
 * `cadenceOptions.IWeekProgress` is: the shared types ship with the users-service change on
 * `general`, and importing them would leave this branch uncompilable until that merges down.
 * Every field is optional, so against an older server the strip simply shows less.
 */
export interface IPactInviteDetailFields {
    habitGoalFrequencyType?: string | null;
    habitGoalFrequencyCount?: number | null;
    habitGoalTargetDaysOfWeek?: number[] | null;
    startDate?: string | null;
    activeMemberCount?: number | null;
}

export interface IPactInviteDetail {
    key: 'howOften' | 'starts' | 'members';
    label: string;
    value: string;
}

/**
 * How often, when it starts and how many have joined, for an invite awaiting the user's answer.
 *
 * A field the server did not send is left out, never guessed: a 1:1 invite has no start date
 * until it is accepted, and a server that predates #3461 sends no cadence or member count.
 */
export const getPactInviteDetails = (
    pact: IPactInviteDetailFields,
    translate: (key: string, params?: any) => string,
): IPactInviteDetail[] => {
    const details: IPactInviteDetail[] = [];

    if (pact.habitGoalFrequencyType) {
        details.push({
            key: 'howOften',
            label: translate('pages.pacts.inviteDetails.howOften'),
            value: getCadenceLabel({
                frequencyType: pact.habitGoalFrequencyType,
                frequencyCount: pact.habitGoalFrequencyCount,
                targetDaysOfWeek: pact.habitGoalTargetDaysOfWeek,
            }, translate),
        });
    }

    const startDate = formatCalendarDate(pact.startDate, translate);
    if (startDate) {
        details.push({
            key: 'starts',
            label: translate('pages.pacts.inviteDetails.starts'),
            value: startDate,
        });
    }

    const memberCount = Number(pact.activeMemberCount);
    if (Number.isInteger(memberCount) && memberCount > 0) {
        details.push({
            key: 'members',
            label: translate('pages.pacts.inviteDetails.members'),
            value: memberCount === 1
                ? translate('pages.pacts.inviteDetails.joinedOne')
                : translate('pages.pacts.inviteDetails.joined', { count: memberCount }),
        });
    }

    return details;
};
