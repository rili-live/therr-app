import 'react-native';
import React from 'react';

// Note: test renderer must be required after react-native.
import renderer, { act } from 'react-test-renderer';

// Note: import explicitly to use the types shipped with jest.
import { it, describe, expect } from '@jest/globals';

import { getLeaderboardLeagues } from 'therr-js-utilities/config';
import LeagueBadge from '../../main/components/LeagueBadge';
import { getLeagueBadgeArt, shadeColor } from '../../main/components/LeagueBadge/leagueBadgeArt';

const art = (tier: number, overrides: Partial<Parameters<typeof getLeagueBadgeArt>[0]> = {}) => getLeagueBadgeArt({
    tier,
    isTop: false,
    color: '#13A36E',
    emblem: 'chameleon',
    idPrefix: 'test',
    ...overrides,
});

const render = async (element: React.ReactElement) => {
    let component: renderer.ReactTestRenderer;
    await act(async () => {
        component = renderer.create(element);
        await Promise.resolve();
    });
    return component!;
};

describe('league badge artwork', () => {
    it('gains an ornament with every league up the ladder', () => {
        // How much is drawn: each league adds to the one below it, never just recolours it.
        const drawn = [0, 1, 2, 3, 4, 5].map((tier) => art(tier).shapes.reduce((sum, shape) => sum + shape.d.length, 0));

        drawn.slice(1).forEach((amount, index) => {
            expect(amount).toBeGreaterThan(drawn[index]);
        });
    });

    it('draws the top league iridescent and a locked league in greys', () => {
        const topFace = art(5, { isTop: true }).gradients[0];
        expect(topFace.stops.length).toBeGreaterThan(2);

        const locked = art(3, { isLocked: true });
        const colours = locked.shapes.map((shape) => shape.fill).concat(locked.gradients.flatMap((g) => g.stops.map((s) => s.color)));
        expect(colours).not.toContain('#13A36E');
        // A locked top league is grey too, not iridescent.
        expect(art(5, { isTop: true, isLocked: true }).gradients[0].stops).toHaveLength(2);
    });

    it('scopes gradient ids to the badge, so two badges on one screen never share one', () => {
        const ids = art(4, { idPrefix: 'a' }).gradients.map((g) => g.id);

        ids.forEach((id) => expect(id.startsWith('a-')).toBe(true));
        art(4, { idPrefix: 'a' }).shapes
            .filter((shape) => shape.fill?.startsWith('url('))
            .forEach((shape) => expect(ids).toContain(shape.fill!.slice(5, -1)));
    });

    it('wears the brand emblem', () => {
        expect(art(0, { emblem: 'chameleon' }).shapes.map((s) => s.d))
            .not.toEqual(art(0, { emblem: 'compass' }).shapes.map((s) => s.d));
    });

    it('shades colours toward white and black', () => {
        expect(shadeColor('#808080', 1)).toBe('#FFFFFF');
        expect(shadeColor('#808080', -1)).toBe('#000000');
        expect(shadeColor('#13A36E', 0)).toBe('#13A36E');
    });
});

describe('LeagueBadge', () => {
    it('draws a badge for every league of every brand', async () => {
        for (const brand of ['habits', 'therr']) {
            for (const league of getLeaderboardLeagues(brand)) {

                const component = await render(<LeagueBadge brand={brand} leagueId={league.id} size={24} />);
                expect(component.toJSON()).not.toBeNull();
            }
        }
    });

    it('renders nothing for a league this build does not know', async () => {
        const component = await render(<LeagueBadge brand="habits" leagueId="redwood" size={24} />);

        expect(component.toJSON()).toBeNull();
    });
});
