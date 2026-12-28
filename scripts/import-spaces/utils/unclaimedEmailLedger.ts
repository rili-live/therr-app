/**
 * The record of which unclaimed listings have been emailed: one row per send in
 * main."userMetrics". It is the only thing that stops the next run from emailing
 * the same business again, so a send that cannot be recorded has to stop the run.
 *
 * Keep this file free of relative imports. Its test runs without a build or
 * node_modules, on Node's own TypeScript support, which cannot resolve them.
 */
import { randomUUID } from 'crypto';

export const METRIC_NAME = 'space.marketing.unclaimedEmailSent';
const METRIC_VALUE_TYPE = 'NUMBER';

interface IQueryable {
  query: (text: string, values?: any[]) => Promise<{ rows: any[] }>;
}

interface IPoolLike {
  connect: () => Promise<IQueryable & { release: () => void }>;
}

export interface ISentEmail {
  /** Primary key of the row. Reusing it on a retry cannot write a second row. */
  id: string;
  spaceId: string;
  businessEmail: string;
}

/** The email went out, but the row that says so was not written. */
export class UnrecordedSendError extends Error {
  spaceId: string;

  constructor(spaceId: string, cause: any) {
    super(`email was sent but not recorded: ${cause?.message || cause}`);
    this.name = 'UnrecordedSendError';
    this.spaceId = spaceId;
  }
}

export async function hasAlreadySentEmail(db: IQueryable, spaceId: string): Promise<boolean> {
  const result = await db.query(
    `SELECT id FROM main."userMetrics"
     WHERE name = $1
       AND dimensions->>'spaceId' = $2
     LIMIT 1`,
    [METRIC_NAME, spaceId],
  );
  return result.rows.length > 0;
}

export async function recordSentEmail(db: IQueryable, sent: ISentEmail): Promise<void> {
  await db.query(
    `INSERT INTO main."userMetrics" (id, name, "userId", value, "valueType", dimensions)
     VALUES ($1, $2, NULL, '1', $3, $4::jsonb)
     ON CONFLICT (id) DO NOTHING`,
    [
      sent.id,
      METRIC_NAME,
      METRIC_VALUE_TYPE,
      JSON.stringify({ spaceId: sent.spaceId, businessEmail: sent.businessEmail }),
    ],
  );
}

/**
 * Writes a row and rolls it back. Run before the first send, so a schema or
 * permission problem stops the batch while no email has gone out yet.
 */
export async function assertCanRecordSends(pool: IPoolLike): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    try {
      await recordSentEmail(client, { id: randomUUID(), spaceId: 'preflight', businessEmail: 'preflight' });
    } finally {
      await client.query('ROLLBACK');
    }
  } finally {
    client.release();
  }
}

/**
 * Sends, then records. A failed send throws its own error and leaves no row. A
 * failed record throws UnrecordedSendError, on which the caller must stop.
 */
export async function sendAndRecord(
  spaceId: string,
  businessEmail: string,
  send: () => Promise<void>,
  record: (sent: ISentEmail) => Promise<void>,
): Promise<void> {
  const sent = { id: randomUUID(), spaceId, businessEmail };
  await send();
  try {
    await record(sent);
  } catch (err) {
    throw new UnrecordedSendError(spaceId, err);
  }
}
