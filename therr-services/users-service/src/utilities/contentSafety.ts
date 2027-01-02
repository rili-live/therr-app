import BadWordsFilter from 'bad-words';

const badWordFilter = new BadWordsFilter();
badWordFilter.addWords('sexting', 'jerk off');

// eslint-disable-next-line arrow-body-style
const isTextUnsafe = (texts: string[]) => {
    return texts.some((text: string) => badWordFilter.isProfane(text));
};

/**
 * Entries on the library's list that people use in ordinary messages: mild words, words with an
 * innocent meaning, body and health words, and French "aujourd'hui". They still make a text
 * unsafe (isTextUnsafe), but they are not masked in chat.
 * Keep this list the same as the one in messages-service's utilities/contentSafety.ts.
 */
const ORDINARY_WORDS = new Set([
    'anal', 'ass', 'balls', 'bastard', 'bloody', 'boob', 'boobs', 'breasts', 'bum', 'butt', 'chink', 'cok', 'coon', 'cox', 'crap', 'damn',
    'dink', 'dinks', 'dogging', 'doggin', 'ekto', 'enema', 'fanny', 'fart', 'feces', 'flange', 'foreskin', 'god', 'hell', 'hells', 'homo',
    'hoer', 'horny', 'hui', 'jap', 'knob', 'knobs', 'kraut', 'labia', 'lust', 'lusting', 'master-bate', 'muff', 'nazi', 'nazis', 'nob', 'orgasm',
    'orgasms', 'orifice', 'pawn', 'pecker', 'penis', 'perse', 'piss', 'pissed', 'polak', 'poop', 'porn', 'porno', 'pornography', 'preteen',
    'prick', 'pricks', 'pube', 'pula', 'pule', 'rectum', 'rimming', 's hit', 'sadist', 'schmuck', 'screw', 'screwing', 'scrotum', 'semen',
    'sex', 'sexy', 'shag', 'skank', 'slag', 'smut', 'snatch', 'spac', 'spunk', 'suka', 'testical', 'testicle', 'tit', 'tits', 'tosser',
    'turd', 'vagina', 'viagra', 'vulva', 'wang', 'willies', 'willy',
]);

const escapeForRegex = (word: string) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const maskedWords = Array.from(new Set<string>(((badWordFilter as any).list as string[]).map((word) => word.toLowerCase())))
    .filter((word) => !ORDINARY_WORDS.has(word))
    .sort((a, b) => b.length - a.length)
    .map(escapeForRegex);

// Links and @mentions are matched first and left alone, because masking would break them. The
// boundaries know accented letters, which \b does not.
const MASK_PATTERN = new RegExp(`https?://\\S+|@\\w[\\w.-]*|(?<![\\p{L}\\p{N}_])(${maskedWords.join('|')})(?![\\p{L}\\p{N}_])`, 'giu');

/**
 * Replaces objectionable words in a chat message with asterisks, and leaves the rest as written.
 * Not the library's own `clean()`: that throws on text with no Latin letters, such as a lone emoji.
 */
const maskUnsafeText = (text: any) => (typeof text === 'string'
    ? text.replace(MASK_PATTERN, (match, word) => (word ? match.replace(/\S/g, '*') : match))
    : text);

export {
    isTextUnsafe,
    maskUnsafeText,
};
