/**
 * Whether a path can be read in more than one way. The gateway forwards paths as they arrive, so it
 * only accepts ones that mean the same to every parser: no backslash, no `#` and no dot segments
 * (also as `%2e`). No client of ours sends any of these in a path.
 */
const isAmbiguousPath = (url: string): boolean => {
    const path = url.split('?')[0];

    return /[\\#]/.test(path) || path.split('/').some((segment) => /^(\.|%2e){1,2}$/i.test(segment));
};

export default isAmbiguousPath;
