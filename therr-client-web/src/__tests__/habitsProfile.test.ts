/**
 * @jest-environment jsdom
 */

import fs from 'fs';
import path from 'path';
import hbs from 'hbs';

const PARTIALS_DIR = path.join(__dirname, '../views/partials');
fs.readdirSync(PARTIALS_DIR)
    .filter((file) => file.endsWith('.hbs'))
    .forEach((file) => {
        hbs.handlebars.registerPartial(path.basename(file, '.hbs'), fs.readFileSync(path.join(PARTIALS_DIR, file), 'utf8'));
    });
const profileTemplate = hbs.handlebars.compile(fs.readFileSync(path.join(__dirname, '../views/habits/profile.hbs'), 'utf8'));

const mountAndRun = () => {
    const html = profileTemplate({ displayName: 'Maya <R>', userName: 'maya.r', firstInitial: 'M' });
    const body = (html.match(/<body>([\s\S]*)<\/body>/) as RegExpMatchArray)[1];
    const scripts = body.match(/<script>([\s\S]*?)<\/script>/g) as string[];
    document.body.innerHTML = body;
    // eslint-disable-next-line no-new-func
    new Function(scripts[scripts.length - 1].replace(/<\/?script>/g, ''))();
    return document.getElementById('pact-cta') as HTMLAnchorElement;
};

describe('habits profile page pact button (#3013)', () => {
    beforeEach(() => {
        sessionStorage.clear();
        localStorage.clear();
    });

    it('leads a visitor to the invite page of the person named', () => {
        const cta = mountAndRun();
        expect(cta.getAttribute('href')).toBe('/invite/maya.r');
        expect(cta.textContent).toBe('Make a pact with Maya <R>');
        expect(cta.hidden).toBe(false);
    });

    it('stays for a signed-in friend, and hides on your own profile', () => {
        localStorage.setItem('therrUser', JSON.stringify({ userName: 'jon' }));
        expect(mountAndRun().hidden).toBe(false);
        localStorage.setItem('therrUser', JSON.stringify({ userName: 'maya.r' }));
        expect(mountAndRun().hidden).toBe(true);
        expect((document.getElementById('session-logout') as HTMLElement).hidden).toBe(false);
    });
});

describe('habits profile page when there is no public profile', () => {
    const template = hbs.handlebars.compile(fs.readFileSync(path.join(__dirname, '../views/habits/profile-not-found.hbs'), 'utf8'));

    it('says a private profile is private, and offers a pact with that person', () => {
        document.body.innerHTML = template({ userName: 'maya.r', isPrivate: true });
        expect(document.querySelector('h1')?.textContent).toBe('This profile is private');
        expect(document.querySelector('a[href="/invite/maya.r"]')).not.toBeNull();
    });

    it('says a missing profile was not found, and offers no pact', () => {
        document.body.innerHTML = template({ userName: 'nobody' });
        expect(document.querySelector('h1')?.textContent).toBe('Profile not found');
        expect(document.querySelector('a[href^="/invite/"]')).toBeNull();
    });
});
