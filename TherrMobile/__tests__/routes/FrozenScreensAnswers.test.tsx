import 'react-native';
import React from 'react';
import renderer, { act } from 'react-test-renderer';
import { Freeze } from 'react-freeze';
import {
    it, describe, beforeEach, expect, jest,
} from '@jest/globals';

/**
 * Screens two or more deep are frozen (`freezeOnBlur`): React unmounts and mounts the same instance.
 * An unmounted flag that is never reset then makes the screen ignore its own answers (#3763).
 */

jest.mock('lottie-react-native', () => 'LottieView');
jest.mock('@react-native-firebase/analytics', () => ({
    __esModule: true,
    getAnalytics: jest.fn(() => ({})),
    logEvent: jest.fn(() => Promise.resolve()),
}));
jest.mock('react-native-permissions', () => ({ __esModule: true, PERMISSIONS: { IOS: {}, ANDROID: {} }, RESULTS: {} }));
jest.mock('react-native-image-crop-picker', () => ({ __esModule: true, default: {} }));
jest.mock('react-native-blob-util', () => ({ fetch: jest.fn(), wrap: jest.fn() }));
jest.mock('@notifee/react-native', () => ({
    __esModule: true, default: {}, AndroidImportance: { DEFAULT: 3, HIGH: 4, LOW: 2 }, AndroidChannel: {},
}));
jest.mock('../../main/utilities/streakRepair', () => ({
    ...(jest.requireActual('../../main/utilities/streakRepair') as any),
    requestStreakRepair: jest.fn(),
}));
jest.mock('react-native-gesture-handler', () => ({ ScrollView: 'ScrollView' }));
jest.mock('react-native-vector-icons/FontAwesome5', () => ({ __esModule: true, default: () => null }));
jest.mock('react-native-toast-message', () => ({ __esModule: true, default: { show: jest.fn() } }));
jest.mock('../../main/components/ButtonMenu/MainButtonMenu', () => 'MainButtonMenu');
jest.mock('../../main/components/Modals/SharePromptModal', () => 'SharePromptModal');
jest.mock('../../main/components/BaseStatusBar', () => 'BaseStatusBar');
jest.mock('../../main/components/TherrIcon', () => 'TherrIcon');
jest.mock('../../main/utilities/analyticsEvents', () => ({ logAppEvent: jest.fn() }));
jest.mock('../../main/utilities/appReviewPrompt', () => ({
    onHabitCheckinCompleted: jest.fn(),
    recordPositiveSignal: jest.fn(() => Promise.resolve()),
}));
jest.mock('../../main/utilities/openPactsSupport', () => ({ checkOpenPactsSupported: () => Promise.resolve(false) }));
jest.mock('../../main/utilities/permissionsOrchestrator', () => ({
    __esModule: true,
    default: { requestIfAppropriate: jest.fn(() => Promise.resolve()) },
}));
jest.mock('../../main/utilities/rewardFeedback', () => ({
    triggerClaimErrorFeedback: jest.fn(),
    triggerClaimPressFeedback: jest.fn(),
    triggerClaimSuccessFeedback: jest.fn(),
    triggerRewardCelebration: jest.fn(() => jest.fn()),
    triggerTongueFlickFeedback: jest.fn(),
}));
jest.mock('../../main/utilities/toasts', () => ({ showToast: { success: jest.fn(), error: jest.fn(), info: jest.fn() } }));
// The wizard requires these on tap
jest.mock('../../main/utilities/contacts', () => ({
    synceMobileContacts: jest.fn(() => Promise.resolve({ matchedUsers: [{ id: 'ana', firstName: 'Ana' }] })),
}));
jest.mock('../../main/utilities/profileCompletion', () => ({ markContactsSynced: jest.fn() }));

import { synceMobileContacts } from '../../main/utilities/contacts';
import { triggerRewardCelebration } from '../../main/utilities/rewardFeedback';
import { AchievementClaim } from '../../main/routes/Achievements/AchievementClaim';
import { HabitsDashboard } from '../../main/routes/Habits/Dashboard';
import { FirstCheckin } from '../../main/routes/Habits/FirstCheckin';
import { HabitDetail } from '../../main/routes/Habits/HabitDetail';
import { requestStreakRepair } from '../../main/utilities/streakRepair';
import { AddPactMembers } from '../../main/routes/Pacts/AddPactMembers';
import { CreatePactInvite } from '../../main/routes/Pacts/CreatePactInvite';

const resolved = () => jest.fn(() => Promise.resolve());

/** A request that answers when told to */
const deferred = () => {
    let resolve: any;
    const promise = new Promise((res) => { resolve = res; });
    return { request: jest.fn(() => promise), resolve };
};

const buildProps = (params: any = {}): any => ({
    navigation: {
        setOptions: jest.fn(), navigate: jest.fn(), goBack: jest.fn(), replace: jest.fn(), reset: jest.fn(),
    },
    route: { params },
    user: { details: { id: 'me' }, settings: { locale: 'en-us', mobileThemeName: 'light' }, achievements: {} },
    userConnections: { activeConnections: [], connections: [] },
    habits: { templates: [{ id: 'template-1' }], habitGoals: [], pacts: [] },
});

/** For the habit screens, which load a lot when they open */
const buildHabitProps = (params: any = {}) => {
    const props = buildProps(params);
    const loaders = [
        'getActivePacts', 'getActiveStreaks', 'getCheckinsByRange', 'getPendingInvites', 'getStreakByHabit',
        'getTodayCheckins', 'getUserGoals', 'getUserHabitEligibility', 'getUserHabits', 'getUserPacts',
    ];
    return {
        ...props,
        ...Object.fromEntries(loaders.map((name) => [name, resolved()])),
        navigation: { ...props.navigation, addListener: jest.fn(() => jest.fn()) },
        habits: {
            ...props.habits, userHabits: [], activePacts: [], pendingInvites: [], todayCheckins: [], activeStreaks: [],
        },
    };
};

const row = {
    id: 'ua-1',
    achievementClass: 'socialite',
    achievementId: 'socialite_1_1_2',
    progressCount: 25,
    completedAt: '2026-11-14T12:00:00.000Z',
    unclaimedRewardPts: '1.00',
};
const badgeProps = (claimMyAchievement: any) => {
    const props = buildProps({ userAchievement: row });
    return {
        ...props,
        user: { ...props.user, achievements: { [row.id]: row } },
        claimMyAchievement,
        getMyAchievements: resolved(),
    };
};

/** The screen's real lifecycle and requests, without what it draws */
const openFreezeAndReturn = async (
    Screen: any,
    props: any,
    { before, during }: { before?: (instance: any) => void; during?: () => void } = {},
) => {
    class ScreenLifecycle extends Screen {
        render() {
            return null;
        }
    }
    const Lifecycle: any = ScreenLifecycle;
    const screen = (isFrozen: boolean) => <Freeze freeze={isFrozen}><Lifecycle {...props} /></Freeze>;
    let tree: any;
    await act(async () => { tree = renderer.create(screen(false)); });
    const { instance } = tree.root.findByType(Lifecycle);
    await act(async () => { before?.(instance); });
    await act(async () => { tree.update(screen(true)); });
    await act(async () => { during?.(); });
    await act(async () => { tree.update(screen(false)); });
    // Otherwise the freeze replaced the screen, and the test proves nothing
    expect(tree.root.findByType(Lifecycle).instance).toBe(instance);
    return { instance, tree };
};
const close = (tree: any) => act(async () => { tree.unmount(); });

describe('a screen back from being frozen behind two others', () => {
    beforeEach(() => {
        jest.clearAllMocks();
    });

    it('add members: stops loading once the connections arrive', async () => {
        const { instance, tree } = await openFreezeAndReturn(AddPactMembers, {
            ...buildProps({ pactId: 'pact-1' }), searchUserConnections: resolved(),
        });

        expect(instance.state.isLoadingConnections).toBe(false);
        await close(tree);
    });

    it('pact wizard: lists the people found in the contacts', async () => {
        const { instance, tree } = await openFreezeAndReturn(CreatePactInvite, {
            ...buildProps(), getTemplates: resolved(), getUserHabitEligibility: resolved(), searchUsers: resolved(),
        });
        await act(async () => { instance.onFindContacts(); });

        expect(instance.state.contactMatches).toEqual([expect.objectContaining({ id: 'ana' })]);
        expect(instance.state.isSyncingContacts).toBe(false);
        await close(tree);
    });

    it('first check-in: shows that the check-in is done', async () => {
        const { instance, tree } = await openFreezeAndReturn(FirstCheckin, {
            ...buildProps({ habitGoalId: 'goal-1' }), createCheckin: resolved(), getActiveStreaks: resolved(),
        });
        await act(async () => { instance.handleCheckin(); });

        expect(instance.state).toEqual(expect.objectContaining({ isDone: true, isSubmitting: false }));
        await close(tree);
    });

    it('badge: the claim button stops waiting once the reward is claimed', async () => {
        const { instance, tree } = await openFreezeAndReturn(AchievementClaim, badgeProps(resolved()));
        await act(async () => { instance.handleClaim(); });

        expect(instance.state).toEqual(expect.objectContaining({ isClaimRequestPending: false, isSharePromptVisible: true }));
        await close(tree);
    });

    describe('when the answer arrived while it was frozen', () => {
        it('pact wizard: lists the people found in the contacts', async () => {
            const { request, resolve } = deferred();
            (synceMobileContacts as any).mockImplementationOnce(request);
            const { instance, tree } = await openFreezeAndReturn(CreatePactInvite, {
                ...buildProps(), getTemplates: resolved(), getUserHabitEligibility: resolved(), searchUsers: resolved(),
            }, {
                before: (wizard) => wizard.onFindContacts(),
                during: () => resolve({ matchedUsers: [{ id: 'ana', firstName: 'Ana' }] }),
            });

            expect(instance.state.contactMatches).toEqual([expect.objectContaining({ id: 'ana' })]);
            expect(instance.state.isSyncingContacts).toBe(false);
            await close(tree);
        });

        it('first check-in: shows that the check-in is done', async () => {
            const { request, resolve } = deferred();
            const { instance, tree } = await openFreezeAndReturn(FirstCheckin, {
                ...buildProps({ habitGoalId: 'goal-1' }), createCheckin: request, getActiveStreaks: resolved(),
            }, { before: (checkin) => checkin.handleCheckin(), during: resolve });

            expect(instance.state).toEqual(expect.objectContaining({ isDone: true, isSubmitting: false }));
            await close(tree);
        });

        it('badge: shows the claim, without a celebration nobody saw', async () => {
            const { request, resolve } = deferred();
            const { instance, tree } = await openFreezeAndReturn(
                AchievementClaim,
                badgeProps(request),
                { before: (badge) => badge.handleClaim(), during: resolve },
            );

            expect(instance.state).toEqual(expect.objectContaining({ isClaimRequestPending: false, isSharePromptVisible: false }));
            expect(Object.values(instance.state.claimedKeys)).toEqual([true]);
            expect(triggerRewardCelebration).not.toHaveBeenCalled();
            await close(tree);
        });

        it('habit: Pause works again', async () => {
            const { request, resolve } = deferred();
            const props = buildHabitProps({ habitGoalId: 'goal-1' });
            const { instance, tree } = await openFreezeAndReturn(HabitDetail, {
                ...props,
                habits: { ...props.habits, userHabits: [{ id: 'uh-1', habitGoalId: 'goal-1', status: 'active' }] },
                pauseUserHabit: request,
            }, {
                before: (habit) => {
                    habit.handleConfirmPause();
                    expect(request).toHaveBeenCalled();
                },
                during: resolve,
            });

            expect(instance.state.isPauseUpdating).toBe(false);
            await close(tree);
        });

        it('dashboard: Repair streak works again', async () => {
            const { request, resolve } = deferred();
            (requestStreakRepair as any).mockImplementationOnce(request);
            const { instance, tree } = await openFreezeAndReturn(HabitsDashboard, buildHabitProps(), {
                before: (dashboard) => {
                    dashboard.setState({ pendingStreakRepair: { streakId: 'streak-1', streakBefore: 9 } }, dashboard.handleRepairStreak);
                },
                during: resolve,
            });

            expect(request).toHaveBeenCalled();
            expect(instance.state.isRepairingStreak).toBe(false);
            await close(tree);
        });
    });
});
