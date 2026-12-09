/**
 * Whether a token refresh should bump the user's `brandVariations[].lastSeenAt` for `brand` (#3063).
 *
 * The app stays signed in through refresh tokens, and before this only an interactive login moved
 * `lastSeenAt`, so a user who opened the app daily read as never having come back. A refresh is the
 * signal that the app was opened; recording it on every refresh would be a write per app open, so
 * it is recorded at most once per user per UTC day.
 *
 * True when the brand has no entry yet (the same append a login would make), when its `lastSeenAt`
 * is missing or unparsable, or when it falls on an earlier UTC day than `now`.
 */
export const shouldRecordBrandLastSeen = (
    brandVariations: any,
    brand: string | undefined | null,
    now: Date = new Date(),
): boolean => {
    if (!brand) return false;
    const entries = Array.isArray(brandVariations) ? brandVariations : [];
    const entry = entries.find((e: any) => e && e.brand === brand);
    if (!entry?.lastSeenAt) return true;

    const lastSeen = new Date(entry.lastSeenAt);
    if (Number.isNaN(lastSeen.getTime())) return true;

    return lastSeen.toISOString().slice(0, 10) < now.toISOString().slice(0, 10);
};
