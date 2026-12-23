#!/usr/bin/env node
/**
 * Clean up main.thoughts rows left by accounts deleted before account deletion covered them
 * (#3625). Uses the same SQL as account deletion: a thought somebody else replied to is emptied,
 * the rest are deleted.
 *
 *   npx ts-node scripts/erase-orphaned-thoughts            # report only, changes nothing
 *   npx ts-node scripts/erase-orphaned-thoughts --apply    # erase, in one transaction
 *
 * Read the report first. An author with no main.users row is assumed to be a deleted account, so
 * an id you recognise as a bot or a system account means stop. Keep the output: afterwards it is
 * the only list of these ids, and their photos in cloud storage sit under `<id>/`.
 *
 * Credentials come from scripts/import-spaces/.env, like the other production scripts.
 */
import * as dotenv from 'dotenv';
import * as path from 'path';
import { assertDbConnection, createDbPool } from '../import-spaces/utils/db';
import ERASE_USER_THOUGHTS_SQL from '../../therr-services/users-service/src/store/eraseUserThoughtsSql';

dotenv.config({ path: path.resolve(__dirname, '../import-spaces/.env') });
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

const ORPHANED_AUTHORS_SQL = `
    SELECT
        thoughts."fromUserId" AS id,
        COUNT(*)::int AS total,
        COUNT(*) FILTER (WHERE message <> '' OR medias IS NOT NULL OR "mediaIds" <> '')::int AS "withContent",
        string_agg(DISTINCT thoughts."brandVariation", ',') AS brands,
        MAX(thoughts."createdAt") AS latest
    FROM main.thoughts AS thoughts
    WHERE NOT EXISTS (SELECT 1 FROM main.users AS users WHERE users.id = thoughts."fromUserId")
    GROUP BY thoughts."fromUserId"
    ORDER BY total DESC
`;

async function main() {
    const args = process.argv.slice(2);
    const unknownArg = args.find((arg) => arg !== '--apply');
    if (unknownArg) {
        throw new Error(`Unknown argument: ${unknownArg}. The only option is --apply.`);
    }

    const db = createDbPool({ target: 'users' });
    await assertDbConnection(db);

    const client = await db.connect();
    try {
        await client.query('BEGIN');
        const { rows: authors } = await client.query(ORPHANED_AUTHORS_SQL);
        console.log(`\nAuthors with thoughts but no account: ${authors.length}`);
        authors.forEach((author) => console.log(
            `   ${author.id}  thoughts=${author.total}  withContent=${author.withContent}`
            + `  brands=${author.brands}  latest=${author.latest.toISOString()}`,
        ));

        // The report runs the real thing and rolls it back, so its numbers are not an estimate.
        // Repeated because erasing one account's replies can leave another's placeholder empty.
        let deleted = 0;
        let deletedThisPass = 0;
        do {
            deletedThisPass = 0;
            // eslint-disable-next-line no-restricted-syntax
            for (const author of authors) {
                // eslint-disable-next-line no-await-in-loop
                const { rows: [result] } = await client.query(ERASE_USER_THOUGHTS_SQL, [author.id]);
                deletedThisPass += result.deleted;
            }
            deleted += deletedThisPass;
        } while (deletedThisPass > 0);

        const { rows: left } = await client.query(ORPHANED_AUTHORS_SQL);
        const emptied = left.reduce((sum, author) => sum + author.total, 0);
        const stillWithContent = left.reduce((sum, author) => sum + author.withContent, 0);
        if (stillWithContent) {
            throw new Error(`${stillWithContent} thoughts would still hold content. Nothing was changed.`);
        }

        const isApplying = args.includes('--apply');
        await client.query(isApplying ? 'COMMIT' : 'ROLLBACK');
        console.log(`\n${isApplying ? 'Done' : 'Report only, nothing changed. With --apply'}: `
            + `${deleted} deleted, ${emptied} emptied and kept for other people's replies.`);
    } catch (err) {
        await client.query('ROLLBACK');
        throw err;
    } finally {
        client.release();
        await db.end();
    }
}

main().catch((err) => {
    console.error(`\nError: ${err.message}`);
    process.exit(1);
});
