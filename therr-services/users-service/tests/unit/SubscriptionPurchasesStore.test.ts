import { expect } from 'chai';
import sinon from 'sinon';
import SubscriptionPurchasesStore from '../../src/store/SubscriptionPurchasesStore';

/**
 * The "one Play token, one account" invariant.
 *
 * `upsertByPurchaseToken` writes `userId` as part of the updatable column set, so
 * an update against a token another account already owns silently re-points the
 * row and hands the second account the first account's paid subscription. The
 * UNIQUE(purchaseToken) index does not stop that — it only stops a second INSERT,
 * and this path writes *through* the existing row rather than past it.
 *
 * The handler checks ownership too, but its read is outside this transaction, so
 * two concurrent verifies of the same stolen token can both see "unclaimed". This
 * is the check that has to hold.
 */
const makeFakeClient = (existingRow: any) => {
    const queries: string[] = [];
    const client = {
        queries,
        released: false,
        query: (sql: string) => {
            queries.push(sql);

            if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') {
                return Promise.resolve({ rows: [] });
            }
            if (sql.trim().toLowerCase().startsWith('select')) {
                return Promise.resolve({ rows: existingRow ? [existingRow] : [] });
            }

            return Promise.resolve({ rows: [{ id: 'sub-1', userId: 'user-1' }] });
        },
        on: sinon.stub(),
        removeListener: sinon.stub(),
        release: () => {
            client.released = true;
        },
    };
    return client;
};

const makeStore = (existingRow: any) => {
    const client = makeFakeClient(existingRow);
    const store = new SubscriptionPurchasesStore({
        read: { query: sinon.stub().resolves({ rows: [] }) },
        write: {
            query: sinon.stub().resolves({ rows: [] }),
            connect: () => Promise.resolve(client),
        },
    } as any);

    return { store, client };
};

const params = (overrides: any = {}) => ({
    userId: 'user-1',
    platform: 'android',
    productId: 'habits_premium_monthly',
    purchaseToken: 'sub-token-abc',
    status: 'active' as const,
    ...overrides,
});

describe('SubscriptionPurchasesStore.upsertByPurchaseToken', () => {
    it('updates in place when the same account re-verifies its own token', async () => {
        const { store } = makeStore({ id: 'sub-1', userId: 'user-1' });

        const result = await store.upsertByPurchaseToken(params());

        expect(result.wasAlreadyRecorded).to.equal(true);
    });

    it('inserts a new row for a token nothing has recorded yet', async () => {
        const { store } = makeStore(null);

        const result = await store.upsertByPurchaseToken(params());

        expect(result.wasAlreadyRecorded).to.equal(false);
    });

    it('refuses to re-point a token that another account already owns', async () => {
        const { store } = makeStore({ id: 'sub-1', userId: 'other-user' });

        let threw = false;
        try {
            await store.upsertByPurchaseToken(params());
        } catch (err: any) {
            threw = true;
            expect(err.message).to.contain('other-user');
        }

        expect(threw).to.equal(true);
    });

    it('rolls back and releases the client when the ownership guard trips', async () => {
        const { store, client } = makeStore({ id: 'sub-1', userId: 'other-user' });

        await store.upsertByPurchaseToken(params()).catch(() => undefined);

        // The supersede UPDATE has already run by the time the guard trips, so the
        // rollback is what keeps it from landing — a committed transaction here would
        // expire the rightful owner's active row on behalf of the second account.
        expect(client.queries).to.include('ROLLBACK');
        expect(client.queries).to.not.include('COMMIT');
        expect(client.released).to.equal(true);
    });

    /**
     * `adoptedAt` marks a row whose owner a Play notification inferred. Only such a
     * row may move to the account whose device presents the token.
     */
    describe('adopted rows', () => {
        const findUpdate = (queries: string[]) => queries.find((sql) => sql.trim().toLowerCase().startsWith('update')
            && sql.includes('"purchaseToken" = \'sub-token-abc\''));

        it('lets a client verify claim a row a Play notification adopted for another account', async () => {
            const { store } = makeStore({ id: 'sub-1', userId: 'other-user', adoptedAt: new Date() });

            const result = await store.upsertByPurchaseToken(params({ claimAdopted: true, adoptedAt: null }));

            expect(result.previousUserId).to.equal('other-user');
        });

        it('still refuses a claim of a row a client already verified', async () => {
            const { store } = makeStore({ id: 'sub-1', userId: 'other-user', adoptedAt: null });

            let threw = false;
            await store.upsertByPurchaseToken(params({ claimAdopted: true, adoptedAt: null })).catch(() => { threw = true; });

            expect(threw).to.equal(true);
        });

        it('does not re-mark a row a client already verified as adopted', async () => {
            // A notification that read "no row" before a verify landed then writes through
            // the verified row. Re-marking it would make it claimable by another account.
            const { store, client } = makeStore({ id: 'sub-1', userId: 'user-1', adoptedAt: null });

            await store.upsertByPurchaseToken(params({ adoptedAt: new Date() }));

            expect(findUpdate(client.queries)).to.not.contain('"adoptedAt"');
        });

        it('marks a newly recorded row as adopted', async () => {
            const { store, client } = makeStore(null);

            await store.upsertByPurchaseToken(params({ adoptedAt: new Date('2026-12-09T00:00:00.000Z') }));

            const insert = client.queries.find((sql) => sql.trim().toLowerCase().startsWith('insert'));
            expect(insert).to.contain('2026-12-09T00:00:00.000Z');
        });
    });

    /**
     * Timestamps reach the store as `new Date(<string from Play>)`. An unparseable
     * string gives an `Invalid Date`, which is truthy — so the previous
     * `d ? d.toISOString() : null` threw a RangeError and 500'd a purchase that had
     * already been verified and paid for, over a reporting-only column.
     */
    describe('timestamp coercion', () => {
        it('stores an unparseable startTime as NULL rather than throwing', async () => {
            const { store, client } = makeStore(null);

            const result = await store.upsertByPurchaseToken(params({
                startTime: new Date('not-a-date'),
            }));

            expect(result.wasAlreadyRecorded).to.equal(false);
            const insert = client.queries.find((q) => q.trim().toLowerCase().startsWith('insert'));
            expect(insert).to.be.a('string');
            expect(insert).to.not.contain('Invalid Date');
        });

        it('stores an unparseable expiryTime as NULL rather than throwing', async () => {
            const { store } = makeStore(null);

            const result = await store.upsertByPurchaseToken(params({
                expiryTime: new Date('also-not-a-date'),
            }));

            expect(result.wasAlreadyRecorded).to.equal(false);
        });

        it('still writes a valid timestamp through as an ISO string', async () => {
            const { store, client } = makeStore(null);
            const startTime = new Date('2026-09-01T00:00:00.000Z');

            await store.upsertByPurchaseToken(params({ startTime }));

            const insert = client.queries.find((q) => q.trim().toLowerCase().startsWith('insert'));
            expect(insert).to.contain('2026-09-01T00:00:00.000Z');
        });
    });
});

describe('SubscriptionPurchasesStore.getActiveByUserId', () => {
    const makePools = () => ({
        read: { query: sinon.stub().resolves({ rows: [] }) },
        write: { query: sinon.stub().resolves({ rows: [] }) },
    });

    it('reads the replica by default', async () => {
        const pools = makePools();
        await new SubscriptionPurchasesStore(pools as any).getActiveByUserId('user-1');

        expect(pools.read.query.calledOnce).to.equal(true);
        expect(pools.write.query.called).to.equal(false);
    });

    it('reads the primary when asked, for a caller that has just moved a row', async () => {
        const pools = makePools();
        await new SubscriptionPurchasesStore(pools as any).getActiveByUserId('user-1', { fromPrimary: true });

        expect(pools.write.query.calledOnce).to.equal(true);
        expect(pools.read.query.called).to.equal(false);
    });
});
