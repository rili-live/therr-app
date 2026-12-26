import { expect } from 'chai';
import { sanitizeUserName } from '../src/sanitizers';

describe('sanitizeUserName', () => {
    it('drops characters a username cannot have, and lowercases the rest', () => {
        expect(sanitizeUserName('Sam-Smith')).to.equal('samsmith');
        expect(sanitizeUserName(' sam smith ')).to.equal('samsmith');
        expect(sanitizeUserName('josé@home')).to.equal('joshome');
        expect(sanitizeUserName('')).to.equal('');
    });

    it('never returns a leading period or two in a row', () => {
        expect(sanitizeUserName('.sam')).to.equal('sam');
        expect(sanitizeUserName('__sam')).to.equal('sam');
        expect(sanitizeUserName('a...b')).to.equal('a.b');
        expect(sanitizeUserName('a..b..c')).to.equal('a.b.c');
        expect(sanitizeUserName('a.__b')).to.equal('a.b');
        expect(sanitizeUserName('.-.sam')).to.equal('sam');
    });

    it('keeps single underscores and periods, and a trailing period while someone is typing', () => {
        expect(sanitizeUserName('sam_smith.1')).to.equal('sam_smith.1');
        expect(sanitizeUserName('sam.')).to.equal('sam.');
    });
});
