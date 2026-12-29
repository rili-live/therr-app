import {
    it, describe, expect, jest, afterEach, beforeEach,
} from '@jest/globals';
import React from 'react';
import { Text } from 'react-native';
import renderer, { act } from 'react-test-renderer';

jest.mock('react-native-vector-icons/FontAwesome5', () => ({ __esModule: true, default: () => null }));
jest.mock('react-native-vector-icons/MaterialIcons', () => ({ __esModule: true, default: () => null }));
jest.mock('../../main/components/BaseAvatar', () => ({ Avatar: () => null }));
jest.mock('../../main/utilities/content', () => ({ getUserImageUri: () => '' }));
jest.mock('../../main/components/Modals/BaseModal', () => ({
    __esModule: true,
    default: ({ children, actions, isVisible }: any) => (isVisible ? <>{children}{actions}</> : null),
}));
jest.mock('../../main/components/Modals/ModalButton', () => ({ __esModule: true, default: () => null }));
jest.mock('therr-react/services', () => ({ HabitsChallengesService: { getReferralReward: jest.fn() } }));

import { HabitsChallengesService } from 'therr-react/services';
import HandOverPactModal from '../../main/components/Habits/HandOverPactModal';
import ModalButton from '../../main/components/Modals/ModalButton';

/** A host choosing who runs the pact next (#3871). */

const getReferralReward = HabitsChallengesService.getReferralReward as unknown as jest.Mock<any>;
const reward = (friendNames: string[], overrides: any = {}) => ({
    data: {
        requiredFriendCount: 3,
        requiredActiveDays: 3,
        qualifiedCount: 0,
        friends: friendNames.map((userName) => ({ userName })),
        isAvailable: true,
        isEntitled: false,
        isGranted: false,
        ...overrides,
    },
});
const sam: any = { userId: 'sam', userName: 'sam', firstName: 'Sam', daysSinceActive: 0 };
const dana: any = { userId: 'dana', userName: 'dana', firstName: 'Dana', daysSinceActive: 9 };

describe('HandOverPactModal', () => {
    const mounted: renderer.ReactTestRenderer[] = [];
    const onConfirm = jest.fn();
    const buildElement = (props: any = {}) => (
        <HandOverPactModal
            isVisible
            isSaving={false}
            candidates={[sam, dana]}
            members={[sam, dana]}
            onCancel={jest.fn()}
            onConfirm={onConfirm}
            themeButtons={{ colors: {}, styles: {} } as any}
            themeHabits={{ colors: {}, styles: {} } as any}
            translate={(key, params) => (params ? `${key}:${JSON.stringify(params)}` : key)}
            {...props}
        />
    );
    const render = async (props: any = {}) => {
        let component: renderer.ReactTestRenderer;
        await act(async () => { component = renderer.create(buildElement(props)); });
        mounted.push(component!);
        return component!;
    };
    const getTexts = (component: renderer.ReactTestRenderer) => component.root.findAllByType(Text).map((node) => node.props.children);
    const getConfirm = (component: renderer.ReactTestRenderer) => component.root.findAllByType(ModalButton)
        .find((node) => node.props.title === 'pages.pacts.handOver.confirm')!;

    beforeEach(() => {
        onConfirm.mockClear();
        getReferralReward.mockReset();
        getReferralReward.mockImplementation(() => Promise.resolve(reward([])));
    });

    afterEach(() => {
        mounted.splice(0).forEach((component) => act(() => component.unmount()));
    });

    it('says when each member was last active, and waits for a choice', async () => {
        const component = await render();

        expect(getTexts(component)).toEqual(expect.arrayContaining([
            'Sam', 'pages.pacts.handOver.activeRecently', 'Dana', 'pages.pacts.handOver.activeDaysAgo:{"count":9}',
        ]));
        expect(getConfirm(component).props.disabled).toBe(true);

        act(() => component.root.findAll((node) => node.props.accessibilityRole === 'radio' && !!node.props.onPress)
            .find((node) => node.findAllByType(Text)[0].props.children === 'Dana')!.props.onPress());
        expect(getConfirm(component).props.disabled).toBe(false);
        getConfirm(component).props.onPress();
        expect(onConfirm).toHaveBeenCalledWith(dana);
    });

    it('has the only other member chosen already', async () => {
        const component = await render({ candidates: [dana] });

        getConfirm(component).props.onPress();
        expect(onConfirm).toHaveBeenCalledWith(dana);
    });

    it('chooses nobody when whoever was chosen is gone after a refresh', async () => {
        const component = await render();
        act(() => component.root.findAll((node) => node.props.accessibilityRole === 'radio' && !!node.props.onPress)
            .find((node) => node.findAllByType(Text)[0].props.children === 'Dana')!.props.onPress());
        await act(async () => { component.update(buildElement({ candidates: [sam] })); });

        expect(getConfirm(component).props.disabled).toBe(true);
    });

    it('cannot be sent twice', async () => {
        expect(getConfirm(await render({ candidates: [dana], isSaving: true })).props.disabled).toBe(true);
    });

    it('keeps the list while it closes, when handing over left nobody to choose', async () => {
        const component = await render();
        await act(async () => { component.update(buildElement({ candidates: [] })); });

        expect(getTexts(component)).toContain('Sam');
    });

    it('mentions the free unlock only when somebody in the pact counts toward it', async () => {
        const note = 'pages.pacts.handOver.referralNote';
        expect(getTexts(await render())).not.toContain(note);

        getReferralReward.mockImplementation(() => Promise.resolve(reward(['dana'])));
        expect(getTexts(await render())).toContain(note);

        getReferralReward.mockImplementation(() => Promise.resolve(reward(['gone'])));
        expect(getTexts(await render({ members: [sam, dana, { userId: 'gone', userName: 'gone', status: 'left' }] }))).toContain(note);

        getReferralReward.mockImplementation(() => Promise.resolve(reward(['dana'], { isGranted: true })));
        expect(getTexts(await render())).not.toContain(note);

        getReferralReward.mockImplementation(() => Promise.reject(new Error('offline')));
        expect(getTexts(await render())).not.toContain(note);
    });
});
