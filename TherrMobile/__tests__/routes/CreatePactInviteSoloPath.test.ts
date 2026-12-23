import { it, describe, expect } from '@jest/globals';
import {
    canAdvanceFromPartnerStep,
    getBackTarget,
    getFinalAction,
    getInitialStep,
    getNextStep,
    isOpenPactShortcut,
    isSoloReview,
    offersNoInviteeRoutes,
    selectionChangeClearsNoInviteeChoice,
} from '../../main/routes/Pacts/wizardSteps';

/**
 * The create-habit wizard's partner step, locked and unlocked.
 *
 * Friends with Habits requires you to bring people with you before you can
 * track a habit alone — that mandatory invite is the growth loop. The wizard is
 * the only creation flow, so its partner step is where the requirement is
 * actually enforced on the client.
 *
 * The rule has two halves and both are easy to break:
 *   - Locked, the step must not advance without a partner. Letting it through
 *     walks the user to a review step whose submit button the server will 403.
 *   - Unlocked, it must advance with nobody selected, or the unlock the user
 *     earned by inviting three friends buys them nothing.
 */
describe('leaving the partner step', () => {
    it('always advances once a partner is chosen', () => {
        expect(canAdvanceFromPartnerStep(1, false)).toBe(true);
        expect(canAdvanceFromPartnerStep(1, true)).toBe(true);
    });

    it('blocks an empty selection while solo is locked', () => {
        // The growth loop. Without this the invite requirement is unenforced on
        // the client and the user only discovers it at the 403.
        expect(canAdvanceFromPartnerStep(0, false)).toBe(false);
    });

    it('allows an empty selection once solo is unlocked', () => {
        expect(canAdvanceFromPartnerStep(0, true)).toBe(true);
    });
});

describe('wizard step transitions', () => {
    const pact = { isSoloMode: false, canCreateSolo: false };
    const unlockedPact = { isSoloMode: false, canCreateSolo: true };
    const solo = { isSoloMode: true, canCreateSolo: true };
    const lockedSolo = { isSoloMode: true, canCreateSolo: false };

    it('walks pick → configure → partners → review in the normal pact flow', () => {
        expect(getNextStep('pick', pact)).toBe('configure');
        expect(getNextStep('configure', pact)).toBe('partners');
        expect(getNextStep('partners', pact)).toBe('review');
    });

    it('always passes through configure, even for a solo entry', () => {
        // Configure is where the cadence and savings target are chosen. Skipping it would
        // bring back the original problem — a habit created without the user ever seeing
        // that its schedule could be changed.
        expect(getNextStep('pick', solo)).toBe('configure');
        expect(getNextStep('pick', lockedSolo)).toBe('configure');
    });

    it('skips the partner step for an unlocked solo entry', () => {
        expect(getNextStep('configure', solo)).toBe('review');
    });

    it('ignores solo mode while still locked', () => {
        // Solo mode is a shortcut through a door the user already opened, never
        // a way around the lock. A stale deep link or an affordance rendered
        // before eligibility loaded must fall back to the partner step rather
        // than delivering them to a review they cannot submit.
        expect(getNextStep('configure', lockedSolo)).toBe('partners');
    });

    it('leaves the wizard when going back from the first step', () => {
        expect(getBackTarget('pick', pact)).toBe('exit');
        expect(getBackTarget('pick', solo)).toBe('exit');
    });

    it('returns from configure to the habit list', () => {
        expect(getBackTarget('configure', pact)).toBe('pick');
        expect(getBackTarget('configure', solo)).toBe('pick');
    });

    it('steps back through the partner step in the pact flow', () => {
        expect(getBackTarget('review', pact)).toBe('partners');
        expect(getBackTarget('review', unlockedPact)).toBe('partners');
        expect(getBackTarget('partners', pact)).toBe('configure');
    });

    it('skips back over the partner step for an unlocked solo entry', () => {
        // Symmetry with the forward skip. Landing on the partner step going backwards
        // would strand the user on the picker they deliberately bypassed.
        expect(getBackTarget('review', solo)).toBe('configure');
    });

    it('steps back into the partner step when solo mode was ignored', () => {
        // It was rendered on the way forward, so it must be there on the way
        // back — otherwise back-then-next silently loops.
        expect(getBackTarget('review', lockedSolo)).toBe('partners');
    });
});

describe('wizard final action', () => {
    it('sends invites when partners were selected', () => {
        expect(getFinalAction(1)).toBe('send');
        expect(getFinalAction(5)).toBe('send');
    });

    it('starts a personal habit when nobody was selected', () => {
        // The label and the handler are chosen from this together — a
        // "Send invite" button that sends to nobody either no-ops or errors,
        // and both read to the user as a broken button.
        expect(getFinalAction(0)).toBe('startSolo');
    });

    it('treats the review as solo purely on the partner count', () => {
        // Deliberately not keyed on `isSoloMode`: a user who opened the partner
        // picker, selected someone, then changed their mind and deselected must
        // land in exactly the same place as one who never opened it.
        expect(isSoloReview(0)).toBe(true);
        expect(isSoloReview(1)).toBe(false);
    });
});

/**
 * The wizard opened on a habit the user already tracks — the invite ask after a first check-in,
 * and the way back into a solo habit whose free week has ended (#3010). There is nothing to pick
 * or configure, and nobody selected would mean nothing to do.
 */
describe('create-habit wizard — inviting to an existing habit', () => {
    const existing = { isSoloMode: false, canCreateSolo: true, isExistingHabit: true };

    it('opens on the partner step', () => {
        expect(getInitialStep(existing)).toBe('partners');
        expect(getInitialStep({ isSoloMode: false, canCreateSolo: true })).toBe('pick');
    });

    it('leaves the wizard on back from the partner step, which is the first one it rendered', () => {
        expect(getBackTarget('partners', existing)).toBe('exit');
        expect(getBackTarget('review', existing)).toBe('partners');
    });

    it('requires a partner even for a user unlocked for solo habits', () => {
        expect(canAdvanceFromPartnerStep(0, true, true)).toBe(false);
        expect(canAdvanceFromPartnerStep(1, true, true)).toBe(true);
    });
});

/**
 * Open pacts with nobody invited. This is the route for someone with no friends on the app to
 * find a partner, so it must not depend on the solo unlock, which is earned by inviting friends.
 * Before it existed, the only way to open a pact was a switch shown after choosing a friend.
 */
describe('posting an open pact with nobody invited', () => {
    it('leaves the partner step with nobody selected, locked or not, new habit or existing', () => {
        expect(canAdvanceFromPartnerStep(0, false, false, true)).toBe(true);
        expect(canAdvanceFromPartnerStep(0, false, true, true)).toBe(true);
        expect(canAdvanceFromPartnerStep(0, true, true, true)).toBe(true);
    });

    it('posts an open pact rather than starting a solo habit', () => {
        expect(getFinalAction(0, true)).toBe('postOpen');
        expect(getFinalAction(0, false)).toBe('startSolo');
        expect(isSoloReview(0, true)).toBe(false);
    });

    it('still sends the invites when partners are selected on an open pact', () => {
        expect(getFinalAction(2, true)).toBe('send');
        expect(isSoloReview(2, true)).toBe(false);
    });
});

/**
 * "Find me a pact buddy": nobody selected, and the server pairs the user with the next person on
 * the same habit (users-service handlers/pactBuddies.ts). Like an open pact it is the route for
 * someone with no friends on the app, so the solo unlock must not stand in front of it.
 */
describe('create-habit wizard — pact buddy', () => {
    it('leaves the partner step with nobody selected, unlock or not', () => {
        expect(canAdvanceFromPartnerStep(0, false, false, false, true)).toBe(true);
    });

    it('asks for a buddy rather than starting solo or posting an open pact', () => {
        expect(getFinalAction(0, false, true)).toBe('findBuddy');
        expect(getFinalAction(0, true, true)).toBe('findBuddy');
        expect(isSoloReview(0, false, true)).toBe(false);
    });

    it('sends invites instead once someone is selected', () => {
        expect(getFinalAction(1, false, true)).toBe('send');
    });
});

/** "Invite with a link" (#3009): for a friend who is not on the app, so it needs nobody selected. */
describe('create-habit wizard — invite with a link', () => {
    it('shares a link rather than starting solo, and sends invites once someone is selected', () => {
        expect(getFinalAction(0, false, false, true)).toBe('shareLink');
        expect(isSoloReview(0, false, false, true)).toBe(false);
        expect(getFinalAction(1, false, false, true)).toBe('send');
    });
});

// #3308: with friends selected the review always sends invites, so the "no one to invite?" rows
// must not be offered, and a buddy / open-only choice must not outlive a change of selection.
describe('create-habit wizard — no-invitee routes vs a selection', () => {
    it('offers find-a-buddy and post-an-open-pact only while nobody is selected', () => {
        expect(offersNoInviteeRoutes(0)).toBe(true);
        expect(offersNoInviteeRoutes(1)).toBe(false);
        expect(offersNoInviteeRoutes(3)).toBe(false);
    });

    it('drops the choice when the selection crosses to or from nobody', () => {
        expect(selectionChangeClearsNoInviteeChoice(0, 1)).toBe(true);
        expect(selectionChangeClearsNoInviteeChoice(1, 0)).toBe(true);
        expect(selectionChangeClearsNoInviteeChoice(2, 3)).toBe(false);
        expect(selectionChangeClearsNoInviteeChoice(3, 2)).toBe(false);
    });

    it('selecting friends, unselecting them all and pressing Next never lands on a buddy or open-only review', () => {
        // A buddy / open choice made with nobody selected, then a friend selected and unselected.
        let isBuddyPact = true;
        let isOpenPact = true;
        let count = 0;
        [1, 0].forEach((next) => {
            if (selectionChangeClearsNoInviteeChoice(count, next)) {
                isBuddyPact = false;
                isOpenPact = false;
            }
            count = next;
        });
        expect(getFinalAction(count, isOpenPact, isBuddyPact)).toBe('startSolo');
        // Locked users stay on the partner step rather than reaching a review they did not choose.
        expect(canAdvanceFromPartnerStep(count, false, false, isOpenPact, isBuddyPact)).toBe(false);
    });
});

/**
 * Open-pact mode: the wizard entered from a "start an open pact" button (the dashboard's open-pacts
 * card, the open pacts list). There is nobody to pick, so the partner step is skipped both ways, and
 * — unlike solo mode — without the invite unlock, which an open pact is exempt from.
 */
describe('open-pact mode', () => {
    const locked = { isSoloMode: false, canCreateSolo: false, isOpenPactMode: true };

    it('skips the partner step forward and back, even while locked', () => {
        expect(getNextStep('pick', locked)).toBe('configure');
        expect(getNextStep('configure', locked)).toBe('review');
        expect(getBackTarget('review', locked)).toBe('configure');
    });

    it('lands on the open-only review, not a solo one', () => {
        expect(getFinalAction(0, true)).toBe('postOpen');
        expect(isSoloReview(0, true)).toBe(false);
    });

    it('does not apply to an existing habit, which opens on the partner step', () => {
        const existing = { ...locked, isExistingHabit: true };
        expect(isOpenPactShortcut(existing)).toBe(false);
        expect(getInitialStep(existing)).toBe('partners');
        expect(getBackTarget('review', existing)).toBe('partners');
    });

    it('leaves the ordinary wizard alone when off', () => {
        const off = { isSoloMode: false, canCreateSolo: false, isOpenPactMode: false };
        expect(getNextStep('configure', off)).toBe('partners');
        expect(getBackTarget('review', off)).toBe('partners');
    });
});
