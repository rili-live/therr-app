/**
 * What `@username` can hold (`parseMentions` in therr-js-utilities). Without groups that need `?:`, so
 * that it can be used in JavaScript and in SQL alike.
 */
const TAGGABLE_USER_NAME_PATTERN = '^[a-z0-9_]+(\\.[a-z0-9_]+)*$';

export default TAGGABLE_USER_NAME_PATTERN;
