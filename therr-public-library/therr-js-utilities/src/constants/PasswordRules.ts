/**
 * What counts as the symbol in a password: anything that is not a letter A-Z, a digit or a space.
 * A fixed list refused the hyphens in Safari's suggested passwords and most other punctuation.
 */
export const PasswordSymbolRegex = /[^A-Za-z0-9\s]/;

/**
 * The same rule as `isValidPassword`, for callers that need one pattern. No lowercase letter is required:
 * nothing on screen asks for one, so requiring it refused 'ABCDEFG1!' without saying why.
 */
export const PasswordRegex = /^(?=.*\d)(?=.*[A-Z])(?=.*[^A-Za-z0-9\s]).{8,}$/;
