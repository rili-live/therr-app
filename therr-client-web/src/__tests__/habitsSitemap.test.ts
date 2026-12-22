/**
 * @jest-environment jsdom
 */

import fs from 'fs';
import path from 'path';

/**
 * habits.therr.com/sitemap.xml must not list a page that is `noindex` (#3051): Search Console
 * reports each one as an error, and the two signals contradict each other. server-client.tsx
 * starts an Express listener on import, so this reads the route table and the sitemap from source.
 */
const SRC_DIR = path.join(__dirname, '..');
const serverClient = fs.readFileSync(path.join(SRC_DIR, 'server-client.tsx'), 'utf8');
const sliceBetween = (start: string, end: string) => {
    const from = serverClient.indexOf(start);
    const to = serverClient.indexOf(end, from);
    expect(from).toBeGreaterThan(-1);
    expect(to).toBeGreaterThan(from);
    return serverClient.slice(from, to);
};
const isNoindex = (view: string) => /<meta name="robots" content="noindex/
    .test(fs.readFileSync(path.join(SRC_DIR, 'views', `${view}.hbs`), 'utf8'));

describe('habits.therr.com sitemap', () => {
    const routeTable = sliceBetween('const HABITS_ROUTE_RENDERERS', '\n};');
    const routes = [...routeTable.matchAll(/^ {4}'(\/[^']*)': \{\s+view: '([^']+)'/gm)]
        .map(([, route, view]) => ({ route, isHidden: isNoindex(view) }));
    const listed = [...sliceBetween("if (req.path === '/sitemap.xml')", "if (req.path === '/llms.txt')")
        .matchAll(/loc: 'https:\/\/habits\.therr\.com([^']*)'/g)].map(([, route]) => route);

    it('reads the route table and the sitemap', () => {
        expect(routes.length).toBe((routeTable.match(/^ {8}view: /gm) || []).length);
        expect(routes.some(({ isHidden }) => isHidden)).toBe(true);
        expect(listed).toContain('/');
    });

    it('lists no noindex page', () => {
        expect(routes.filter(({ route, isHidden }) => isHidden && listed.includes(route))).toEqual([]);
    });

    it('lists every indexable page in the route table', () => {
        expect(routes.filter(({ route, isHidden }) => !isHidden && !listed.includes(route))).toEqual([]);
    });
});
