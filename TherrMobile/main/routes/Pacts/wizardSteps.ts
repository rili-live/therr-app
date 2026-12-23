/**
 * Step transitions for the create-habit wizard.
 *
 * Extracted from the route so the rules survive a refactor of the screen and
 * can be tested without the native module graph, the same reason
 * `routes/Habits/pactState.ts` lives apart from the dashboard.
 *
 * The rule that matters here is that the partner step is optional *only once
 * the user has unlocked solo habits* by inviting enough people. Before that,
 * choosing a partner is the only way forward — which is the app's growth loop
 * and is deliberate. What the unlock changes is that the requirement is finite
 * and visible: the wizard shows how many invites are left rather than simply
 * refusing to continue.
 */

/**
 * `pick` chooses what the habit is; `configure` is where it is made the user's own (name,
 * cadence, savings target). They used to be one screen, and everything after the template list
 * sat below the fold — most people picked a habit and tapped Next without ever learning the
 * schedule could be changed. Splitting them costs no taps: choosing a template advances on its
 * own, so the configure view's Next replaces the pick view's.
 */
export type WizardStep = 'pick' | 'configure' | 'partners' | 'review';

/** `exit` means leave the wizard entirely rather than move to another step. */
export type WizardBackTarget = WizardStep | 'exit';

/**
 * What the final button does. A wizard with nobody selected must not offer to
 * send invites — the button would either send none or fail, and both read as
 * broken.
 */
export type WizardFinalAction = 'send' | 'startSolo' | 'postOpen' | 'findBuddy' | 'shareLink';

export interface IWizardContext {
    /**
     * Entered from a "track on my own" affordance, which skips partner
     * selection outright rather than merely allowing it to be skipped.
     */
    isSoloMode: boolean;
    /**
     * Whether the user has met the invite threshold. Server-driven; the client
     * only mirrors it, since `POST /habits/user-habits` enforces it regardless.
     */
    canCreateSolo: boolean;
    /**
     * Opened on a habit the user already tracks, to invite a friend to it — the ask after a first
     * check-in, or the way back into a solo habit whose grace has ended. There is nothing to pick
     * or configure, so the wizard starts on the partner step and choosing someone is the point.
     */
    isExistingHabit?: boolean;
    /**
     * Entered from a "start an open pact" affordance (the dashboard's open-pacts card, the open
     * pacts list) and the server is known to support open pacts. The partner step is skipped: the
     * pact is posted for strangers on the same habit to ask to join, so there is nobody to pick.
     * Never applies to an existing habit, which opens on the partner step to invite someone to it.
     */
    isOpenPactMode?: boolean;
}

/** Where the wizard opens. */
export const getInitialStep = ({ isExistingHabit }: IWizardContext): WizardStep => (isExistingHabit ? 'partners' : 'pick');

/**
 * Solo mode is a shortcut through a door the user has already unlocked, never a
 * way around the lock. Entering it while still locked (a stale deep link, an
 * affordance rendered before eligibility loaded) falls back to the normal path
 * rather than delivering them to a review step they cannot submit.
 */
const isSoloShortcut = ({ isSoloMode, canCreateSolo }: IWizardContext): boolean => isSoloMode && canCreateSolo;

/**
 * Open-pact mode skips the partner step the same way solo mode does, but needs no unlock: an open
 * pact is exempt from it (see `canAdvanceFromPartnerStep`).
 */
export const isOpenPactShortcut = ({ isOpenPactMode, isExistingHabit }: IWizardContext): boolean => (
    !!isOpenPactMode && !isExistingHabit
);

export const getNextStep = (
    step: WizardStep,
    context: IWizardContext,
): WizardStep => {
    if (step === 'pick') {
        return 'configure';
    }

    if (step === 'configure') {
        return isSoloShortcut(context) || isOpenPactShortcut(context) ? 'review' : 'partners';
    }

    return 'review';
};

export const getBackTarget = (
    step: WizardStep,
    context: IWizardContext,
): WizardBackTarget => {
    switch (step) {
        case 'pick':
            return 'exit';
        case 'configure':
            return 'pick';
        case 'partners':
            // Nothing before it was rendered for an existing habit; back leaves.
            return context.isExistingHabit ? 'exit' : 'configure';
        case 'review':
        default:
            // Solo mode never rendered the partner step, so walking back into it would
            // strand the user on a picker they deliberately bypassed.
            return isSoloShortcut(context) || isOpenPactShortcut(context) ? 'configure' : 'partners';
    }
};

/**
 * Whether the user may leave the partner step.
 *
 * Picking someone always works. Continuing with nobody is the solo path, so it
 * requires the unlock — this is the client half of the rule the server enforces
 * on create, and the reason a locked user still gets the "choose a friend"
 * prompt rather than a dead end at the review step.
 *
 * On an existing habit nobody selected means nothing to do — the habit is
 * already tracked — so a partner is required there whatever the unlock says.
 *
 * An open pact is the exception to both: nobody selected, but a pact is still
 * created, for strangers on the same habit to ask to join. It is the route for
 * the user with no friends to invite, so it must not sit behind an unlock that
 * is earned by inviting friends. A pact buddy is the same route with the server
 * doing the pairing, and is exempt for the same reason.
 */
export const canAdvanceFromPartnerStep = (
    selectedPartnerCount: number,
    canCreateSolo: boolean,
    isExistingHabit = false,
    isOpenPact = false,
    isBuddyPact = false,
): boolean => selectedPartnerCount > 0 || isOpenPact || isBuddyPact || (canCreateSolo && !isExistingHabit);

/**
 * Whether the review step is reviewing a personal habit. Keyed on the partner
 * count rather than on `isSoloMode` so that clearing every partner on step 2
 * lands in the same place as entering solo mode did. Nobody selected on an open
 * pact is not solo: it creates a pact, just one with no invite in it yet.
 */
export const isSoloReview = (
    selectedPartnerCount: number,
    isOpenPact = false,
    isBuddyPact = false,
    isLinkPact = false,
): boolean => selectedPartnerCount === 0 && !isOpenPact && !isBuddyPact && !isLinkPact;

/**
 * `postOpen` creates a pact with no invitees, open to join requests. With
 * partners selected an open pact is still `send` — the invites go out and the
 * pact is opened alongside them.
 *
 * `findBuddy` asks the server to pair the user with the next person on the same
 * habit (users-service handlers/pactBuddies.ts). It wins over `postOpen`: the
 * two are chosen from separate rows on the partner step, and choosing one clears
 * the other, so both being set means the buddy row was the later tap.
 *
 * `shareLink` creates a pact and shares a link that puts the first friend to open it into that
 * pact (#3009). Its row clears the other two choices as well.
 */
export const getFinalAction = (
    selectedPartnerCount: number,
    isOpenPact = false,
    isBuddyPact = false,
    isLinkPact = false,
): WizardFinalAction => {
    if (selectedPartnerCount > 0) {
        return 'send';
    }
    if (isLinkPact) {
        return 'shareLink';
    }
    if (isBuddyPact) {
        return 'findBuddy';
    }
    return isOpenPact ? 'postOpen' : 'startSolo';
};

/**
 * Whether the partner step offers its rows for someone with nobody here to pick (invite with a
 * link, find a pact buddy, post an open pact). They answer a question that no longer applies once anyone is selected — and with friends
 * selected `getFinalAction` is `send`, so a tap on any would be silently ignored by the review.
 */
export const offersNoInviteeRoutes = (selectedPartnerCount: number): boolean => selectedPartnerCount === 0;

/**
 * Whether a change of selection must drop a link / buddy / open-only choice. Crossing to or from nobody
 * selected changes which review the partner step leads to, so a choice made in the other state
 * must not come back: select friends, unselect them all, press Next, and the user would otherwise
 * land on a buddy or open-only review they did not tap in that state.
 */
export const selectionChangeClearsNoInviteeChoice = (previousCount: number, nextCount: number): boolean => (
    previousCount !== nextCount && (previousCount === 0 || nextCount === 0)
);
