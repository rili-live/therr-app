import { parseHabitDeepLink } from '../../main/utilities/habitDeepLink';

// #3286 — what a retention email's button opens.
describe('parseHabitDeepLink', () => {
    const ID = '2a8f9c1e-7b3d-4a2e-9f11-6c5d4e3b2a10';

    it('routes the email link to the habit with the check-in highlighted, and keeps its UTM', () => {
        expect(parseHabitDeepLink(
            `https://habits.therr.com/habits/${ID}?checkin=1&utm_source=email&utm_medium=retention&utm_campaign=comeback`,
        )).toEqual({
            habitGoalId: ID,
            highlightCheckin: true,
            utm: { source: 'email', medium: 'retention', campaign: 'comeback' },
        });
    });

    it('opens the habit without a highlight when there is no check-in intent', () => {
        expect(parseHabitDeepLink(`https://habits.therr.com/habits/${ID}`)).toEqual({
            habitGoalId: ID, highlightCheckin: false, utm: {},
        });
    });

    it('ignores other hosts and paths', () => {
        expect(parseHabitDeepLink(`https://www.therr.com/habits/${ID}`)).toBeNull();
        expect(parseHabitDeepLink('https://habits.therr.com/habits/not-a-uuid')).toBeNull();
        expect(parseHabitDeepLink(`https://habits.therr.com/app/habits/${ID}x`)).toBeNull();
        expect(parseHabitDeepLink(undefined)).toBeNull();
    });
});
