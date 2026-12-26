export interface IMentionPart {
    type: 'text' | 'mention';
    /** For a mention, the username as typed, without the `@`. Usernames are stored in lowercase. */
    value: string;
}

// A tag starts the text or follows whitespace or `(`, so an e-mail address is not one. Periods count only inside
// a name, so the one that ends a sentence is not part of the tag.
const MENTION_PATTERN = /(^|[\s(])@([a-zA-Z0-9_]+(?:\.[a-zA-Z0-9_]+)*)/g;

/** Splits text into plain text and `@username` tags, in order. Joining the parts (with each `@`) gives the text back. */
const parseMentions = (text?: string | null): IMentionPart[] => {
    if (!text) {
        return [];
    }

    const parts: IMentionPart[] = [];
    let lastIndex = 0;

    [...text.matchAll(MENTION_PATTERN)].forEach((match) => {
        const [fullMatch, prefix, userName] = match;
        const tagStart = match.index + prefix.length;

        if (tagStart > lastIndex) {
            parts.push({ type: 'text', value: text.slice(lastIndex, tagStart) });
        }

        parts.push({ type: 'mention', value: userName });
        lastIndex = match.index + fullMatch.length;
    });

    if (lastIndex < text.length) {
        parts.push({ type: 'text', value: text.slice(lastIndex) });
    }

    return parts;
};

/** The usernames tagged in the text, each once, in lowercase as they are stored. */
const getMentionedUserNames = (text?: string | null): string[] => [...new Set(
    parseMentions(text)
        .filter((part) => part.type === 'mention')
        .map((part) => part.value.toLowerCase()),
)];

export {
    getMentionedUserNames,
    parseMentions,
};
