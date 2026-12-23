// Tests for the send ledger behind send-unclaimed-emails. The insert once named a column the table
// does not have, so every email went out and none was recorded, and a second run would have emailed
// the same businesses again.
//
// The column check reads the migrations, so it needs no database.
//
// Run: node scripts/import-spaces/tests/unclaimedEmailLedger.test.js (part of `npm run test:harness`).
//
// That job installs nothing, so this is plain CommonJS and loads the .ts file through Node itself.
/* eslint-disable @typescript-eslint/no-var-requires, import/extensions */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const {
  assertCanRecordSends, hasAlreadySentEmail, recordSentEmail, sendAndRecord, UnrecordedSendError,
} = require('../utils/unclaimedEmailLedger.ts');

const MIGRATIONS = path.resolve(__dirname, '../../../therr-services/users-service/src/store/migrations');

const tests = [];
const test = (name, fn) => tests.push({ name, fn });

// Stands in for main."userMetrics": keeps inserted rows by id and answers the lookup from them.
const makeDb = ({ insertError } = {}) => {
  const rows = new Map();
  const statements = [];
  return {
    rows,
    statements,
    query: async (sql, params) => {
      statements.push(sql);
      if (/^\s*INSERT/.test(sql)) {
        if (insertError) throw insertError;
        const [id, , , dimensions] = params;
        if (!rows.has(id)) rows.set(id, JSON.parse(dimensions));
      }
      if (/^\s*SELECT/.test(sql)) {
        return { rows: [...rows.values()].filter((dimensions) => dimensions.spaceId === params[1]) };
      }
      return { rows: [] };
    },
  };
};

test('the insert names only columns the userMetrics migrations create', async () => {
  const db = makeDb();
  await recordSentEmail(db, { id: 'a', spaceId: 's1', businessEmail: 'a@example.com' });
  const inserted = db.statements[0].match(/"userMetrics" \(([^)]*)\)/)[1].split(',').map((c) => c.trim().replace(/"/g, ''));

  const source = fs.readdirSync(MIGRATIONS)
    .filter((file) => file.includes('main.userMetrics'))
    .map((file) => fs.readFileSync(path.join(MIGRATIONS, file), 'utf8'))
    .join('\n');
  const created = [...source.matchAll(/table\.(?:uuid|string|double|jsonb|timestamp)\('(\w+)'/g)].map((m) => m[1]);

  assert.ok(created.includes('dimensions'), 'the migrations were not parsed');
  assert.deepStrictEqual(inserted.filter((column) => !created.includes(column)), []);
});

test('a send leaves one row, and the space then counts as emailed', async () => {
  const db = makeDb();
  let sends = 0;
  assert.strictEqual(await hasAlreadySentEmail(db, 's1'), false);
  await sendAndRecord('s1', 'a@example.com', async () => { sends += 1; }, (sent) => recordSentEmail(db, sent));
  assert.strictEqual(sends, 1);
  assert.deepStrictEqual([...db.rows.values()], [{ spaceId: 's1', businessEmail: 'a@example.com' }]);
  assert.strictEqual(await hasAlreadySentEmail(db, 's1'), true);
  assert.strictEqual(await hasAlreadySentEmail(db, 's2'), false);
});

test('recording again after a lost reply does not write a second row', async () => {
  const db = makeDb();
  await sendAndRecord('s1', 'a@example.com', async () => undefined, async (sent) => {
    await recordSentEmail(db, sent);
    await recordSentEmail(db, sent);
  });
  assert.strictEqual(db.rows.size, 1);
  assert.match(db.statements[0], /ON CONFLICT \(id\) DO NOTHING/);
});

test('a failed send keeps its own error and records nothing', async () => {
  const db = makeDb();
  await assert.rejects(
    sendAndRecord('s1', 'a@example.com', async () => { throw new Error('ses down'); }, (sent) => recordSentEmail(db, sent)),
    (err) => err.message === 'ses down' && !(err instanceof UnrecordedSendError),
  );
  assert.strictEqual(db.rows.size, 0);
});

test('a send that cannot be recorded is reported as such, with its space', async () => {
  const db = makeDb({ insertError: new Error('no such column') });
  await assert.rejects(
    sendAndRecord('s1', 'a@example.com', async () => undefined, (sent) => recordSentEmail(db, sent)),
    (err) => err instanceof UnrecordedSendError && err.spaceId === 's1' && /no such column/.test(err.message),
  );
});

test('the preflight rolls its row back and releases the connection, also when the insert fails', async () => {
  for (const insertError of [undefined, new Error('no such column')]) {
    const db = makeDb({ insertError });
    let released = 0;
    const check = assertCanRecordSends({ connect: async () => ({ ...db, release: () => { released += 1; } }) });
    if (insertError) await assert.rejects(check, /no such column/);
    else await check;
    assert.strictEqual(db.statements[0], 'BEGIN');
    assert.strictEqual(db.statements.at(-1), 'ROLLBACK');
    assert.strictEqual(released, 1);
  }
});

(async () => {
  let failed = 0;
  for (const { name, fn } of tests) {
    try {
      await fn();
      console.log(`  ok  ${name}`);
    } catch (err) {
      failed += 1;
      console.error(`FAIL  ${name}\n      ${err.stack}`);
    }
  }
  console.log(`\n${tests.length - failed}/${tests.length} passed`);
  process.exit(failed ? 1 : 0);
})();
