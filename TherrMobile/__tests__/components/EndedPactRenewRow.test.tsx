import 'react-native';
import React from 'react';
import renderer, { act } from 'react-test-renderer';
import { it, describe, expect, jest } from '@jest/globals';

import EndedPactRenewRow from '../../main/components/Habits/EndedPactRenewRow';
import { buildStyles as buildHabitsStyles } from '../../main/styles/habits';

const themeHabits = buildHabitsStyles('light') as any;
const translate = (key: string, params?: any) => (params ? `${key}(${Object.values(params).join(',')})` : key);

const findByTestId = (component: renderer.ReactTestRenderer, testID: string) => component.root
    .findAll((node: any) => node.props?.testID === testID && typeof node.props?.onPress === 'function')[0];

/**
 * The ended-pact row on the Habits tab (#3271). The renew button used to live only on the Pacts
 * tab, and none of 19 expired pacts were renewed.
 */
describe('EndedPactRenewRow', () => {
    it('names the partner and offers the renewal', () => {
        let component: renderer.ReactTestRenderer;
        act(() => {
            component = renderer.create(
                <EndedPactRenewRow
                    partnerNames={['Sam']}
                    durationDays={30}
                    isRenewing={false}
                    onRenew={() => undefined}
                    themeHabits={themeHabits}
                    translate={translate}
                />,
            );
        });
        const text = JSON.stringify(component!.toJSON());
        expect(text).toContain('pages.habits.endedPact.title(Sam)');
        expect(text).toContain('pages.pacts.renew.cta(30)');
    });

    it('calls onRenew once per tap and not while a renewal is running', () => {
        const onRenew = jest.fn();
        let component: renderer.ReactTestRenderer;
        const render = (isRenewing: boolean) => (
            <EndedPactRenewRow
                partnerNames={[]}
                durationDays={30}
                isRenewing={isRenewing}
                onRenew={onRenew}
                themeHabits={themeHabits}
                translate={translate}
            />
        );
        act(() => {
            component = renderer.create(render(false));
        });

        act(() => {
            findByTestId(component!, 'ended-pact-renew-button').props.onPress();
        });
        expect(onRenew).toHaveBeenCalledTimes(1);

        act(() => {
            component!.update(render(true));
        });
        expect(findByTestId(component!, 'ended-pact-renew-button').props.disabled).toBe(true);
        expect(JSON.stringify(component!.toJSON())).toContain('pages.habits.endedPact.titleNoName');
    });
});
