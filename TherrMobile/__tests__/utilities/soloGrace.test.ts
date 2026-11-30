import { it, describe, expect } from '@jest/globals';
import {
    getSoloGraceCountdownDays,
    getSoloGraceDays,
    getSoloGraceDaysLeft,
    isFirstHabitGraceAvailable,
    readSoloGraceEnded,
    getSoloGraceShareCreditTarget,
    readSoloGraceLockOnCheckin,
    resetInvitePromptsForTests,
    shouldPromptInviteAfterCheckin,
} from '../../main/utilities/soloGrace';

/**
 * The first-habit solo grace, as the app reads it (#3010). The server decides; these pin that
 * the app only ever reads what it was told, and that a server predating the grace — which sends
 * none of the fields — reads as "no grace" everywhere.
 */
describe('soloGrace', () => {
    const eligibility = (overrides: any = {}): any => ({
        canCreateSolo: true,
        activeHabitCount: 0,
        isAtHabitLimit: false,
        habitLimit: 3,
        ...overrides,
    });

    it('offers the first habit only when the server says the grace is unused and solo is on', () => {
        expect(isFirstHabitGraceAvailable(eligibility({ isSoloGraceAvailable: true }), true)).toBe(true);
        expect(isFirstHabitGraceAvailable(eligibility({ isSoloGraceAvailable: true }), false)).toBe(false);
        expect(isFirstHabitGraceAvailable(eligibility({ isSoloGraceAvailable: false }), true)).toBe(false);
    });

    // canCreateSolo alone is not the signal: an invites-unlocked user has it too, and for them the
    // overlay should keep offering a pact, not "your first habit".
    it('reads a server predating the grace as no grace, even with canCreateSolo', () => {
        expect(isFirstHabitGraceAvailable(eligibility(), true)).toBe(false);
        expect(isFirstHabitGraceAvailable(undefined, true)).toBe(false);
    });

    it('reports the free days and the days left from the server', () => {
        const now = new Date('2026-10-08T12:00:00Z');
        const spent = eligibility({
            soloGraceDays: 7,
            soloGrace: { endsAt: '2026-10-10T06:00:00Z', hasEnded: false, isLocked: false },
        });

        expect(getSoloGraceDays(spent)).toBe(7);
        expect(getSoloGraceDaysLeft(spent, now)).toBe(2);
        expect(getSoloGraceDaysLeft(eligibility({ soloGrace: { endsAt: '2026-10-01T00:00:00Z' } }), now)).toBe(0);
        expect(getSoloGraceDaysLeft(eligibility(), now)).toBeNull();
        expect(getSoloGraceDays(eligibility())).toBeNull();
    });

    it('recognises the grace-ended refusal and nothing else', () => {
        const refusal = { response: { status: 403, data: { error: 'solo-grace-ended', habitGoalId: 'goal-1', requiredCount: 1 } } };

        expect(readSoloGraceEnded(refusal)).toEqual({ habitGoalId: 'goal-1', requiredCount: 1 });
        expect(readSoloGraceEnded({ response: { status: 403, data: { error: 'solo-locked' } } })).toBeNull();
        expect(readSoloGraceEnded({ response: { status: 402, data: { error: 'habit-limit-reached' } } })).toBeNull();
        expect(readSoloGraceEnded(new Error('network'))).toBeNull();
    });

    // #3267: nothing used to count down to the end of the grace; the user found out from a 403.
    describe('countdown', () => {
        const now = new Date('2026-11-29T12:00:00Z');
        const spentGrace = (endsInHours: number, overrides: any = {}) => eligibility({
            soloGraceDays: 7,
            soloGraceKeepInviteCount: 1,
            invitedCount: 0,
            soloGrace: {
                userHabitId: 'uh-1',
                habitGoalId: 'goal-1',
                endsAt: new Date(now.getTime() + endsInHours * 60 * 60 * 1000).toISOString(),
                hasEnded: false,
                isLocked: false,
            },
            ...overrides,
        });

        it('shows at two days left or fewer, on the grace habit', () => {
            expect(getSoloGraceCountdownDays(spentGrace(40), { habitGoalId: 'goal-1', now })).toBe(2);
            expect(getSoloGraceCountdownDays(spentGrace(10), { habitGoalId: 'goal-1', now })).toBe(1);
            expect(getSoloGraceCountdownDays(spentGrace(10), { now })).toBe(1);
        });

        it('is absent further out', () => {
            expect(getSoloGraceCountdownDays(spentGrace(60), { habitGoalId: 'goal-1', now })).toBe(null);
        });

        it('is absent for an entitled user, whose eligibility carries no grace', () => {
            expect(getSoloGraceCountdownDays(spentGrace(10, { soloGrace: null, isSoloUnlockedByEntitlement: true }), { now }))
                .toBe(null);
        });

        it('is absent on a habit backed by a pact, and on any other habit', () => {
            expect(getSoloGraceCountdownDays(spentGrace(10), { habitGoalId: 'goal-1', isPactBacked: true, now })).toBe(null);
            expect(getSoloGraceCountdownDays(spentGrace(10), { habitGoalId: 'goal-2', now })).toBe(null);
        });

        it('is absent once an invite was sent or the link shared', () => {
            expect(getSoloGraceCountdownDays(spentGrace(10, { invitedCount: 1 }), { now })).toBe(null);
            const shared = spentGrace(10);
            shared.soloGrace.hasSharedInvite = true;
            expect(getSoloGraceCountdownDays(shared, { now })).toBe(null);
        });
    });

    describe('the soft lock on a successful check-in', () => {
        it('reads a locked grace off the 201 and nothing else', () => {
            expect(readSoloGraceLockOnCheckin({ id: 'c', soloGrace: { isLocked: true, habitGoalId: 'g', userHabitId: 'uh' } }))
                .toEqual({ habitGoalId: 'g', userHabitId: 'uh' });
            expect(readSoloGraceLockOnCheckin({ id: 'c', soloGrace: { isLocked: false, habitGoalId: 'g' } })).toBe(null);
            expect(readSoloGraceLockOnCheckin({ id: 'c' })).toBe(null);
            expect(readSoloGraceLockOnCheckin(undefined)).toBe(null);
        });

        it('asks for the invite at most once per habit per day', () => {
            resetInvitePromptsForTests();
            expect(shouldPromptInviteAfterCheckin('g', '2026-11-29')).toBe(true);
            expect(shouldPromptInviteAfterCheckin('g', '2026-11-29')).toBe(false);
            expect(shouldPromptInviteAfterCheckin('g', '2026-11-30')).toBe(true);
            expect(shouldPromptInviteAfterCheckin('h', '2026-11-29')).toBe(true);
        });
    });

    describe('crediting a shared invite link', () => {
        const withGrace = (overrides: any = {}, grace: any = {}) => eligibility({
            soloGraceKeepInviteCount: 1,
            invitedCount: 0,
            soloGrace: { userHabitId: 'uh-1', habitGoalId: 'g', hasEnded: false, isLocked: false, ...grace },
            ...overrides,
        });

        it('credits the grace habit while it can still lock', () => {
            expect(getSoloGraceShareCreditTarget(withGrace())).toBe('uh-1');
            expect(getSoloGraceShareCreditTarget(withGrace({}, { hasEnded: true, isLocked: true }))).toBe('uh-1');
        });

        it('credits nothing when a share would change nothing', () => {
            expect(getSoloGraceShareCreditTarget(withGrace({}, { hasSharedInvite: true }))).toBe(null);
            expect(getSoloGraceShareCreditTarget(withGrace({ invitedCount: 1 }))).toBe(null);
            expect(getSoloGraceShareCreditTarget(eligibility({ soloGrace: null }))).toBe(null);
        });
    });
});
