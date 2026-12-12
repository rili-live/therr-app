import fs from 'fs';
import path from 'path';
import { it, describe, expect } from '@jest/globals';
import therrIconConfig from '../../main/assets/therr-font-config.json';

/**
 * Every literal `<TherrIcon name="…">` in the app names a glyph TherrFont actually has.
 *
 * react-native-vector-icons draws an unknown name as a "?" with no error, no warning and no
 * failing check. The Habits dashboard's Pacts button shipped to a debug build that way
 * (`name="users"`, a glyph the font never had), and on screen it read as a missing image in the
 * header, right where the companion sits once the day is done.
 *
 * Only string-literal names are checked. Names built at runtime (from a config or a lookup
 * table) are not visible to a source scan and are the caller's responsibility.
 */

const MAIN_DIR = path.resolve(__dirname, '../../main');

const glyphNames = new Set(
    (therrIconConfig as any).icons.flatMap((icon: any) => String(icon.properties.name).split(', ')),
);

const listSourceFiles = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true })
    .flatMap((entry) => {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            return listSourceFiles(full);
        }
        return entry.name.endsWith('.tsx') ? [full] : [];
    });

const findLiteralIconNames = (): Array<{ name: string; file: string }> => listSourceFiles(MAIN_DIR)
    .flatMap((file) => {
        const source = fs.readFileSync(file, 'utf8');
        // The element's props run up to its first `>`; `name` can sit on any line of them.
        return [...source.matchAll(/<TherrIcon\b([^>]*?)\/?>/gs)]
            .map((match) => /\bname="([^"]+)"/.exec(match[1])?.[1])
            .filter((name): name is string => !!name)
            .map((name) => ({ name, file: path.relative(MAIN_DIR, file) }));
    });

describe('TherrIcon names', () => {
    it('finds the icons it is meant to check', () => {
        // Guards the scan itself: a regex that stopped matching would pass every name vacuously.
        expect(findLiteralIconNames().length).toBeGreaterThan(20);
    });

    it('uses only glyphs that TherrFont has', () => {
        const missing = findLiteralIconNames()
            .filter(({ name }) => !glyphNames.has(name))
            .map(({ name, file }) => `${file}: "${name}"`);

        expect(missing).toEqual([]);
    });
});
