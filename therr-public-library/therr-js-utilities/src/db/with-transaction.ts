/** The parts of a `pg` pool and client used here. Structural, so this package needs no `pg` types. */
export interface IPooledClient {
    query: (sql: string, values?: any[]) => Promise<any>;
    on: (event: 'error', listener: (err: Error) => void) => any;
    removeListener: (event: 'error', listener: (err: Error) => void) => any;
    release: (err?: Error) => void;
}

export interface IClientPool {
    connect: () => Promise<IPooledClient>;
}

/**
 * Run `work` on one connection taken from the pool, and always give the connection back.
 *
 * The pool stops listening to a client while it is checked out. If its connection then drops, `pg`
 * emits an `error` event on it, and an `error` event nobody hears ends the process, whatever the
 * `try/catch` around the queries does (#3930). So never call `pool.connect()` yourself: this
 * listens, and a dropped connection fails only the work that was using it.
 *
 * A connection that dropped is destroyed instead of pooled. Call `discard` to have that done for any
 * other reason, such as a session lock that could not be released.
 */
export const withPooledClient = async <T>(
    pool: IClientPool,
    work: (client: IPooledClient, discard: (reason: Error) => void) => Promise<T>,
): Promise<T> => {
    const client = await pool.connect();
    let releaseError: Error | undefined;
    const discard = (reason: Error) => {
        releaseError = reason;
    };
    client.on('error', discard);

    try {
        return await work(client, discard);
    } finally {
        client.removeListener('error', discard);
        client.release(releaseError);
    }
};

/**
 * Run `work` in a transaction: committed when it resolves, rolled back when it rejects. The
 * rejection is always the one `work` caused, even when the rollback fails as well.
 *
 * To end early with nothing written and no error, `return rollback(result)`. Run no more queries
 * after that. See `withPooledClient` for what happens when the connection drops.
 */
export const withTransaction = <T>(
    pool: IClientPool,
    work: (client: IPooledClient, rollback: <R>(result: R) => Promise<R>) => Promise<T>,
): Promise<T> => {
    const runTransaction = async (client: IPooledClient, discard: (reason: Error) => void) => {
        let isRolledBack = false;
        const rollback = async <R>(result: R): Promise<R> => {
            await client.query('ROLLBACK');
            isRolledBack = true;
            return result;
        };

        try {
            await client.query('BEGIN');
            const result = await work(client, rollback);
            if (!isRolledBack) {
                await client.query('COMMIT');
            }
            return result;
        } catch (err) {
            // A connection that cannot roll back must not go back to the pool mid-transaction.
            await client.query('ROLLBACK').catch(discard);
            throw err;
        }
    };

    return withPooledClient(pool, runTransaction);
};
