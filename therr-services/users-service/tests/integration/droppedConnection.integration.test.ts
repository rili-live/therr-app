/**
 * Integration Tests — a database connection that drops during a transaction (#3930)
 *
 * It used to end the whole process, through an 'error' event on a client nobody listened to. Only a
 * real connection emits that, so a stubbed store cannot show it.
 *
 * Prerequisites: see oneFreezePerMissedDay.integration.test.ts
 */
import { expect } from 'chai';
import { randomUUID } from 'crypto';
import sinon from 'sinon';
import { CurrencyTransactionMessages } from 'therr-js-utilities/constants';
import { createCheckin, deleteCheckin } from '../../src/handlers/habitCheckins';
import { evaluateDailyStreak } from '../../src/handlers/helpers/dailyStreak';
import { transferCoins } from '../../src/handlers/rewards';
import Store from '../../src/store';
import { TRANSFER_USER_NOT_FOUND } from '../../src/store/UsersStore';
import { getLocalDate } from '../../src/utilities/dailyStreak';
import { getTestConnection, checkConnection } from './testDbConnection';

const TIME_ZONE = 'America/Chicago';
const wait = (ms: number) => new Promise((resolve) => { setTimeout(resolve, ms); });

/**
 * Runs `work` while another connection holds the rows `lockSql` locks, ends the connection that waits
 * for them, and resolves with how `work` ended and every error that would have ended the process.
 */
const cutOff = async (lockSql: string, params: any[], work: () => Promise<any>) => {
    const uncaught: Error[] = [];
    const onUncaught = (err: Error) => { uncaught.push(err); };
    const mochaListeners = process.listeners('uncaughtException');
    process.removeAllListeners('uncaughtException');
    process.on('uncaughtException', onUncaught);
    const holder = await getTestConnection().write.connect();
    let killed = 0;
    let outcome: { result?: any; error?: any };

    try {
        await holder.query('BEGIN');
        await holder.query(lockSql, params);
        const ending = work().then((result) => ({ result }), (error) => ({ error }));
        for (let i = 0; i < 100 && !killed; i += 1) {
            // eslint-disable-next-line no-await-in-loop
            await wait(20);
            // eslint-disable-next-line no-await-in-loop
            killed = (await holder.query(`SELECT pg_terminate_backend(pid) FROM pg_stat_activity
                WHERE application_name = 'users-service:write' AND wait_event_type = 'Lock'
                    AND pg_backend_pid() = ANY(pg_blocking_pids(pid))`)).rowCount || 0;
        }
        // Before `work` ends: a check-in may try again, and would wait for these rows a second time.
        await holder.query('ROLLBACK');
        outcome = await ending;
        await wait(50);
    } finally {
        await holder.query('ROLLBACK');
        holder.release();
        process.removeListener('uncaughtException', onUncaught);
        mochaListeners.forEach((listener) => process.on('uncaughtException', listener));
    }
    expect(killed, 'connections ended').to.equal(1);

    return { ...outcome, uncaught };
};

describe('Integration Tests - a connection that drops during a transaction (#3930)', () => {
    let skipTests = false;
    let userId: string;
    let habitGoalId: string;
    const query = (sql: string, params: any[]) => getTestConnection().write.query(sql, params).then(({ rows }) => rows);

    const invoke = async (handler: any, extra: any) => {
        const res: any = {
            status(code: number) {
                res.statusCode = code;
                return res;
            },
            send(body: any) {
                res.body = body;
                return res;
            },
        };
        await handler({
            headers: {
                'x-userid': userId,
                'x-username': 'drop-tester',
                'x-localecode': 'en-us',
                'x-brand-variation': 'habits',
                authorization: 'Bearer test',
            },
            params: {},
            query: {},
            body: {},
            ...extra,
        }, res, () => undefined);
        return res;
    };
    const checkIn = () => invoke(createCheckin, {
        body: {
            habitGoalId, scheduledDate: getLocalDate(TIME_ZONE), timeZone: TIME_ZONE, status: 'completed',
        },
    });
    const undo = (id: string) => invoke(deleteCheckin, { params: { id } });
    const DAILY_STREAK_ROW = 'SELECT 1 FROM habits."user_daily_streaks" WHERE "userId" = $1 FOR UPDATE';

    before(async () => {
        skipTests = !(await checkConnection());
        if (skipTests) {
            console.log('\n⚠️  Database not available. Skipping integration tests.\n');
        }
    });

    beforeEach(async () => {
        if (skipTests) return;
        const name = `drop-${Date.now()}`;
        [{ id: userId }] = await query(`
            INSERT INTO main."users" ("userName", "firstName", "lastName", "email", "password", "accessLevels", "settingsTimezone")
            VALUES ($1::text, 'Drop', 'Tester', $1::text || '@example-test.com', 'x', '["user.default"]', $2) RETURNING id
        `, [name, TIME_ZONE]);
        [{ id: habitGoalId }] = await query(`
            INSERT INTO habits."habit_goals" ("createdByUserId", "name", "goalType", "frequencyType", "category")
            VALUES ($1, 'Test Habit', 'build_good', 'daily', 'health') RETURNING id
        `, [userId]);
        await query(`
            INSERT INTO habits."user_habits" ("userId", "habitGoalId", "status", "startedAt") VALUES ($1, $2, 'active', now())
        `, [userId, habitGoalId]);
        await query('INSERT INTO habits."user_daily_streaks" ("userId") VALUES ($1)', [userId]);
    });

    afterEach(async () => {
        if (skipTests) return;
        await query('DELETE FROM main."users" WHERE id = $1', [userId]);
    });

    it('during a check-in leaves the process running, and the day still counts', async function run() {
        if (skipTests) this.skip();
        const { uncaught, result } = await cutOff(DAILY_STREAK_ROW, [userId], checkIn);

        expect(uncaught).to.deep.equal([]);
        expect(result.statusCode).to.equal(201);
        // Opening the app settles the daily streak again, on a new connection.
        await evaluateDailyStreak(userId, getLocalDate(TIME_ZONE));
        const [{ currentStreak }] = await query('SELECT "currentStreak" FROM habits."user_daily_streaks" WHERE "userId" = $1', [userId]);
        expect(currentStreak).to.equal(1);
    });

    it('during an undo fails the undo and changes nothing', async function run() {
        if (skipTests) this.skip();
        const { body: { id } } = await checkIn();
        const { uncaught, error } = await cutOff(DAILY_STREAK_ROW, [userId], () => Store.habitCheckins.undo(id, userId));

        expect(uncaught).to.deep.equal([]);
        expect(error).to.be.instanceOf(Error);
        expect(await query('SELECT 1 FROM habits."habit_checkins" WHERE id = $1', [id])).to.have.length(1);
        expect((await undo(id)).statusCode).to.equal(200);
        expect(await query('SELECT 1 FROM habits."habit_checkins" WHERE id = $1', [id])).to.have.length(0);
    });

    it('during a coin transfer reports the failure and moves no coins', async function run() {
        if (skipTests) this.skip();
        await query('UPDATE main."users" SET "settingsTherrCoinTotal" = 10 WHERE id = $1', [userId]);
        const { uncaught, result } = await cutOff(
            'SELECT 1 FROM main."users" WHERE id = $1 FOR UPDATE',
            [userId],
            () => Store.users.transferTherrCoin(userId, userId, 3),
        );

        expect(uncaught).to.deep.equal([]);
        expect(result.transactionStatus).to.equal('unknown');
        const [{ settingsTherrCoinTotal }] = await query('SELECT "settingsTherrCoinTotal" FROM main."users" WHERE id = $1', [userId]);
        expect(Number(settingsTherrCoinTotal)).to.equal(10);
    });
});

describe('Integration Tests - coin transfers', () => {
    it('refuses more than the sender has, and leaves both balances alone', async function run() {
        if (!(await checkConnection())) this.skip();
        const db = getTestConnection().write;
        const { rows } = await db.query(`
            INSERT INTO main."users" ("userName", "firstName", "lastName", "email", "password", "accessLevels", "settingsTherrCoinTotal")
            SELECT n, 'Coin', 'Tester', n || '@example-test.com', 'x', '["user.default"]', 5
            FROM unnest($1::text[]) AS n RETURNING id
        `, [[`coin-a-${Date.now()}`, `coin-b-${Date.now()}`]]);
        const [from, to] = rows.map(({ id }) => id);
        const balances = async () => (await db.query(
            'SELECT "settingsTherrCoinTotal" AS total FROM main."users" WHERE id = ANY($1::uuid[]) ORDER BY id = $2',
            [[from, to], to],
        )).rows.map(({ total }) => Number(total));

        try {
            expect((await Store.users.transferTherrCoin(from, to, 6)).transactionStatus).to.equal(CurrencyTransactionMessages.INSUFFICIENT_FUNDS);
            expect(await balances()).to.deep.equal([5, 5]);
            expect((await Store.users.transferTherrCoin(from, to, 2)).transactionStatus).to.equal('success');
            expect(await balances()).to.deep.equal([3, 7]);
        } finally {
            await db.query('DELETE FROM main."users" WHERE id = ANY($1::uuid[])', [[from, to]]);
        }
    });

    it('changes no balance when the sender or the recipient has no account (#3941)', async function run() {
        if (!(await checkConnection())) this.skip();
        const db = getTestConnection().write;
        const missingId = randomUUID();
        const { rows: [{ id }] } = await db.query(`
            INSERT INTO main."users" ("userName", "firstName", "lastName", "email", "password", "accessLevels", "settingsTherrCoinTotal")
            VALUES ($1::text, 'Coin', 'Tester', $1::text || '@example-test.com', 'x', '["user.default"]', 5) RETURNING id
        `, [`coin-c-${Date.now()}`]);
        const send = async (fromUserId: string, toUserId: string) => {
            const res: any = { status: sinon.stub().returnsThis(), send: sinon.stub().returnsThis() };
            await transferCoins({
                headers: { 'x-localecode': 'en-us', 'x-brand-variation': 'therr' },
                body: { fromUserId, toUserId, amount: 2 },
            } as any, res);
            return res.status.args;
        };
        const balance = async () => Number((await db.query(
            'SELECT "settingsTherrCoinTotal" AS total FROM main."users" WHERE id = $1',
            [id],
        )).rows[0].total);

        try {
            // The store on its own: an account can be deleted after the handler has read it.
            expect((await Store.users.transferTherrCoin(id, missingId, 2)).transactionStatus).to.equal(TRANSFER_USER_NOT_FOUND);
            expect(await balance()).to.equal(5);
            expect((await Store.users.transferTherrCoin(missingId, id, 2)).transactionStatus).to.equal(TRANSFER_USER_NOT_FOUND);
            expect(await balance()).to.equal(5);

            expect(await send(id, missingId)).to.deep.equal([[404]]);
            expect(await send(missingId, id)).to.deep.equal([[404]]);
            expect(await balance()).to.equal(5);
        } finally {
            await db.query('DELETE FROM main."users" WHERE id = $1', [id]);
        }
    });
});
