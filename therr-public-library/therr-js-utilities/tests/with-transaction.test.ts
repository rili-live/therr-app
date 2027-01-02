import { expect } from 'chai';
import { EventEmitter } from 'events';
import { withPooledClient, withTransaction } from '../src/db';

// A client as pg hands it out: an emitter nobody listens to, so an unheard 'error' throws.
class FakeClient extends EventEmitter {
    sent: string[] = [];

    released: (Error | undefined)[] = [];

    failing: { [sql: string]: Error } = {};

    query = async (sql: string): Promise<{ rows: any[] }> => {
        this.sent.push(sql);
        if (this.failing[sql]) {
            throw this.failing[sql];
        }
        return { rows: [] };
    };

    release = (err?: Error) => {
        this.released.push(err);
    };
}

describe('withTransaction', () => {
    let client: FakeClient;
    let pool: { connect: () => Promise<FakeClient> };

    beforeEach(() => {
        client = new FakeClient();
        pool = { connect: async () => client };
    });

    it('commits, resolves with the result, and pools the client', async () => {
        const result = await withTransaction(pool, async (tx) => {
            await tx.query('work');
            return 'done';
        });

        expect(result).to.equal('done');
        expect(client.sent).to.deep.equal(['BEGIN', 'work', 'COMMIT']);
        expect(client.released).to.deep.equal([undefined]);
        expect(client.listenerCount('error')).to.equal(0);
    });

    it('rolls back and rejects with the error of the work', async () => {
        client.failing.work = new Error('bad row');
        const error = await withTransaction(pool, (tx) => tx.query('work')).catch((err) => err);

        expect(error.message).to.equal('bad row');
        expect(client.sent).to.deep.equal(['BEGIN', 'work', 'ROLLBACK']);
        expect(client.released).to.deep.equal([undefined]);
    });

    it('rolls back when the commit fails', async () => {
        client.failing.COMMIT = new Error('deferred constraint');
        const error = await withTransaction(pool, async () => 'done').catch((err) => err);

        expect(error.message).to.equal('deferred constraint');
        expect(client.sent).to.deep.equal(['BEGIN', 'COMMIT', 'ROLLBACK']);
    });

    it('ends early without an error, and without a commit', async () => {
        const result = await withTransaction(pool, async (tx, rollback) => rollback('nothing to do'));

        expect(result).to.equal('nothing to do');
        expect(client.sent).to.deep.equal(['BEGIN', 'ROLLBACK']);
        expect(client.released).to.deep.equal([undefined]);
    });

    it('destroys a client that cannot roll back, and keeps the first error', async () => {
        client.failing.work = new Error('bad row');
        client.failing.ROLLBACK = new Error('not queryable');
        const error = await withTransaction(pool, (tx) => tx.query('work')).catch((err) => err);

        expect(error.message).to.equal('bad row');
        expect(client.released).to.deep.equal([client.failing.ROLLBACK]);
    });

    it('hears a connection that drops between two queries, and destroys the client', async () => {
        const dropped = new Error('Connection terminated unexpectedly');
        const error = await withTransaction(pool, async (tx) => {
            client.emit('error', dropped);
            client.failing.work = new Error('not queryable');
            await tx.query('work');
        }).catch((err) => err);

        expect(error.message).to.equal('not queryable');
        expect(client.released).to.have.length(1);
        expect(client.released[0]).to.be.instanceOf(Error);
    });

    it('rejects when the pool has no client to give', async () => {
        const error = await withTransaction({ connect: () => Promise.reject(new Error('timeout')) }, async () => 'done').catch((err) => err);

        expect(error.message).to.equal('timeout');
    });
});

describe('withPooledClient', () => {
    it('destroys the client when its connection drops, though the work itself succeeds', async () => {
        const client = new FakeClient();
        const dropped = new Error('Connection terminated unexpectedly');
        const result = await withPooledClient({ connect: async () => client }, async () => {
            client.emit('error', dropped);
            return 'done';
        });

        expect(result).to.equal('done');
        expect(client.released).to.deep.equal([dropped]);
    });

    it('destroys the client when asked to', async () => {
        const client = new FakeClient();
        const reason = new Error('still locked');
        await withPooledClient({ connect: async () => client }, async (_client, discard) => discard(reason));

        expect(client.sent).to.deep.equal([]);
        expect(client.released).to.deep.equal([reason]);
    });
});
