/**
 * What counts as the symbol in a password: anything that is not a letter A-Z, a digit or a space.
 * A fixed list refused the hyphens in Safari's suggested passwords and most other punctuation.
 */
export const PasswordSymbolRegex = /[^A-Za-z0-9\s]/;

export const PasswordRegex = /^(?=.*\d)(?=.*[a-z])(?=.*[A-Z])(?=.*[^A-Za-z0-9\s]).{8,}$/;
