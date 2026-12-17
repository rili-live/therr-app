/**
 * @jest-environment jsdom
 */

import * as fs from 'fs';
import * as path from 'path';
import { HABITS_HOSTS, resolveAppleAppSiteAssociation, resolveAssetLinksFileName } from '../utilities/wellKnownAssets';

const WELL_KNOWN_SRC_DIR = path.resolve(__dirname, '../_static/.well-known');

describe('wellKnownAssets', () => {
    describe('resolveAssetLinksFileName', () => {
        it('serves the Habits file on both Habits hosts', () => {
            expect(resolveAssetLinksFileName('habits.therr.com')).toBe('assetlinks.habits.json');
            expect(resolveAssetLinksFileName('www.habits.therr.com')).toBe('assetlinks.habits.json');
        });

        // The apex must answer directly: App Links verification does not follow the
        // bare-domain -> www redirect registered later in server-client.
        it('serves the Therr file on therr.com and www.therr.com', () => {
            expect(resolveAssetLinksFileName('therr.com')).toBe('assetlinks.json');
            expect(resolveAssetLinksFileName('www.therr.com')).toBe('assetlinks.json');
        });

        it('falls back to the Therr file for any other host', () => {
            expect(resolveAssetLinksFileName('dashboard.therr.com')).toBe('assetlinks.json');
            expect(resolveAssetLinksFileName('localhost')).toBe('assetlinks.json');
        });
    });

    // Every host in TherrMobile/android/app/build.gradle's appLinkHostsByAppId must
    // resolve to a file that exists and names that build's applicationId. A missing
    // file is a 404 to Google's verifier; a wrong package fails verification silently
    // and Android hands the link back to the browser.
    describe('the resolved files', () => {
        it.each([
            ['therr.com', 'app.therrmobile'],
            ['www.therr.com', 'app.therrmobile'],
            ['habits.therr.com', 'com.therr.habits'],
            ['www.habits.therr.com', 'com.therr.habits'],
        ])('%s delegates to %s', (hostname, packageName) => {
            const filePath = path.join(WELL_KNOWN_SRC_DIR, resolveAssetLinksFileName(hostname));
            expect(fs.existsSync(filePath)).toBe(true);

            const statements = JSON.parse(fs.readFileSync(filePath, 'utf8'));
            expect(Array.isArray(statements)).toBe(true);
            expect(statements.length).toBeGreaterThan(0);

            statements.forEach((statement) => {
                expect(statement.relation).toContain('delegate_permission/common.handle_all_urls');
                expect(statement.target.namespace).toBe('android_app');
                expect(statement.target.package_name).toBe(packageName);
                expect(statement.target.sha256_cert_fingerprints.length).toBeGreaterThan(0);
            });
        });
    });

    describe('resolveAppleAppSiteAssociation', () => {
        it.each(['therr.com', 'www.therr.com', 'localhost'])('gives every link on %s to the Therr iOS app', (hostname) => {
            expect(resolveAppleAppSiteAssociation(hostname).applinks.details).toEqual([
                { appID: '22AN4MZ6H5.com.therr.mobile.Therr', paths: ['*'] },
            ]);
        });

        // Apple's matching, as far as this file uses it: `?` is one character, `*` any number, the
        // whole path has to match, and the first component that matches decides.
        const opensInHabitsApp = (hostname: string, pathname: string) => {
            const [{ appIDs, components }] = resolveAppleAppSiteAssociation(hostname).applinks.details as any[];
            expect(appIDs).toEqual(['22AN4MZ6H5.com.therr.habits']);
            const match = components.find((component) => {
                const source = component['/'].replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\?/g, '.').replace(/\*/g, '.*');
                return new RegExp(`^${source}$`).test(pathname);
            });
            return !!match && !match.exclude;
        };
        const uuid = '3f2b8c1e-5d4a-4b6f-9a7c-0e1d2c3b4a5f';

        describe.each(['habits.therr.com', 'www.habits.therr.com'])('on %s', (hostname) => {
            it.each([
                '/c/Ab3dEf6hIj9k',
                `/claim-pact/${uuid}`,
                `/habits/${uuid}`,
                `/invite/link/${uuid}`,
                '/invite/jane.doe',
                '/invite/linkin',
                `/es/invite/link/${uuid}`,
                '/fr/invite/jane.doe',
                '/fr-ca/invite/jane.doe',
                '/verify-phone',
            ])('opens %s in the app', (pathname) => {
                expect(opensInHabitsApp(hostname, pathname)).toBe(true);
            });

            it.each([
                '/',
                '/es',
                '/app',
                '/blog',
                '/coaches',
                '/register',
                '/verify-account',
                '/emails/unsubscribe',
                '/u/jane.doe',
                '/c/Ab3dEf6hIj9k/card.png',
                '/og/invite/jane.doe',
                '/invite',
                '/invite/',
                '/invite/link',
                '/invite/link/not-a-token',
                '/invite/null',
                '/es/invite/undefined',
            ])('leaves %s to the browser', (pathname) => {
                expect(opensInHabitsApp(hostname, pathname)).toBe(false);
            });
        });
    });

    it('keeps HABITS_HOSTS as the single source of truth for both hosts', () => {
        expect([...HABITS_HOSTS].sort()).toEqual(['habits.therr.com', 'www.habits.therr.com']);
    });
});
