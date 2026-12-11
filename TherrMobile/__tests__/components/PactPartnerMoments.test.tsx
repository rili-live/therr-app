import {
    it, describe, expect, jest,
} from '@jest/globals';
import React from 'react';
import { Text } from 'react-native';
import * as Reanimated from 'react-native-reanimated';
import renderer, { act } from 'react-test-renderer';

jest.mock('react-native-vector-icons/FontAwesome5', () => ({ __esModule: true, default: () => null }));
jest.mock('react-native-vector-icons/MaterialIcons', () => ({ __esModule: true, default: () => null }));
jest.mock('../../main/components/BaseAvatar', () => ({ Avatar: () => null }));
jest.mock('../../main/utilities/content', () => ({ getUserImageUri: () => '' }));
jest.mock('../../main/utilities/rewardFeedback', () => ({
    triggerClaimPressFeedback: jest.fn(),
    triggerClaimSuccessFeedback: jest.fn(),
}));

import PactMemberRow from '../../main/components/Habits/PactMemberRow';
import PactTogetherBadge from '../../main/components/Habits/PactTogetherBadge';
import NudgePoke from '../../main/components/Habits/NudgePoke';
import { IPactMoments, PactMomentsObserver } from '../../main/components/Habits/usePactMoments';

/**
 * Pact partner moments (#3423) at the component level. The frames are native and collapsed by the
 * Reanimated mock; what is checked here is what renders, and that an older server's missing
 * `checkedInToday` renders exactly as before, with no ring and no badge.
 */

const themeHabits: any = {
    colors: {
        alertSuccess: '#2e7d32', textGray: '#666', primary3: '#1C7F8A', brand: '#1C7F8A', surface: '#fff', onBrand: '#fff', onSurface: '#111',
    },
    styles: new Proxy({}, { get: (_target, key) => ({ styleKey: key }) }),
};
const translate = (key: string) => key;

const member = (checkedInToday?: boolean): any => ({
    id: 'm-a', userId: 'a', firstName: 'Ana', status: 'active', role: 'partner', currentStreak: 3, checkedInToday,
});

const renderRow = (props: any) => {
    let tree: renderer.ReactTestRenderer;
    act(() => {
        tree = renderer.create(
            <PactMemberRow onPress={() => {}} themeHabits={themeHabits} translate={translate} {...props} />,
        );
    });
    return tree!;
};

describe('PactMemberRow partner arrival', () => {
    it('gives a checked-in partner the ring, settled or arriving', () => {
        expect(renderRow({ member: member(true) }).root.findAllByProps({ testID: 'pact-member-checked-in-ring' }).length).toBeGreaterThan(0);
        expect(renderRow({ member: member(true), isArrival: true }).root.findAllByProps({ testID: 'pact-member-checked-in-ring' }).length)
            .toBeGreaterThan(0);
    });

    it('shows no ring for a partner not yet checked in', () => {
        expect(renderRow({ member: member(false), isArrival: true }).root.findAllByProps({ testID: 'pact-member-checked-in-ring' })).toHaveLength(0);
    });

    it('renders an older server (undefined) with no ring and no today badge', () => {
        const tree = renderRow({ member: member(undefined), isArrival: true });
        expect(tree.root.findAllByProps({ testID: 'pact-member-checked-in-ring' })).toHaveLength(0);
        expect(tree.root.findAllByProps({ accessibilityLabel: 'pages.pacts.memberCheckedInToday' })).toHaveLength(0);
        expect(tree.root.findAllByProps({ accessibilityLabel: 'pages.pacts.memberNotCheckedInToday' })).toHaveLength(0);
    });
});

describe('PactTogetherBadge', () => {
    const members: any[] = [
        { userId: 'me', firstName: 'Zed' },
        { userId: 'a', firstName: 'Ana' },
    ];

    const labels = (tree: renderer.ReactTestRenderer) => tree.root.findAllByType(Text)
        .map((node) => [].concat(node.props.children).join(''));

    it('names the pair, settled', () => {
        let tree: renderer.ReactTestRenderer;
        act(() => {
            tree = renderer.create(<PactTogetherBadge members={members} play={false} colors={themeHabits.colors} translate={translate} />);
        });
        expect(labels(tree!)).toContain('pages.pacts.togetherTodayPair');
        expect(labels(tree!)).toContain('Z');
    });

    it('names a group of three', () => {
        let tree: renderer.ReactTestRenderer;
        act(() => {
            tree = renderer.create(
                <PactTogetherBadge members={[...members, { userId: 'b', firstName: 'Bo' }]} play colors={themeHabits.colors} translate={translate} />,
            );
        });
        expect(labels(tree!)).toContain('pages.pacts.togetherTodayGroup');
    });

    // Whether to play is read from storage after the badge mounts. It used to mount settled in the
    // meantime, so there was nothing left to animate and the avatars never met.
    it('stays hidden while it is not known whether the moment already played', () => {
        const rowOpacity = (tree: renderer.ReactTestRenderer) => Object.assign(
            {},
            ...[(tree.toJSON() as any).props.style].flat(Infinity).filter(Boolean),
        ).opacity;
        const badge = (props: any) => (
            <PactTogetherBadge members={members} colors={themeHabits.colors} translate={translate} {...props} />
        );
        let tree: renderer.ReactTestRenderer;
        act(() => { tree = renderer.create(badge({ play: false, isPending: true })); });
        expect(rowOpacity(tree!)).toBe(0);

        // Played earlier today: it shows, standing still.
        act(() => { tree.update(badge({ play: false, isPending: false })); });
        act(() => { tree.update(badge({ play: false, isPending: false })); });
        expect(rowOpacity(tree!)).toBe(1);
    });

    it('is pending until the claim answers, then plays in the same update', async () => {
        const pact: any = {
            id: 'pact-1', status: 'active', members: [member(true), { ...member(true), userId: 'me' }],
        };
        const seen: IPactMoments[] = [];
        await act(async () => {
            renderer.create(<PactMomentsObserver pact={pact} currentUserId="me" onChange={(moments) => seen.push(moments)} />);
        });
        await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 0); }); });

        expect(seen[0]).toMatchObject({ isTogether: true, isTogetherPending: true, playTogether: false });
        expect(seen[seen.length - 1]).toMatchObject({ isTogetherPending: false, playTogether: true });
        expect(seen.some((moments) => !moments.isTogetherPending && !moments.playTogether)).toBe(false);
    });

    it('renders nothing with fewer than two members', () => {
        let tree: renderer.ReactTestRenderer;
        act(() => {
            tree = renderer.create(<PactTogetherBadge members={[members[0]]} play colors={themeHabits.colors} translate={translate} />);
        });
        expect(tree!.toJSON()).toBeNull();
    });
});

describe('NudgePoke', () => {
    it('fires a light haptic when it plays', () => {
        const feedback = jest.requireMock('../../main/utilities/rewardFeedback') as any;
        feedback.triggerClaimPressFeedback.mockClear();
        act(() => {
            renderer.create(<NudgePoke color="#000" />);
        });
        expect(feedback.triggerClaimPressFeedback).toHaveBeenCalledTimes(1);
    });

    // Reanimated's default under reduced motion is to skip to the end, which for a fade in and out is
    // "never shown". The poke's fade has to opt out of that.
    it('keeps its fade with reduced motion', () => {
        const withSequence = jest.spyOn(Reanimated, 'withSequence') as any;
        act(() => {
            renderer.create(<NudgePoke color="#000" />);
        });
        expect(withSequence.mock.calls[0][0]).toBe(Reanimated.ReduceMotion.Never);
        withSequence.mockRestore();
    });
});
