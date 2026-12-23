import React from 'react';
import {
    afterEach, describe, expect, it, jest,
} from '@jest/globals';
import renderer, { act } from 'react-test-renderer';
import { Provider } from 'react-redux';
import { createStore } from 'redux';
import PledgeMissCard from '../../main/components/Habits/PledgeMissCard';
import PactMemberRow from '../../main/components/Habits/PactMemberRow';
import translator from '../../main/utilities/translator';
import { buildStyles as buildHabitStyles } from '../../main/styles/habits';
import { buildStyles as buildButtonStyles } from '../../main/styles/buttons';

/** What the member and their partner actually read about a missed pledge week (#2990). */

jest.mock('react-native-blob-util', () => ({ fetch: jest.fn(), wrap: jest.fn() }));

const MISS = {
    weekStartDate: '2026-12-14', amount: 10, charityKey: 'wwf', honouredAt: null,
} as any;
const themeHabits = buildHabitStyles('light') as any;
const themeButtons = buildButtonStyles('light') as any;

const store = createStore(() => ({ user: { settings: {} } }));

let tree: any;
const render = (element: React.ReactElement) => {
    act(() => { tree = renderer.create(<Provider store={store}>{element}</Provider>); });
    return JSON.stringify(tree.toJSON());
};

afterEach(() => {
    act(() => { tree?.unmount(); });
    tree = undefined;
});

describe.each(['en-us', 'es', 'fr-ca'])('missed pledge week copy (%s)', (locale) => {
    const translate = (key: string, params?: any) => translator(locale, key, params);

    it('names the amount, charity and week on the card, with every token filled', () => {
        const text = render(
            <PledgeMissCard
                miss={MISS}
                isSaving={false}
                onDonate={jest.fn()}
                onHonour={jest.fn()}
                locale={locale}
                themeHabits={themeHabits}
                themeButtons={themeButtons}
                translate={translate}
            />,
        );
        expect(text).toContain('World Wildlife Fund');
        expect(text).toContain('14');
        expect(text).toContain(translate('pages.pacts.pledge.honour'));
        expect(text).not.toMatch(/\{(amount|charity|date)\}|pages\.pacts/);
    });

    it('tells a partner about a week given for, and nothing otherwise', () => {
        const row = (overrides: any) => render(
            <PactMemberRow
                member={{
                    id: 'm', userId: 'p', userName: 'sam', role: 'partner', status: 'active', currentStreak: 0, ...overrides,
                } as any}
                onPress={jest.fn()}
                locale={locale}
                themeHabits={themeHabits}
                translate={translate}
            />,
        );
        const honouredPledge = { ...MISS, honouredAt: '2026-12-22T12:00:00.000Z' };
        const honoured = row({ honouredPledge });
        expect(honoured).toContain('World Wildlife Fund');
        expect(honoured).not.toMatch(/\{(amount|charity|date)\}/);
        act(() => { tree.unmount(); });

        expect(row({ honouredPledge: null })).not.toContain('World Wildlife Fund');
        act(() => { tree.unmount(); });

        expect(row({ honouredPledge, status: 'left' })).not.toContain('World Wildlife Fund');
    });
});
