import { it, describe, expect } from '@jest/globals';
import { IPact } from 'therr-react/types';
import isPactInviteAwaitingResponse, { getSentInviteState, isOpenPactAwaitingPartners, isPactWithoutInvitee } from '../../main/utilities/pactInviteState';

/**
 * Pact invite response-gating regression tests.
 *
 * A prior version of the pact screens gated Accept/Decline on
 * `pact.partnerUserId === currentUserId && pact.status === 'pending'`. That
 * column is only populated for 1:1 invites — group invites (created via
 * `partnerUserIds`) leave it null and track membership in `pact_members`, so
 * group invitees had no way to accept anywhere in the app. It also hid the
 * actions once another invitee had accepted first, since that flips the pact
 * itself to `active` while the remaining member invites are still pending.
 *
 * This mirrors the authorization in users-service `src/handlers/pacts.ts`.
 */

const ME = 'user-me';
const CREATOR = 'user-creator';

const buildPact = (overrides: Partial<IPact> = {}): IPact => ({
    id: 'pact-1',
    creatorUserId: CREATOR,
    habitGoalId: 'goal-1',
    pactType: 'accountability',
    status: 'pending',
    durationDays: 30,
    createdAt: '2026-07-01T00:00:00.000Z',
    updatedAt: '2026-07-01T00:00:00.000Z',
    ...overrides,
} as IPact);

const buildMember = (userId: string, role: 'creator' | 'partner', status: string) => ({
    id: `member-${userId}`,
    pactId: 'pact-1',
    userId,
    role,
    status,
    totalCheckins: 0,
    completedCheckins: 0,
    currentStreak: 0,
    longestStreak: 0,
});

describe('isPactInviteAwaitingResponse', () => {
    it('recognizes a 1:1 invite addressed to this user', () => {
        const pact = buildPact({ partnerUserId: ME });

        expect(isPactInviteAwaitingResponse(pact, ME)).toBe(true);
    });

    it('recognizes a group invite where partnerUserId is null', () => {
        const pact = buildPact({
            partnerUserId: undefined,
            members: [
                buildMember(CREATOR, 'creator', 'accepted'),
                buildMember(ME, 'partner', 'pending'),
            ],
        } as Partial<IPact>);

        expect(isPactInviteAwaitingResponse(pact, ME)).toBe(true);
    });

    it('still offers a response when another invitee already activated the pact', () => {
        const pact = buildPact({
            status: 'active',
            partnerUserId: undefined,
            members: [
                buildMember(CREATOR, 'creator', 'accepted'),
                buildMember('user-other', 'partner', 'accepted'),
                buildMember(ME, 'partner', 'pending'),
            ],
        } as Partial<IPact>);

        expect(isPactInviteAwaitingResponse(pact, ME)).toBe(true);
    });

    it('does not offer a response once this user has accepted', () => {
        const pact = buildPact({
            status: 'active',
            partnerUserId: ME,
            members: [
                buildMember(CREATOR, 'creator', 'accepted'),
                buildMember(ME, 'partner', 'accepted'),
            ],
        } as Partial<IPact>);

        expect(isPactInviteAwaitingResponse(pact, ME)).toBe(false);
    });

    it.each(['abandoned', 'expired', 'completed'] as const)('does not offer a response on a pact that has %s', (status) => {
        // Declining a 1:1 invite ends the pact but left the member row `pending`, so the app went on
        // offering an Accept the server always refused.
        const pact = buildPact({
            status,
            partnerUserId: ME,
            members: [
                buildMember(CREATOR, 'creator', 'active'),
                buildMember(ME, 'partner', 'pending'),
            ],
        } as Partial<IPact>);

        expect(isPactInviteAwaitingResponse(pact, ME)).toBe(false);
    });

    it('does not offer a response to the pact creator', () => {
        const pact = buildPact({
            partnerUserId: ME,
            members: [
                buildMember(CREATOR, 'creator', 'accepted'),
                buildMember(ME, 'partner', 'pending'),
            ],
        } as Partial<IPact>);

        expect(isPactInviteAwaitingResponse(pact, CREATOR)).toBe(false);
    });

    it('does not offer a response to a non-participant', () => {
        const pact = buildPact({ partnerUserId: ME });

        expect(isPactInviteAwaitingResponse(pact, 'user-stranger')).toBe(false);
    });

    it('handles a missing pact or user id', () => {
        expect(isPactInviteAwaitingResponse(undefined, ME)).toBe(false);
        expect(isPactInviteAwaitingResponse(buildPact({ partnerUserId: ME }), undefined)).toBe(false);
    });
});

/**
 * Sent-invite state drives the Sent tab, which absorbed the nudge + recovery
 * affordances from the retired MyPacts screen. The nudge button must disappear
 * once a nudge has been sent (the service enforces a 7-day cooldown and would
 * reject a second one), and the "invite someone else" escape hatch must only
 * appear after a nudge has gone unanswered for a day.
 */
describe('getSentInviteState', () => {
    const HOUR = 60 * 60 * 1000;
    const NOW = Date.UTC(2026, 6, 30, 12, 0, 0);

    const buildSentPact = (partnerOverrides: Record<string, any> = {}): IPact => buildPact({
        creatorUserId: ME,
        partnerUserId: 'user-partner',
        members: [
            { ...buildMember(ME, 'creator', 'accepted') },
            {
                ...buildMember('user-partner', 'partner', 'pending'),
                invitedAt: new Date(NOW - (3 * 24 * HOUR)).toISOString(),
                ...partnerOverrides,
            },
        ],
    } as Partial<IPact>);

    it('offers a nudge when none has been sent', () => {
        const state = getSentInviteState(buildSentPact(), ME, NOW);

        expect(state.canNudge).toBe(true);
        expect(state.nudgeSentRecently).toBe(false);
        expect(state.showRecoveryPath).toBe(false);
        expect(state.partnerMember?.userId).toBe('user-partner');
        expect(state.invitedAt.getTime()).toBe(NOW - (3 * 24 * HOUR));
    });

    it('acknowledges a recent nudge instead of offering another', () => {
        const state = getSentInviteState(
            buildSentPact({ nudgedAt: new Date(NOW - (2 * HOUR)).toISOString() }),
            ME,
            NOW,
        );

        expect(state.canNudge).toBe(false);
        expect(state.nudgeSentRecently).toBe(true);
        expect(state.showRecoveryPath).toBe(false);
    });

    it('offers the recovery path once a nudge is a day old with no answer', () => {
        const state = getSentInviteState(
            buildSentPact({ nudgedAt: new Date(NOW - (25 * HOUR)).toISOString() }),
            ME,
            NOW,
        );

        expect(state.canNudge).toBe(false);
        expect(state.nudgeSentRecently).toBe(false);
        expect(state.showRecoveryPath).toBe(true);
    });

    it('falls back to the pact createdAt when the member row has no invitedAt', () => {
        const pact = buildPact({
            creatorUserId: ME,
            createdAt: new Date(NOW - (5 * HOUR)).toISOString(),
        });

        const state = getSentInviteState(pact, ME, NOW);

        expect(state.partnerMember).toBeUndefined();
        expect(state.invitedAt.getTime()).toBe(NOW - (5 * HOUR));
        expect(state.canNudge).toBe(true);
    });

    // A decline leaves the pact pending while somebody else can still accept, with the closed row on it.
    it('follows the invitee who can still answer, not the one who declined', () => {
        const pact = buildSentPact({ status: 'left', nudgedAt: new Date(NOW - (25 * HOUR)).toISOString() });
        pact.members?.push({
            ...buildMember('user-second', 'partner', 'pending'),
            invitedAt: new Date(NOW - (2 * HOUR)).toISOString(),
        } as any);

        const state = getSentInviteState(pact, ME, NOW);

        expect(state.partnerMember?.userId).toBe('user-second');
        expect(state.invitedAt.getTime()).toBe(NOW - (2 * HOUR));
        expect(state.canNudge).toBe(true);
    });

    it('names nobody when the only invitee declined and the pact waits on its share link', () => {
        const state = getSentInviteState(buildSentPact({ status: 'left' }), ME, NOW);

        expect(state.partnerMember).toBeUndefined();
    });
});

/**
 * An open pact posted with nobody invited is waiting for a stranger to ask to join, not for an
 * invite to be accepted. Treating it as a sent invite badged it "Awaiting acceptance" and pitched
 * other open pacts with "No answer yet?" to a creator who had invited no one.
 */
describe('isOpenPactAwaitingPartners', () => {
    it('is true for a pending open pact with only its creator', () => {
        const pact = buildPact({
            isOpen: true,
            members: [buildMember(CREATOR, 'creator', 'active')],
        } as Partial<IPact>);

        expect(isOpenPactAwaitingPartners(pact)).toBe(true);
    });

    it('is false once a 1:1 partner is invited', () => {
        expect(isOpenPactAwaitingPartners(buildPact({ isOpen: true, partnerUserId: ME }))).toBe(false);
    });

    it('is false while a group invite is pending', () => {
        const pact = buildPact({
            isOpen: true,
            members: [buildMember(CREATOR, 'creator', 'active'), buildMember(ME, 'partner', 'pending')],
        } as Partial<IPact>);

        expect(isOpenPactAwaitingPartners(pact)).toBe(false);
    });

    it('is true again when the only invitee declined', () => {
        const pact = buildPact({
            isOpen: true,
            members: [buildMember(CREATOR, 'creator', 'active'), buildMember(ME, 'partner', 'declined')],
        } as Partial<IPact>);

        expect(isOpenPactAwaitingPartners(pact)).toBe(true);
    });

    it('is false for a closed pact or one that has started', () => {
        expect(isOpenPactAwaitingPartners(buildPact({ isOpen: false }))).toBe(false);
        expect(isOpenPactAwaitingPartners(buildPact({ isOpen: true, status: 'active' }))).toBe(false);
        expect(isOpenPactAwaitingPartners(undefined)).toBe(false);
    });
});

describe('isPactWithoutInvitee', () => {
    const creator: any = { userId: 'me', role: 'creator', status: 'active' };
    const pact = (overrides: any = {}): any => ({ id: 'p', status: 'pending', creatorUserId: 'me', members: [creator], ...overrides });

    it('is true for a pending pact holding only its creator', () => {
        expect(isPactWithoutInvitee(pact())).toBe(true);
        expect(isPactWithoutInvitee(pact({ members: [creator, { userId: 'sam', role: 'partner', status: 'removed' }] }))).toBe(true);
    });

    it('is false once anyone is invited, or once the pact is running', () => {
        expect(isPactWithoutInvitee(pact({ members: [creator, { userId: 'sam', role: 'partner', status: 'pending' }] }))).toBe(false);
        expect(isPactWithoutInvitee(pact({ partnerUserId: 'sam' }))).toBe(false);
        expect(isPactWithoutInvitee(pact({ status: 'active' }))).toBe(false);
    });

    it('is false while the member rows have not loaded', () => {
        expect(isPactWithoutInvitee(pact({ members: undefined }))).toBe(false);
        expect(isPactWithoutInvitee(undefined)).toBe(false);
    });
});

// #3885: the server never sets `nudgedAt` for a partner it could not reach.
describe('getSentInviteState with unreachable partners', () => {
    const HOUR = 60 * 60 * 1000;
    const NOW = Date.UTC(2026, 6, 30, 12, 0, 0);
    const buildSentPact = (partners: any[]): IPact => buildPact({
        creatorUserId: ME,
        members: [buildMember(ME, 'creator', 'active'), ...partners],
    } as Partial<IPact>);
    const a = buildMember('a', 'partner', 'pending');
    const c = buildMember('c', 'partner', 'pending');
    const nudged = (hoursAgo: number) => ({ ...c, nudgedAt: new Date(NOW - (hoursAgo * HOUR)).toISOString() });

    it('offers someone else once the only invitee is unreachable', () => {
        const state = getSentInviteState(buildSentPact([a]), ME, NOW, ['a']);

        expect(state.canNudge).toBe(false);
        expect(state.showRecoveryPath).toBe(true);
        expect(state.partnerMember?.userId).toBe('a');
    });

    it('brings the nudge back for someone added to the pact', () => {
        const state = getSentInviteState(buildSentPact([a, c]), ME, NOW, ['a']);

        expect(state.canNudge).toBe(true);
        expect(state.showRecoveryPath).toBe(false);
        expect(state.partnerMember?.userId).toBe('c');
    });

    it('follows the nudged partner, not the unreachable one listed first', () => {
        const recent = getSentInviteState(buildSentPact([a, nudged(2)]), ME, NOW, ['a']);
        expect(recent.canNudge).toBe(false);
        expect(recent.nudgeSentRecently).toBe(true);
        expect(recent.showRecoveryPath).toBe(false);

        const dayOld = getSentInviteState(buildSentPact([a, nudged(25)]), ME, NOW, ['a']);
        expect(dayOld.canNudge).toBe(false);
        expect(dayOld.showRecoveryPath).toBe(true);
    });
});
