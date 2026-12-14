import { it, describe, expect, jest } from '@jest/globals';
import React from 'react';
import renderer, { act } from 'react-test-renderer';

jest.mock('react-native-vector-icons/FontAwesome5', () => ({
    __esModule: true,
    default: () => null,
}));

// Imported after the mock: the card pulls in react-native-vector-icons at module scope.
import PactCard from '../../main/components/Habits/PactCard';
import { getPactInviteDetails } from '../../main/components/Habits/pactInviteDetails';

/**
 * An invite awaiting the user's answer shows how often, when it starts and how many have
 * joined (#3461), from real data only: a field the server did not send is left out.
 */

const translate = (key: string, params?: any) => (params
    ? `${key}:${JSON.stringify(params)}`
    : key);

const themeHabits: any = {
    colors: {
        alertSuccess: '#0a0',
        alertWarning: '#fa0',
        onSurface: '#111',
        onSurfaceMuted: '#888',
        onBrand: '#fff',
        textGray: '#666',
    },
    styles: new Proxy({}, { get: (_target, key) => ({ styleKey: key }) }),
};

const invite: any = {
    id: 'pact-1',
    creatorUserId: 'friend',
    habitGoalId: 'goal-1',
    habitGoalName: 'Morning run',
    pactType: 'accountability',
    status: 'active',
    durationDays: 30,
    startDate: '2026-12-14T12:00:00.000Z',
    habitGoalFrequencyType: 'weekly',
    habitGoalFrequencyCount: 3,
    habitGoalTargetDaysOfWeek: [],
    activeMemberCount: 3,
};

const render = (pact: any, props: any = {}) => {
    let tree: renderer.ReactTestRenderer | undefined;
    act(() => {
        tree = renderer.create(
            <PactCard
                pact={pact}
                currentUserId="me"
                themeHabits={themeHabits}
                translate={translate}
                {...props}
            />,
        );
    });
    return tree as renderer.ReactTestRenderer;
};

describe('getPactInviteDetails', () => {
    it('returns how often, starts and members when the server sends them', () => {
        const details = getPactInviteDetails(invite, translate);

        expect(details.map((d) => d.key)).toEqual(['howOften', 'starts', 'members']);
        expect(details[0].value).toBe('pages.habits.frequency.weekly:{"count":3}');
        expect(details[1].value).not.toBe('');
        expect(details[2].value).toBe('pages.pacts.inviteDetails.joined:{"count":3}');
    });

    it('labels a fixed-weekday habit by its days, which outrank frequencyType', () => {
        const [howOften] = getPactInviteDetails({ ...invite, habitGoalTargetDaysOfWeek: [1, 3] }, translate);

        expect(howOften.value).toBe('pages.habits.daysOfWeekShort.mon, pages.habits.daysOfWeekShort.wed');
    });

    it('uses the singular for one member', () => {
        const details = getPactInviteDetails({ ...invite, activeMemberCount: 1 }, translate);

        expect(details.find((d) => d.key === 'members')?.value).toBe('pages.pacts.inviteDetails.joinedOne');
    });

    // A 1:1 invite has no start date until it is accepted, and an older server sends no
    // cadence or count: omit, never guess.
    it('omits each field the server did not send', () => {
        expect(getPactInviteDetails({ ...invite, startDate: null }, translate).map((d) => d.key))
            .toEqual(['howOften', 'members']);
        expect(getPactInviteDetails({
            ...invite,
            habitGoalFrequencyType: undefined,
            activeMemberCount: undefined,
        }, translate).map((d) => d.key)).toEqual(['starts']);
        expect(getPactInviteDetails({ ...invite, activeMemberCount: 0 }, translate).map((d) => d.key))
            .toEqual(['howOften', 'starts']);
    });
});

describe('PactCard invite details', () => {
    it('shows the strip on an invite awaiting an answer', () => {
        const tree = render(invite, { onAccept: () => undefined, onDecline: () => undefined });

        expect(tree.root.findAllByProps({ testID: 'pact-card-invite-details' }).length).toBeGreaterThan(0);
        expect(tree.root.findAllByProps({ testID: 'pact-card-invite-detail-members' }).length).toBeGreaterThan(0);
    });

    it('does not show it on a pact the user is already in', () => {
        const tree = render(invite);

        expect(tree.root.findAllByProps({ testID: 'pact-card-invite-details' })).toHaveLength(0);
    });

    it('renders no empty strip when the server sent none of the fields', () => {
        const tree = render({
            ...invite,
            startDate: null,
            habitGoalFrequencyType: undefined,
            activeMemberCount: undefined,
        }, { onAccept: () => undefined, onDecline: () => undefined });

        expect(tree.root.findAllByProps({ testID: 'pact-card-invite-details' })).toHaveLength(0);
    });
});
