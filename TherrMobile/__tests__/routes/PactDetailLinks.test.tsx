import {
    it, describe, expect, jest, beforeEach,
} from '@jest/globals';

/**
 * PactDetail navigation-link regression tests.
 *
 * The pact detail screen used to be a dead end: it named the partner in the
 * comparison widget but exposed no way to reach their profile, no way to
 * message them, and no way to get from the pact back to the habit it tracks.
 *
 * Two details are easy to get wrong and are locked in here:
 *
 * 1. The habit link may only be offered when the pact's habit goal is in *this*
 *    user's goal list. Both partners share one `habitGoalId`, but
 *    `habit_goals` rows belong to their creator, so `HabitDetail` — which
 *    resolves off `habits.habitGoals` — renders "Habit not found" for an
 *    invited partner who never owned the goal.
 * 2. The members card lists the *other* members only. Rendering the current
 *    user would offer a "view profile"/"message" link pointed at themselves.
 */

jest.mock('react-native-blob-util', () => ({ fetch: jest.fn(), wrap: jest.fn() }));

jest.mock('../../main/utilities/pactLinkShare', () => ({
    ...(jest.requireActual('../../main/utilities/pactLinkShare') as any),
    sharePactLink: jest.fn(),
}));

jest.mock('react-native-toast-message', () => ({
    __esModule: true,
    default: { show: jest.fn() },
}));

jest.mock('../../main/utilities/permissionsOrchestrator', () => ({
    __esModule: true,
    default: { requestIfAppropriate: jest.fn() },
}));

jest.mock('@notifee/react-native', () => ({
    __esModule: true,
    default: {},
    AndroidImportance: { DEFAULT: 3, HIGH: 4, LOW: 2 },
    AndroidChannel: {},
}));

jest.mock('react-native-image-crop-picker', () => ({
    __esModule: true,
    default: { openPicker: jest.fn(), openCamera: jest.fn() },
}));

jest.mock('@react-native-firebase/analytics', () => ({
    __esModule: true,
    getAnalytics: jest.fn(() => ({})),
    logEvent: jest.fn(() => Promise.resolve()),
}));

jest.mock('react-native-permissions', () => ({
    __esModule: true,
    requestMultiple: jest.fn(() => Promise.resolve({})),
    checkMultiple: jest.fn(() => Promise.resolve({})),
    check: jest.fn(() => Promise.resolve('granted')),
    request: jest.fn(() => Promise.resolve('granted')),
    PERMISSIONS: { IOS: {}, ANDROID: {} },
    RESULTS: { GRANTED: 'granted', DENIED: 'denied', BLOCKED: 'blocked' },
}));

// Imported after the mocks above deliberately — PactDetail pulls in a chain of
// native modules at import time.
import Toast from 'react-native-toast-message';
import { PactsService } from 'therr-react/services';
import { sharePactLink } from '../../main/utilities/pactLinkShare';
import { PactDetail } from '../../main/routes/Pacts/PactDetail';
import PactTogetherBadge from '../../main/components/Habits/PactTogetherBadge';
import { PactMomentsObserver } from '../../main/components/Habits/usePactMoments';

const CURRENT_USER_ID = 'me';

const PARTNER: any = {
    id: 'member-2',
    pactId: 'pact-1',
    userId: 'partner-1',
    role: 'partner',
    status: 'active',
    userName: 'tyler',
    firstName: 'Tyler',
    totalCheckins: 0,
    completedCheckins: 0,
    currentStreak: 0,
    longestStreak: 0,
};

const ME: any = {
    id: 'member-1',
    pactId: 'pact-1',
    userId: CURRENT_USER_ID,
    role: 'creator',
    status: 'active',
    userName: 'me',
    firstName: 'Me',
    totalCheckins: 0,
    completedCheckins: 0,
    currentStreak: 0,
    longestStreak: 0,
};

const PACT: any = {
    id: 'pact-1',
    creatorUserId: CURRENT_USER_ID,
    habitGoalId: 'goal-1',
    pactType: 'accountability',
    status: 'active',
    durationDays: 30,
    startDate: '2026-08-01T00:00:00.000Z',
    endDate: '2026-08-31T00:00:00.000Z',
    createdAt: '2026-07-31T00:00:00.000Z',
    updatedAt: '2026-07-31T00:00:00.000Z',
    members: [ME, PARTNER],
};

const buildInstance = (habitsOverrides: any = {}) => {
    const navigate = jest.fn();
    const setParams = jest.fn();

    const props: any = {
        user: { settings: {}, details: { id: CURRENT_USER_ID } },
        habits: {
            habitGoals: [{ id: 'goal-1' }],
            pacts: [PACT],
            activePacts: [PACT],
            pendingInvites: [],
            ...habitsOverrides,
        },
        navigation: { navigate, setParams, setOptions: jest.fn() },
        route: { params: { pactId: 'pact-1' } },
        getPactDetails: jest.fn(() => Promise.resolve(PACT)),
        getUserGoals: jest.fn(() => Promise.resolve([])),
        acceptPact: jest.fn(() => Promise.resolve({})),
        declinePact: jest.fn(),
        abandonPact: jest.fn(),
    };

    const instance = new PactDetail(props);
    instance.setState = jest.fn();

    return { instance, navigate, setParams, props };
};

/** Collects every element in a rendered React tree, depth-first. */
const flattenElements = (node: any, collected: any[] = []): any[] => {
    if (Array.isArray(node)) {
        node.forEach((child) => flattenElements(child, collected));
        return collected;
    }
    if (!node || typeof node !== 'object') {
        return collected;
    }
    collected.push(node);
    flattenElements(node.props?.children, collected);
    return collected;
};

describe('PactDetail navigation links', () => {
    beforeEach(() => {
        jest.clearAllMocks();
    });

    it('navigates to the partner profile by user id', () => {
        const { instance, navigate } = buildInstance();

        instance.goToUserProfile(PARTNER.userId);

        expect(navigate).toHaveBeenCalledWith('ViewUser', {
            userInView: { id: 'partner-1' },
        });
    });

    it('opens a direct message thread with the params DirectMessage reads', () => {
        const { instance, navigate } = buildInstance();

        instance.goToDirectMessage(PARTNER);

        // DirectMessage titles its header off `connectionDetails.userName` and
        // keys its message list off `connectionDetails.id`.
        expect(navigate).toHaveBeenCalledWith('DirectMessage', {
            connectionDetails: { id: 'partner-1', userName: 'tyler' },
        });
    });

    it('navigates to the habit the pact tracks', () => {
        const { instance, navigate } = buildInstance();

        instance.goToHabitDetail('goal-1');

        expect(navigate).toHaveBeenCalledWith('HabitDetail', { habitGoalId: 'goal-1' });
    });

    it('offers the habit link when the user owns the pact habit goal', () => {
        const { instance } = buildInstance({ habitGoals: [{ id: 'goal-other' }, { id: 'goal-1' }] });

        expect(instance.getLinkableHabitGoalId(PACT)).toBe('goal-1');
    });

    it('withholds the habit link from a partner who does not own the goal', () => {
        const { instance } = buildInstance({ habitGoals: [{ id: 'goal-other' }] });

        expect(instance.getLinkableHabitGoalId(PACT)).toBeUndefined();
    });

    it('withholds the habit link before the goal list has loaded', () => {
        const { instance } = buildInstance({ habitGoals: undefined });

        expect(instance.getLinkableHabitGoalId(PACT)).toBeUndefined();
    });

    it('lists the other members and never the current user', () => {
        const { instance, navigate } = buildInstance();

        const card = instance.renderMembersCard(PACT, CURRENT_USER_ID);
        const memberRows = flattenElements(card).filter((el) => el.props?.member);

        expect(memberRows).toHaveLength(1);
        expect(memberRows[0].props.member.userId).toBe('partner-1');

        memberRows[0].props.onPress();
        expect(navigate).toHaveBeenCalledWith('ViewUser', {
            userInView: { id: 'partner-1' },
        });
    });

    it('renders no members card for a pact whose members have not loaded', () => {
        const { instance } = buildInstance();

        expect(instance.renderMembersCard({ ...PACT, members: undefined }, CURRENT_USER_ID)).toBeNull();
        expect(instance.renderMembersCard({ ...PACT, members: [ME] }, CURRENT_USER_ID)).toBeNull();
    });

    it('fetches habit goals alongside the pact so the habit link survives a cold open', () => {
        const { instance } = buildInstance();

        instance.handleRefresh();

        expect(instance.props.getPactDetails).toHaveBeenCalledWith('pact-1');
        expect(instance.props.getUserGoals).toHaveBeenCalled();
    });

    /**
     * Following a renewal chain re-points this screen instead of stacking a copy of itself. The new
     * id remounts it (`remountOnParamChange`, #3745), and the mount does the one load. Fetching here
     * too would either load the cycle twice or, reading `route.params` before the dispatch lands,
     * load the one being left.
     */
    describe('renewal lineage navigation', () => {
        it('points the screen at the other cycle and leaves the loading to the remount', () => {
            const { instance, setParams } = buildInstance();

            instance.goToPactDetail('pact-2');

            expect(setParams).toHaveBeenCalledWith({ pactId: 'pact-2' });
            expect(instance.props.getPactDetails).not.toHaveBeenCalled();
        });

        it('does the same for the cycle a renewal creates', async () => {
            const { instance, setParams } = buildInstance();
            instance.props.renewPact = jest.fn(() => Promise.resolve({ id: 'pact-2', durationDays: 30 }));

            await instance.handleRenew();

            expect(setParams).toHaveBeenCalledWith({ pactId: 'pact-2' });
            expect(instance.props.getPactDetails).not.toHaveBeenCalled();
        });

        it('leaves the next pact alone when an answer for this one arrives after the switch', async () => {
            const { instance, setParams, props } = buildInstance();
            props.navigation.goBack = jest.fn();
            props.renewPact = jest.fn(() => Promise.resolve({ id: 'pact-2', durationDays: 30 }));
            props.abandonPact = jest.fn(() => Promise.resolve({}));
            instance.componentWillUnmount();

            await instance.handleRenew();
            instance.state = { ...instance.state, confirmAction: 'abandon' };
            await instance.handleConfirmAction();
            await new Promise<void>((resolve) => { setImmediate(resolve); });

            expect(props.renewPact).toHaveBeenCalled();
            expect(props.abandonPact).toHaveBeenCalled();
            expect(setParams).not.toHaveBeenCalled();
            expect(props.navigation.goBack).not.toHaveBeenCalled();
        });

        it('still closes after abandoning a pact that was frozen behind other screens', async () => {
            const { instance, props } = buildInstance();
            props.navigation.goBack = jest.fn();
            props.abandonPact = jest.fn(() => Promise.resolve({}));
            instance.handleRefresh = jest.fn() as any;
            // Freezing and thawing unmounts and mounts the same instance
            instance.componentDidMount();
            instance.componentWillUnmount();
            instance.componentDidMount();

            instance.state = { ...instance.state, confirmAction: 'abandon' };
            await instance.handleConfirmAction();
            await new Promise<void>((resolve) => { setImmediate(resolve); });

            expect(props.navigation.goBack).toHaveBeenCalledTimes(1);
            instance.componentWillUnmount();
        });

        it('reloads when a push about the pact already on screen is tapped, and on nothing else', () => {
            const { instance, props } = buildInstance();

            instance.componentDidUpdate({ ...props, habits: {} });
            expect(props.getPactDetails).not.toHaveBeenCalled();

            instance.componentDidUpdate({ ...props, route: { params: { pactId: 'pact-1' } } });
            expect(props.getPactDetails).toHaveBeenCalledTimes(1);
            expect(props.getPactDetails).toHaveBeenCalledWith('pact-1');
        });

        it('still refetches the pact in route params on pull-to-refresh', () => {
            // RefreshControl calls onRefresh with no arguments, so the default
            // has to keep working.
            const { instance } = buildInstance();

            instance.handleRefresh();

            expect(instance.props.getPactDetails).toHaveBeenCalledWith('pact-1');
        });
    });
});

/**
 * Accepting a pact takes a habit slot, so at the free-tier cap the server
 * answers 402 with paywall metadata — the same refusal every other entry
 * point already routes to the offer. This screen used to swallow it as
 * "could not accept".
 */
describe('PactDetail accept at the habit cap', () => {
    const flushPromises = () => new Promise<void>((resolve) => { setImmediate(resolve); });

    beforeEach(() => {
        jest.clearAllMocks();
    });

    it('routes a 402 to the paywall with the accept named as the source', async () => {
        const { instance, navigate, props } = buildInstance();
        props.acceptPact.mockImplementation(() => Promise.reject({
            statusCode: 402,
            error: 'habit-limit-reached',
            limit: 5,
            upgradeRequired: true,
        }));

        instance.handleAccept();
        await flushPromises();

        expect(navigate).toHaveBeenCalledWith('UpgradePaywall', {
            reason: 'habit-limit-reached',
            limit: 5,
            source: 'pact-accept',
        });
        expect(Toast.show).not.toHaveBeenCalled();
    });

    it('still reports any other failure as an error', async () => {
        const { instance, navigate, props } = buildInstance();
        props.acceptPact.mockImplementation(() => Promise.reject({ statusCode: 500, message: 'SQL:PACTS:ERROR' }));

        instance.handleAccept();
        await flushPromises();

        expect(navigate).not.toHaveBeenCalledWith('UpgradePaywall', expect.anything());
        expect((Toast.show as any).mock.calls).toHaveLength(1);
        expect(((Toast.show as any).mock.calls[0][0] as any).type).toBe('error');
    });

    it('routes a renewal refused at the cap to the paywall and stays on the pact (#3743)', async () => {
        const { instance, navigate, props, setParams } = buildInstance();
        props.renewPact = jest.fn(() => Promise.reject({ statusCode: 402, error: 'habit-limit-reached', limit: 3 }));

        instance.handleRenew();
        await flushPromises();

        expect(navigate).toHaveBeenCalledWith('UpgradePaywall', {
            reason: 'habit-limit-reached',
            limit: 3,
            source: 'pact-renew',
        });
        expect(setParams).not.toHaveBeenCalled();
        expect(Toast.show).not.toHaveBeenCalled();
    });

    describe('renewing before the end, after the push was refused at the cap', () => {
        const DAY = 24 * 60 * 60 * 1000;
        const running = { ...PACT, endDate: new Date(Date.now() + 2 * DAY).toISOString() };
        const buildScreen = (params: any, pact: any = running) => {
            const { instance, props } = buildInstance({ pacts: [pact], activePacts: [pact] });
            props.route.params = { pactId: 'pact-1', ...params };
            const elements = flattenElements(instance.render());
            return {
                canRenew: elements.some((el) => el.props?.onPress === instance.handleRenew),
                canAbandon: elements.some((el) => el.props?.onPress === instance.handleAbandon),
                saysFinished: elements.some((el) => `${el.props?.children}`.includes('This pact has finished')),
            };
        };

        it('offers Renew next to Abandon, without saying the pact has finished', () => {
            expect(buildScreen({ renewEarlyPactId: 'pact-1' })).toEqual({ canRenew: true, canAbandon: true, saysFinished: false });
        });

        it('offers it on no other running pact', () => {
            expect(buildScreen({}).canRenew).toBe(false);
            // The params outlive a move to the next cycle, so the id has to match.
            expect(buildScreen({ renewEarlyPactId: 'pact-0' }).canRenew).toBe(false);
            expect(buildScreen({ renewEarlyPactId: 'pact-1' }, { ...running, supersededByPactId: 'pact-2' }).canRenew).toBe(false);
        });

        it('still says so once the pact has ended', () => {
            expect(buildScreen({}, PACT)).toEqual({ canRenew: true, canAbandon: false, saysFinished: true });
        });
    });

    it('still reports any other renewal failure as an error', async () => {
        const { instance, navigate, props } = buildInstance();
        props.renewPact = jest.fn(() => Promise.reject({ statusCode: 409, message: 'This pact has already been renewed' }));

        instance.handleRenew();
        await flushPromises();

        expect(navigate).not.toHaveBeenCalled();
        expect(((Toast.show as any).mock.calls[0][0] as any).text2).toBe('This pact has already been renewed');
    });

    it('re-reads the pact when an accept is refused, so a withdrawn invite stops offering it', async () => {
        const { instance, props } = buildInstance();
        props.acceptPact.mockImplementation(() => Promise.reject({ statusCode: 400, message: 'This pact is not pending' }));
        props.getPactDetails.mockClear();

        instance.handleAccept();
        await flushPromises();

        expect(props.getPactDetails).toHaveBeenCalledTimes(1);
    });
});

/**
 * The Play build can reach users before the open-pacts API reaches production. A server with open
 * pacts returns `isOpen` (NOT NULL) on every pact; an older one returns no such field. Without the
 * gate, the creator saw a switch that 404s and a "find an open pact" link to an always-empty list.
 */
describe('PactDetail open pacts against an older server', () => {
    const findOpenPactCard = (instance: any) => flattenElements(instance.render())
        .find((el) => el.props && 'canToggle' in el.props && 'joinRequests' in el.props);

    beforeEach(() => {
        jest.restoreAllMocks();
    });

    it('offers no open-pact controls on a pact without isOpen', () => {
        const pact = { ...PACT, status: 'pending' };
        const { instance } = buildInstance({ pacts: [pact], activePacts: [pact] });

        const card = findOpenPactCard(instance);

        expect(card.props.canToggle).toBe(false);
        expect(card.props.onFindOpenPacts).toBeUndefined();
    });

    it('offers them to the creator once the server sends isOpen', () => {
        const pact = { ...PACT, status: 'pending', isOpen: false };
        const { instance } = buildInstance({ pacts: [pact], activePacts: [pact] });

        const card = findOpenPactCard(instance);

        expect(card.props.canToggle).toBe(true);
        expect(card.props.onFindOpenPacts).toEqual(expect.any(Function));
    });

    it('does not ask an older server for join requests', () => {
        const getJoinRequests = jest.spyOn(PactsService, 'getJoinRequests')
            .mockImplementation(() => Promise.resolve({ data: { requests: [] } }) as any);
        const { instance } = buildInstance();

        instance.fetchJoinRequests(PACT);
        expect(getJoinRequests).not.toHaveBeenCalled();

        instance.fetchJoinRequests({ ...PACT, isOpen: false });
        expect(getJoinRequests).toHaveBeenCalledWith('pact-1');
    });
});

/**
 * A creator whose open pact the digest handed to a new host is marked `left`. They reach the pact
 * from the old "someone asked to join" notification, and used to find it rendered as if they were
 * still running it — no request to answer, an Abandon button, and no word of what happened.
 */
describe('PactDetail for someone no longer in the pact', () => {
    const handedOff = (overrides: any = {}) => ({
        ...PACT,
        creatorUserId: PARTNER.userId,
        isOpen: true,
        endDate: undefined,
        members: [{ ...PARTNER, role: 'creator' }, { ...ME, role: 'partner', status: 'left' }],
        ...overrides,
    });
    const texts = (instance: any) => flattenElements(instance.render())
        .flatMap((el) => [el.props?.title, typeof el.props?.children === 'string' ? el.props.children : undefined])
        .filter((value) => typeof value === 'string');

    beforeEach(() => {
        jest.restoreAllMocks();
    });

    it('says who hosts it now and offers to ask back in, with none of the member actions', () => {
        const pact = handedOff();
        const { instance } = buildInstance({ pacts: [pact], activePacts: [pact] });
        const shown = texts(instance);

        expect(shown).toContain('You\'re no longer in this pact');
        expect(shown).toContain('Tyler hosts it now.');
        expect(shown).toContain('Ask to join again');
        expect(shown).not.toContain(instance.translate('pages.pacts.abandon'));
        expect(shown).not.toContain(instance.translate('pages.pactChat.openChat'));
    });

    it('offers no way back into a closed pact', () => {
        const pact = handedOff({ isOpen: false });
        const { instance } = buildInstance({ pacts: [pact], activePacts: [pact] });
        const shown = texts(instance);

        expect(shown).toContain('You\'re no longer in this pact');
        expect(shown).not.toContain('Ask to join again');
    });

    it('sends the request to the pact, which the new host answers', async () => {
        const requestToJoin = jest.spyOn(PactsService, 'requestToJoin')
            .mockImplementation(() => Promise.resolve({ data: {} }) as any);
        const { instance } = buildInstance();

        instance.handleAskToRejoin(handedOff(), 'Tyler');
        await Promise.resolve();
        await Promise.resolve();

        expect(requestToJoin).toHaveBeenCalledWith('pact-1');
        expect(instance.setState).toHaveBeenCalledWith({ rejoinRequest: 'sent' });
    });

    it('shows a current member nothing of the sort, and keeps their member actions', () => {
        const pact = { ...PACT, endDate: undefined };
        const { instance } = buildInstance({ pacts: [pact], activePacts: [pact] });
        const shown = texts(instance);

        expect(shown).not.toContain('You\'re no longer in this pact');
        expect(shown).toContain(instance.translate('pages.pacts.abandon'));
    });
});

/**
 * #3435: the once-a-day "you both checked in today" moment is claimed when it is first shown, so
 * it must be on screen when the pact opens, and must not be claimed while the screen is still
 * arriving.
 */
describe('PactDetail together moment', () => {
    const together = {
        arrivalIds: [], isTogether: true, playTogether: true, isTogetherJustCompleted: false,
    };

    it('shows the moment in the partners card, near the top, not in the comparison card', () => {
        const { instance } = buildInstance();
        instance.state = { ...instance.state, pactMoments: together, isTransitionDone: true };

        const membersCard = flattenElements(instance.renderMembersCard(PACT, CURRENT_USER_ID));
        expect(membersCard.filter((el) => el.type === PactTogetherBadge)).toHaveLength(1);

        const screen = flattenElements(instance.render());
        // Exactly once on the whole screen, so the comparison card no longer carries it.
        expect(screen.filter((el) => el.type === PactTogetherBadge)).toHaveLength(1);
        expect(screen.filter((el) => el.type === PactMomentsObserver)).toHaveLength(1);
    });

    it('claims the moments only once the screen has finished arriving', () => {
        jest.useFakeTimers();
        let onTransitionEnd: (event: any) => void = () => {};
        const { instance, props } = buildInstance();
        props.navigation.addListener = jest.fn((name: string, handler: any) => {
            if (name === 'transitionEnd') {
                onTransitionEnd = handler;
            }
            return jest.fn();
        });
        instance.setState = jest.fn((partial: any) => {
            instance.state = { ...instance.state, ...partial };
        }) as any;

        instance.componentDidMount();
        expect(flattenElements(instance.render()).filter((el) => el.type === PactMomentsObserver)).toHaveLength(0);

        // The transition of the screen being left does not count.
        onTransitionEnd({ data: { closing: true } });
        expect(instance.state.isTransitionDone).toBe(false);

        onTransitionEnd({ data: { closing: false } });
        expect(instance.state.isTransitionDone).toBe(true);
        expect(flattenElements(instance.render()).filter((el) => el.type === PactMomentsObserver)).toHaveLength(1);

        instance.componentWillUnmount();
        jest.useRealTimers();
    });

    it('starts anyway when no transition event arrives', () => {
        jest.useFakeTimers();
        const { instance } = buildInstance();
        instance.setState = jest.fn((partial: any) => {
            instance.state = { ...instance.state, ...partial };
        }) as any;

        instance.componentDidMount();
        expect(instance.state.isTransitionDone).toBe(false);
        jest.advanceTimersByTime(1000);
        expect(instance.state.isTransitionDone).toBe(true);

        instance.componentWillUnmount();
        jest.useRealTimers();
    });
});

// #3009: the wizard shares the link once; this is where it is shared again.
describe('PactDetail — sharing the pact link', () => {
    const mockShare = sharePactLink as jest.Mock<any>;
    const hosted = (overrides: any = {}) => ({
        ...PACT, status: 'pending', endDate: undefined, members: [ME], activeMemberCount: 1, ...overrides,
    });
    const titles = (pact: any) => {
        const { instance } = buildInstance();
        const collect = (node: any): string[] => {
            if (Array.isArray(node)) return node.flatMap(collect);
            if (!node || typeof node !== 'object') return [];
            return [...(typeof node.props?.title === 'string' ? [node.props.title] : []), ...collect(node.props?.children)];
        };
        return collect(instance.renderMembersCard(pact, CURRENT_USER_ID));
    };
    const label = () => buildInstance().instance.translate('pages.pacts.outgoing.shareInviteButton');

    it('is offered to the creator while a seat is free', () => {
        expect(titles(hosted())).toContain(label());
        expect(titles(hosted({ creatorUserId: 'partner-1', members: [ME, PARTNER] }))).not.toContain(label());
        const full = Array.from({ length: 6 }, (_, i) => ({ ...PARTNER, id: `m${i}`, userId: `u${i}` }));
        expect(titles(hosted({ members: full }))).not.toContain(label());
    });

    it('says why when the link cannot be made', async () => {
        mockShare.mockRejectedValueOnce({ statusCode: 400 });
        const { instance } = buildInstance();
        instance.setState = jest.fn();
        await instance.handleShareLink(hosted());
        expect(Toast.show).toHaveBeenCalledWith(expect.objectContaining({ type: 'error' }));
        expect(instance.setState).toHaveBeenLastCalledWith({ isLinkLoading: false });
    });
});
