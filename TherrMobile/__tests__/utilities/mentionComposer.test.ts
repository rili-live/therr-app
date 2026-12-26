import { describe, expect, it } from '@jest/globals';
import { parseMentions } from 'therr-js-utilities/mentions';
import { getActiveMention, insertMention, mergeSuggestions } from '../../main/utilities/mentionComposer';

/** `|` marks the cursor */
const at = (marked: string) => ({ text: marked.replace('|', ''), cursor: marked.indexOf('|') });
const active = (marked: string) => {
    const { text, cursor } = at(marked);
    return getActiveMention(text, cursor);
};
const pick = (marked: string, userName: string, maxLength?: number) => {
    const { text, cursor } = at(marked);
    const inserted = insertMention(text, getActiveMention(text, cursor)!, userName, maxLength);
    return inserted && `${inserted.text.slice(0, inserted.cursor)}|${inserted.text.slice(inserted.cursor)}`;
};

describe('the tag being typed at the cursor (#3758)', () => {
    it.each([
        ['@|', ''],
        ['@sa|', 'sa'],
        ['hi @Sa|', 'Sa'],
        ['(@sa|', 'sa'],
        ['line\n@sa|', 'sa'],
        ['@sam.|', 'sam.'],
        ['@sam.sm|', 'sam.sm'],
        ['hi @sa| how are you', 'sa'],
        ['hi @s|am', 's'],
    ])('%s looks for "%s"', (marked, query) => {
        expect(active(marked)?.query).toBe(query);
    });

    it.each([
        'sam@exa|', 'sam@|', '|@sam', '@sam |', '@sam, |', 'hello|', '|', '@@sa|', '@sam..|', '@.sa|', '@sam-s|', `@${'a'.repeat(51)}|`,
    ])('%s is not one', (marked) => {
        expect(active(marked)).toBeUndefined();
    });
});

describe('picking someone (#3758)', () => {
    it.each([
        ['@|', '@sam |'],
        ['hi @sa|', 'hi @sam |'],
        ['hi @sa| how are you', 'hi @sam |how are you'],
        ['hi @s|ally you', 'hi @sam |you'],
        ['hi @s|.', 'hi @sam |.'],
        ['(@sa|)', '(@sam |)'],
    ])('%s becomes %s', (before, after) => {
        expect(pick(before, 'sam')).toBe(after);
    });

    it('fits the length limit, or is not offered', () => {
        expect(pick('hi @s|', 'sam', 8)).toBe('hi @sam |');
        expect(pick('hi @s|', 'sam', 7)).toBe('hi @sam|');
        expect(pick('hi @s|', 'sam', 6)).toBeUndefined();
    });
});

describe('adding the people already on screen (#3758)', () => {
    const sam = { id: '1', userName: 'sam', firstName: 'Zoe' };
    const sally = { id: '2', userName: 'sally' };

    it('puts them first, once, with the row the server sent', () => {
        const full = { ...sam, media: { profilePicture: {} } };
        expect(mergeSuggestions([sam], [sally, full], 's')).toEqual([full, sally]);
        expect(mergeSuggestions([sam], [sally], '')).toEqual([sam, sally]);
    });

    it('matches the username or either name, as the server does', () => {
        expect(mergeSuggestions([sam], [], 'SA')).toEqual([sam]);
        expect(mergeSuggestions([sam], [], 'zo')).toEqual([sam]);
        expect(mergeSuggestions([sam], [], 'am')).toEqual([]);
    });

    it.each(['sam-smith', 'sam.', '', undefined])('leaves out %s, which a tag can not hold', (userName) => {
        expect(parseMentions(`@${userName}`)).not.toEqual([{ type: 'mention', value: 'sam' }]);
        expect(mergeSuggestions([{ id: '3', userName } as any], [], '')).toEqual([]);
    });

    it('offers eight at most', () => {
        const many = Array.from({ length: 8 }, (_, index) => ({ id: `s${index}`, userName: `s${index}` }));
        expect(mergeSuggestions([sam], many, 's')).toHaveLength(8);
    });
});
