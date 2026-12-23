/**
 * Erases everything one person posted to main.thoughts. Takes the user id as $1 and returns one
 * row: `{ blanked, deleted }`.
 *
 * `parentId` is ON DELETE CASCADE, so deleting a thought also deletes every reply under it,
 * whoever wrote it. One person's deletion must not remove what others wrote (decided on #3625):
 * a thought with somebody else's reply anywhere beneath it is kept as an empty placeholder, and
 * the rest are deleted. `kept` therefore starts at the thoughts others replied to and climbs, so
 * that "their post <- their reply <- a friend's reply" keeps both of theirs.
 *
 * A placeholder is not public: the feed only picks public thoughts, and nobody new should be
 * shown an empty post. People already in the thread keep access through their activation.
 *
 * No imports, and shared with scripts/erase-orphaned-thoughts, so that accounts deleted before
 * this existed are cleaned up by the same rules.
 */
const ERASE_USER_THOUGHTS_SQL = `
WITH RECURSIVE kept AS (
    SELECT mine.id, mine."parentId"
    FROM main.thoughts AS mine
    WHERE mine."fromUserId" = $1
        AND EXISTS (
            SELECT 1 FROM main.thoughts AS reply
            WHERE reply."parentId" = mine.id AND reply."fromUserId" <> $1
        )
    UNION
    SELECT parent.id, parent."parentId"
    FROM main.thoughts AS parent
    INNER JOIN kept ON kept."parentId" = parent.id
),
blanked AS (
    UPDATE main.thoughts SET
        message = '',
        medias = NULL,
        "mediaIds" = '',
        "mentionsIds" = '',
        "hashTags" = '',
        "interestsKeys" = '[]'::jsonb,
        category = 'uncategorized',
        locale = NULL,
        latitude = NULL,
        longitude = NULL,
        locality = NULL,
        "isRepost" = false,
        "repostThoughtId" = NULL,
        "isPublic" = false,
        "updatedAt" = NOW()
    WHERE "fromUserId" = $1 AND id IN (SELECT id FROM kept)
    RETURNING id
),
deleted AS (
    DELETE FROM main.thoughts
    WHERE "fromUserId" = $1 AND id NOT IN (SELECT id FROM kept)
    RETURNING id
)
SELECT
    (SELECT COUNT(*)::int FROM blanked) AS blanked,
    (SELECT COUNT(*)::int FROM deleted) AS deleted
`;

export default ERASE_USER_THOUGHTS_SQL;
