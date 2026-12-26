import { expect } from 'chai';
import { getMentionedUserNames, parseMentions } from '../src/mentions';

const text = (value: string) => ({ type: 'text', value });
const mention = (value: string) => ({ type: 'mention', value });

describe('parseMentions', () => {
    const cases: [string, string, ReturnType<typeof text>[]][] = [
        ['a tag at the start', '@sam hi', [mention('sam'), text(' hi')]],
        ['a tag in the middle', 'hi @sam ok', [text('hi '), mention('sam'), text(' ok')]],
        ['a tag after (', 'us (@sam)', [text('us ('), mention('sam'), text(')')]],
        ['a tag after a newline', 'hi\n@sam', [text('hi\n'), mention('sam')]],
        ['two tags in a row', '@sam @kim', [mention('sam'), text(' '), mention('kim')]],
        ['periods and underscores inside a name', '@sam.smith_1', [mention('sam.smith_1')]],
        ['the case as typed', '@Sam', [mention('Sam')]],
        ['text without a tag', 'hello', [text('hello')]],
        ['an e-mail address as plain text', 'write a@b.com', [text('write a@b.com')]],
        ['a lone @ as plain text', 'meet @ noon', [text('meet @ noon')]],
    ];

    cases.forEach(([name, input, expected]) => {
        it(`handles ${name}`, () => {
            expect(parseMentions(input)).to.deep.equal(expected);
        });
    });

    [',', '.', '!', '?'].forEach((mark) => {
        it(`leaves a trailing "${mark}" out of the tag`, () => {
            expect(parseMentions(`hi @sam${mark}`)).to.deep.equal([text('hi '), mention('sam'), text(mark)]);
        });
    });

    it('loses nothing: the parts add up to the text', () => {
        const input = 'Hey @Sam, (@kim.lee) a@b.com\n@sam... @ @é';
        const joined = parseMentions(input).map(({ type, value }) => (type === 'mention' ? `@${value}` : value)).join('');
        expect(joined).to.equal(input);
    });

    it('gives nothing for missing text', () => {
        expect(parseMentions('')).to.deep.equal([]);
        expect(parseMentions(undefined)).to.deep.equal([]);
        expect(parseMentions(null)).to.deep.equal([]);
    });
});

describe('getMentionedUserNames', () => {
    it('gives each name once, in lowercase, in order', () => {
        expect(getMentionedUserNames('@Sam and @kim, @sam! @SAM')).to.deep.equal(['sam', 'kim']);
    });

    it('gives nothing without a tag', () => {
        expect(getMentionedUserNames('a@b.com')).to.deep.equal([]);
        expect(getMentionedUserNames(undefined)).to.deep.equal([]);
    });
});
