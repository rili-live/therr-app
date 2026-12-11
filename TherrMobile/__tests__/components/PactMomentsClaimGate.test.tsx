import {
    it, describe, expect, jest, beforeEach,
} from '@jest/globals';
import React from 'react';
import renderer, { act } from 'react-test-renderer';

const mockClaim = jest.fn();
jest.mock('../../main/utilities/pactMoments', () => ({
    claimPactMoments: (...args: any[]) => (mockClaim as any)(...args),
    getCheckedInPartnerIds: (pact: any, me: string) => pact.members
        .filter((m: any) => m.userId !== me && m.checkedInToday)
        .map((m: any) => m.userId),
    isEveryoneCheckedInToday: (pact: any) => pact.members.every((m: any) => m.checkedInToday),
}));

import usePactMoments, { IPactMoments } from '../../main/components/Habits/usePactMoments';

/**
 * #3435: PactDetail used to claim the day's together moment as soon as the pact loaded, while the
 * screen was still sliding in and the badge sat below the fold, so the only showing was spent
 * unseen. The claim now waits for `canClaim`, and `isClaimResolved` tells the screen when it may
 * render the badge without it standing settled first and then having to replay.
 */

const pact: any = {
    id: 'pact-1',
    members: [
        { userId: 'me', status: 'active', checkedInToday: true },
        { userId: 'ana', status: 'active', checkedInToday: true },
    ],
};

const flushPromises = () => new Promise<void>((resolve) => { setImmediate(resolve); });

const renderHook = (canClaim: boolean) => {
    const seen: { current: IPactMoments | null } = { current: null };
    const Probe = ({ allow }: { allow: boolean }) => {
        seen.current = usePactMoments(pact, 'me', true, allow);
        return null;
    };
    let tree: renderer.ReactTestRenderer;
    act(() => {
        tree = renderer.create(<Probe allow={canClaim} />);
    });
    return {
        seen,
        allow: () => act(() => { tree.update(<Probe allow />); }),
    };
};

describe('usePactMoments claim gate', () => {
    beforeEach(() => {
        mockClaim.mockReset();
        mockClaim.mockImplementation(() => Promise.resolve({ newArrivalIds: ['ana'], playTogether: true }));
    });

    it('reports the settled state but claims nothing while the screen is still arriving', async () => {
        const { seen } = renderHook(false);
        await act(flushPromises);

        expect(mockClaim).not.toHaveBeenCalled();
        expect(seen.current).toMatchObject({
            isTogether: true, playTogether: false, arrivalIds: [], isClaimResolved: false,
        });
    });

    it('claims once allowed, and only then plays the moments', async () => {
        const { seen, allow } = renderHook(false);
        allow();
        await act(flushPromises);

        expect(mockClaim).toHaveBeenCalledTimes(1);
        expect(seen.current).toMatchObject({
            isTogether: true, playTogether: true, arrivalIds: ['ana'], isClaimResolved: true,
        });
    });

    it('claims straight away by default, as the dashboard card always has', async () => {
        const { seen } = renderHook(true);
        await act(flushPromises);

        expect(mockClaim).toHaveBeenCalledTimes(1);
        expect(seen.current?.isClaimResolved).toBe(true);
    });
});
