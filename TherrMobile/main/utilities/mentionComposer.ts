import { parseMentions } from 'therr-js-utilities/mentions';

/** One person who can be offered after `@`. */
export interface IMentionPerson {
    id: string;
    userName: string;
    firstName?: string | null;
    lastName?: string | null;
    media?: any;
}

export interface IActiveMention {
    /** Where the `@` is */
    start: number;
    /** Where the name being typed ends. Picking someone replaces everything from `start` to here. */
    end: number;
    /** What was typed between the `@` and the cursor. Empty right after `@`. */
    query: string;
}

export const MAX_MENTION_SUGGESTIONS = 8;

/** The gateway refuses a longer query */
const MAX_QUERY_LENGTH = 50;

// The same rule as `parseMentions`: a tag starts the text or follows whitespace or `(`, so an e-mail address is not
// one. A single period at the end is allowed, because the next letter may still make it part of the name.
const TAG_BEFORE_CURSOR = /(?:^|[\s(])@((?:[a-zA-Z0-9_]+(?:\.[a-zA-Z0-9_]+)*\.?)?)$/;
const NAME_AFTER_CURSOR = /^[a-zA-Z0-9_]*(?:\.[a-zA-Z0-9_]+)*/;

/** The tag being typed at the cursor, or undefined when there is none. */
export const getActiveMention = (text: string, cursor: number): IActiveMention | undefined => {
    const query = text.slice(0, cursor).match(TAG_BEFORE_CURSOR)?.[1];
    if (query === undefined || query.length > MAX_QUERY_LENGTH) {
        return undefined;
    }

    const rest = text.slice(cursor).match(NAME_AFTER_CURSOR)?.[0] || '';

    return { start: cursor - query.length - 1, end: cursor + rest.length, query };
};

/**
 * Puts the picked name in place of what was typed, with the cursor after the space that follows it.
 * Returns undefined when the name does not fit, because one that is cut off tags somebody else.
 */
export const insertMention = (
    text: string,
    mention: IActiveMention,
    userName: string,
    maxLength = Infinity,
): { text: string; cursor: number } | undefined => {
    const before = `${text.slice(0, mention.start)}@${userName}`;
    const after = text.slice(mention.end);

    if (before.length + after.length > maxLength) {
        return undefined;
    }
    if (/^\s/.test(after)) {
        return { text: before + after, cursor: before.length + 1 };
    }
    if (before.length + after.length === maxLength) {
        // No room for the space
        return { text: before + after, cursor: before.length };
    }

    return { text: `${before} ${after}`, cursor: before.length + 1 };
};

/** Older usernames can hold what a tag can't: "@sam-smith" tags "sam". */
const isTaggable = (userName?: string) => {
    const parts = parseMentions(`@${userName || ''}`);

    return parts.length === 1 && parts[0].type === 'mention';
};

/**
 * `people` are the ones already on screen: the post's author or the chat partner. The server leaves them out when
 * their profile is private, so they are added here, first. It leaves blocked people out too, but this screen already
 * shows the person, so offering their username tells nothing new. Don't pass a name the viewer may not see.
 */
export const mergeSuggestions = (people: IMentionPerson[], suggestions: IMentionPerson[], query: string): IMentionPerson[] => {
    const prefix = query.toLowerCase();
    const matching = people.filter((person) => person?.id && isTaggable(person.userName)
        && [person.userName, person.firstName, person.lastName].some((name) => name?.toLowerCase().startsWith(prefix)));
    const matchingIds = matching.map(({ id }) => id);

    return [
        // The server's row is the complete one
        ...matching.map((person) => suggestions.find(({ id }) => id === person.id) || person),
        ...suggestions.filter(({ id }) => !matchingIds.includes(id)),
    ].slice(0, MAX_MENTION_SUGGESTIONS);
};
