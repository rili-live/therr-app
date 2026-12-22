/**
 * Friends with Habits emails and web pages share one palette (#3289).
 *
 * The emails stayed coral and navy for weeks after the site moved to plum and gold, because the
 * hex values are copied by hand. This reads the site's token file, so a change there fails here.
 */
import { expect } from 'chai';
import fs from 'fs';
import path from 'path';
import hostContext from '../../src/constants/hostContext';

const tokensPath = path.join(__dirname, '../../../../therr-client-web/src/views/partials/habitsTokens.hbs');

const luminance = (hex: string) => {
    const [r, g, b] = [1, 3, 5]
        .map((start) => parseInt(hex.slice(start, start + 2), 16) / 255)
        .map((channel) => (channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

const contrast = (a: string, b: string) => {
    const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (light + 0.05) / (dark + 0.05);
};

describe('Friends with Habits email palette', () => {
    const colors = hostContext['habits.therr.com'].emailTemplates;

    it('uses the same values as the website tokens', function test() {
        if (!fs.existsSync(tokensPath)) {
            // The service is also tested in a container without therr-client-web.
            this.skip();
        }

        const css = fs.readFileSync(tokensPath, 'utf8');
        const token = (name: string) => css.match(new RegExp(`--fwh-${name}:\\s*(#[0-9a-f]{6});`))?.[1];

        expect(colors.brandBackgroundHexDark).to.equal(token('plum'));
        expect(colors.brandBackgroundLight).to.equal(token('cream'));
        expect(colors.brandAccentHex).to.equal(token('purple'));
        expect(colors.brandAccentHexDark).to.equal(token('purple-mid'));
        expect(colors.contentBgDark).to.equal(token('plum-deep'));
        expect(colors.textColorLight).to.equal(token('text'));
    });

    it('keeps text readable in light and dark clients (WCAG AA)', () => {
        const white = '#ffffff';
        const defaultTextDark = '#E0E0E0'; // sendEmail's fallback, which Habits does not override

        expect(contrast(white, colors.brandAccentHex as string), 'button, light').to.be.at.least(4.5);
        expect(contrast(white, colors.brandAccentHexDark as string), 'button, dark').to.be.at.least(4.5);
        expect(contrast(colors.textColorLight as string, white), 'body, light').to.be.at.least(4.5);
        expect(contrast(defaultTextDark, colors.contentBgDark as string), 'body, dark').to.be.at.least(4.5);
        expect(contrast(white, colors.brandBackgroundHexDark), 'footer').to.be.at.least(4.5);
    });
});
