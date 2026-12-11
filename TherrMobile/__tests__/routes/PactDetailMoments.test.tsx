import {
    it, describe, expect, jest, beforeEach, afterEach,
} from '@jest/globals';

/**
 * PactDetail and the once-a-day partner moments (#3435).
 *
 * The together moment is claimed for the whole day by whichever screen shows it first. It used to
 * be claimed as the screen mounted and drawn in the comparison card, far below the fold, so a user
 * who opened the pact spent the day's showing on a badge they never saw. Locked in here: nothing
 * is claimed before the screen has finished sliding in, and the badge sits in the header card.
 */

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
import PactTogetherBadge from '../../main/components/Habits/PactTogetherBadge';
import PactMemberRow from '../../main/components/Habits/PactMemberRow';
import { PactMomentsObserver } from '../../main/components/Habits/usePactMoments';
import { PactDetail, SCREEN_SETTLE_FALLBACK_MS } from '../../main/routes/Pacts/PactDetail';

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
    // A pact still running, so the screen treats it as active rather than renewable.
    startDate: new Date(Date.now() - 5 * 24 * 60 * 60 * 1000).toISOString(),
    endDate: new Date(Date.now() + 25 * 24 * 60 * 60 * 1000).toISOString(),
    createdAt: '2026-07-31T00:00:00.000Z',
    updatedAt: '2026-07-31T00:00:00.000Z',
    members: [ME, PARTNER],
};

const buildInstance = () => {
    const listeners: Record<string, () => void> = {};
    const unsubscribe = jest.fn();
    const props: any = {
        user: { settings: {}, details: { id: CURRENT_USER_ID } },
        habits: {
            habitGoals: [{ id: 'goal-1' }],
            pacts: [PACT],
            activePacts: [PACT],
            pendingInvites: [],
        },
        navigation: {
            navigate: jest.fn(),
            setParams: jest.fn(),
            setOptions: jest.fn(),
            addListener: jest.fn((event: string, listener: () => void) => {
                listeners[event] = listener;
                return unsubscribe;
            }),
        },
        route: { params: { pactId: 'pact-1' } },
        getPactDetails: jest.fn(() => new Promise(() => {})),
        getUserGoals: jest.fn(() => Promise.resolve([])),
    };

    const instance = new PactDetail(props);
    instance.setState = jest.fn((partial: any) => {
        instance.state = { ...instance.state, ...partial };
    }) as any;

    return { instance, listeners, unsubscribe };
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

const together = {
    arrivalIds: [], isTogether: true, playTogether: true, isTogetherJustCompleted: false,
};

describe('PactDetail partner moments', () => {
    beforeEach(() => {
        jest.useFakeTimers();
    });
    afterEach(() => {
        jest.useRealTimers();
    });

    it('claims no moment until the screen transition has finished', () => {
        const { instance, listeners } = buildInstance();
        instance.componentDidMount();

        expect(flattenElements(instance.render()).some((el) => el.type === PactMomentsObserver)).toBe(false);

        listeners.transitionEnd();
        expect(instance.state.isScreenSettled).toBe(true);
        expect(flattenElements(instance.render()).some((el) => el.type === PactMomentsObserver)).toBe(true);
        instance.componentWillUnmount();
    });

    it('starts the moments anyway when the navigator never reports the transition', () => {
        const { instance } = buildInstance();
        instance.componentDidMount();

        jest.advanceTimersByTime(SCREEN_SETTLE_FALLBACK_MS);

        expect(instance.state.isScreenSettled).toBe(true);
        instance.componentWillUnmount();
    });

    it('stops listening when the screen unmounts first', () => {
        const { instance, unsubscribe } = buildInstance();
        instance.componentDidMount();
        instance.componentWillUnmount();

        jest.advanceTimersByTime(SCREEN_SETTLE_FALLBACK_MS);

        expect(unsubscribe).toHaveBeenCalled();
        expect(instance.state.isScreenSettled).toBe(false);
    });

    it('draws the together moment in the header card, above the members card', () => {
        const { instance } = buildInstance();
        instance.state = { ...instance.state, isScreenSettled: true, pactMoments: together };

        const elements = flattenElements(instance.render());
        const badges = elements.filter((el) => el.type === PactTogetherBadge);
        const badgeIndex = elements.findIndex((el) => el.type === PactTogetherBadge);
        const memberRowIndex = elements.findIndex((el) => el.type === PactMemberRow);

        expect(badges).toHaveLength(1);
        expect(badges[0].props.play).toBe(true);
        expect(memberRowIndex).toBeGreaterThan(-1);
        expect(badgeIndex).toBeLessThan(memberRowIndex);
    });
});
