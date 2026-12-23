// Tests for the pure half of scripts/retention-report — the parts that decide what the report is
// allowed to read and print. The SQL itself runs only against a real database; what is checked
// here is that it cannot write, cannot leak, and cannot quietly count internal accounts.
//
// Run: node scripts/retention-report/tests/retention-report.test.js (part of `npm run test:harness`).

const assert = require('assert');
const {
    COHORT_SQL,
    GATE_CONFIG,
    SECTIONS,
    appendGateSection,
    buildGateWeeks,
    completeWeeksSince,
    evaluateGates,
    assertNoPii,
    normalizeRow,
    parseArgs,
    parseEnvFile,
    renderReport,
    renderTable,
    resolveConnection,
    runSections,
    sectionParams,
} = require('../index');

const tests = [];
const test = (name, fn) => tests.push({ name, fn });

// --- read-only -------------------------------------------------------------

test('every section is a single read: no write or DDL keyword anywhere', () => {
    const writeKeyword = /\b(INSERT|UPDATE|DELETE|MERGE|TRUNCATE|DROP|ALTER|CREATE|GRANT|REVOKE|COPY)\b/i;
    SECTIONS.forEach((section) => {
        assert.ok(!writeKeyword.test(section.sql), `${section.key} contains a write keyword`);
    });
});

test('the connection is read-only before any statement runs', () => {
    const { config } = resolveConnection({
        DB_HOST_MAIN_READ: 'h', DB_USER_MAIN_READ: 'u', DB_PASSWORD_MAIN_READ: 'p', USERS_SERVICE_DATABASE: 'd',
    });
    assert.match(config.options, /default_transaction_read_only=on/);
});

test('prefers the READ replica and ignores WRITE credentials unless allowed', () => {
    const env = {
        DB_HOST_MAIN_WRITE: 'writer', DB_USER_MAIN_WRITE: 'wu', DB_PASSWORD_MAIN_WRITE: 'wp', USERS_SERVICE_DATABASE: 'd',
    };
    const refused = resolveConnection(env);
    assert.deepStrictEqual(refused.missing, ['DB_HOST_MAIN_READ', 'DB_USER_MAIN_READ', 'DB_PASSWORD_MAIN_READ']);

    const allowed = resolveConnection(env, { allowWriteCredentials: true });
    assert.deepStrictEqual(allowed.missing, []);
    assert.strictEqual(allowed.usesWriteCredentials, true);
    assert.strictEqual(allowed.config.host, 'writer');

    const both = resolveConnection({ ...env, DB_HOST_MAIN_READ: 'replica' }, { allowWriteCredentials: true });
    assert.strictEqual(both.config.host, 'replica');
});

// --- who is counted --------------------------------------------------------

test('the cohort excludes superusers, bots and test.local accounts', () => {
    assert.match(COHORT_SQL, /"isSuperUser"/);
    assert.match(COHORT_SQL, /"isBot"/);
    assert.match(COHORT_SQL, /user\.admin\.super/);
    assert.match(COHORT_SQL, /test\.local/);
});

test('every section counts from the shared cohort, so no section can include internal accounts alone', () => {
    SECTIONS.forEach((section) => {
        assert.ok(section.sql.includes(COHORT_SQL), `${section.key} does not use COHORT_SQL`);
    });
});

test('passes exactly the parameters each section references', () => {
    SECTIONS.forEach((section) => {
        const params = sectionParams(section, { days: 30 });
        const highest = Math.max(...[...section.sql.matchAll(/\$(\d+)/g)].map((m) => Number(m[1])));
        assert.strictEqual(params.length, highest, `${section.key}: ${params.length} params for $${highest}`);
    });
    assert.deepStrictEqual(sectionParams({ sql: '$1 $2 $3' }, { days: 14, includeInternal: true }), ['habits', true, 14]);
});

test('weekly engaged users: 12 ISO weeks of distinct completed check-ins, with the splits named (#3272)', () => {
    const section = SECTIONS.find((s) => s.key === 'weeklyEngaged');
    assert.ok(section, 'weeklyEngaged section is missing');
    // 77 days back from this week's Monday, stepping 7 days, is 12 rows including the current week.
    assert.match(section.sql, /date_trunc\('week', CURRENT_DATE\)::date - 77/);
    assert.match(section.sql, /interval '7 days'/);
    assert.match(section.sql, /IYYY-"W"IW/);
    // Only completed check-ins, on the user's own day: the shared CHECKIN_DAYS_SQL.
    assert.match(section.sql, /c\.status = 'completed'/);
    assert.match(section.sql, /COALESCE\(c\."localDate", c\."scheduledDate"\)/);
    ['engaged_users', 'new_users', 'retained', 'resurrected', 'paired', 'solo'].forEach((column) => {
        assert.match(section.sql, new RegExp(`AS ${column}\\b`), column);
    });
    // Aggregates only: it must never select a user id into its output.
    assert.doesNotThrow(() => assertNoPii('weeklyEngaged', [{
        iso_week: '2026-W48', engaged_users: 12, new_users: 3, retained: 7, resurrected: 2, paired: 5, solo: 7,
    }]));
});

test('revenue reads both purchase tables through the cohort', () => {
    const section = SECTIONS.find((s) => s.key === 'revenue');
    assert.ok(section, 'revenue section is missing');
    assert.match(section.sql, /habits\.lifetime_purchases/);
    assert.match(section.sql, /habits\.subscription_purchases/);
    assert.match(section.sql, /JOIN cohort ON cohort\.id = l\."userId"/);
    assert.match(section.sql, /JOIN cohort ON cohort\.id = s\."userId"/);
});

test('streak survival: daily-habit runs, split at a reset a repair did not undo, solo vs pact (#3492)', () => {
    const section = SECTIONS.find((s) => s.key === 'streakSurvival');
    assert.ok(section, 'streakSurvival section is missing');
    assert.match(section.sql, /generate_series\(1, 60\)/);
    assert.match(section.sql, /g\."frequencyType" = 'daily'/);
    // A run ends at the reset's `missed` row, unless a repair restored it.
    assert.match(section.sql, /e\."eventType" = 'missed' AND NOT EXISTS/);
    assert.match(section.sql, /r\."eventType" = 'repaired'/);
    // The missed row sorts before the completed row of the same check-in, even on a tied timestamp.
    assert.match(section.sql, /ORDER BY "createdAt", type_rank, id/);
    // A pact streak is one in a pact that is not solo.
    assert.match(section.sql, /NOT COALESCE\(p\."isSolo", false\)/);
    ['day', 'eligible', 'reached', 'reached_pct', 'solo_pct', 'pact_pct', 'ended_after', 'drop_pct'].forEach((column) => {
        assert.match(section.sql, new RegExp(`AS ${column}\\b`), column);
    });
    assert.doesNotThrow(() => assertNoPii('streakSurvival', [{
        day: 3, eligible: 40, reached: 31, reached_pct: '77.5', solo_pct: '70.0', pact_pct: '85.0', ended_after: 6, drop_pct: '19.4',
    }]));
});

// --- monetization gates (IAP-03, #3493) ------------------------------------

test('gate inputs: breaks not undone by a repair, league sizes from the brand\'s closes (#3493)', () => {
    const section = SECTIONS.find((s) => s.key === 'gateInputs');
    assert.ok(section, 'gateInputs section is missing');
    // Same 12 weeks as section 7, so the evaluator can join them on iso_week.
    assert.match(section.sql, /date_trunc\('week', CURRENT_DATE\)::date - 77/);
    assert.match(section.sql, /IYYY-"W"IW/);
    assert.match(section.sql, /h\."eventType" = 'missed'/);
    assert.match(section.sql, /r\."eventType" = 'repaired'/);
    // Brand-scoped table: always read with its brand predicate, and quoted (camelCase in raw SQL).
    assert.match(section.sql, /main\."leaderboardPeriodResults"/);
    assert.match(section.sql, /r\."brandVariation" = \$1/);
    assert.match(section.sql, /l\.members >= 5\b/);
    assert.strictEqual(GATE_CONFIG.leagueMinMembers, 5, 'section 10 counts leagues_5plus at this size');
    ['breaks', 'breaks_7plus', 'repairs', 'leagues_closed', 'leagues_5plus', 'smallest_league'].forEach((column) => {
        assert.match(section.sql, new RegExp(`AS ${column}\\b`), column);
    });
});

const engagedRow = (isoWeek, engaged, paired) => ({ iso_week: isoWeek, engaged_users: engaged, paired });
const inputRow = (isoWeek, breaks7Plus, leagues5Plus, leaguesClosed = 6) => ({
    iso_week: isoWeek, breaks_7plus: breaks7Plus, leagues_5plus: leagues5Plus, leagues_closed: leaguesClosed,
});
const fourWeeks = ['2027-W10', '2027-W11', '2027-W12', '2027-W13'];
// Every gate's measurable criteria met, and every feature live long enough.
const strongWeeks = fourWeeks.map((week) => ({
    isoWeek: week, engaged: 2500, paired: 1000, breaks7Plus: 40, leaguesClosed: 6, leagues5Plus: 6,
}));
const allLive = {
    ...GATE_CONFIG,
    liveSince: {
        survivalReport: '2026-12-16', checkpointRewards: '2027-01-04', earnBack: '2027-02-01', oneOffPurchases: '2027-03-01',
    },
};
const statusOf = (rows, gate) => rows.find((row) => row.gate === gate).status;

test('buildGateWeeks joins sections 7 and 10 by week and drops the current partial week', () => {
    const weeks = buildGateWeeks(
        [engagedRow('2027-W12', '150', '60'), engagedRow('2027-W13', 160, 70), engagedRow('2027-W14', 20, 5)],
        [inputRow('2027-W13', 12, 6), inputRow('2027-W12', 9, 5)],
    );
    assert.deepStrictEqual(weeks.map((w) => w.isoWeek), ['2027-W12', '2027-W13']);
    assert.deepStrictEqual(weeks[0], {
        isoWeek: '2027-W12', engaged: 150, paired: 60, breaks7Plus: 9, leaguesClosed: 6, leagues5Plus: 5,
    });
});

test('completeWeeksSince counts only whole ISO weeks after the start week', () => {
    assert.strictEqual(completeWeeksSince(null, '2027-01-01'), null);
    assert.strictEqual(completeWeeksSince('2026-12-16', '2026-12-20'), 0); // same week
    assert.strictEqual(completeWeeksSince('2026-12-16', '2026-12-27'), 0); // next week, not yet over
    assert.strictEqual(completeWeeksSince('2026-12-16', '2026-12-28'), 1);
    assert.strictEqual(completeWeeksSince('2026-12-16', '2027-01-04'), 2);
});

test('G0 always passes; G1 passes after two complete weeks of the survival read', () => {
    assert.strictEqual(statusOf(evaluateGates([], { today: '2026-12-16' }), 'G0'), 'PASS');
    assert.strictEqual(statusOf(evaluateGates([], { today: '2026-12-28' }), 'G1'), 'not yet');
    assert.strictEqual(statusOf(evaluateGates([], { today: '2027-01-04' }), 'G1'), 'PASS');
});

const criterion = (rows, gate, text) => {
    const part = rows.find((row) => row.gate === gate).detail.split('; ').find((c) => c.includes(text));
    assert.ok(part, `${gate} has no criterion mentioning "${text}"`);
    return part[0]; // ✓ or ✗
};

test('with strong numbers, G0-G2 pass; G3-G5 wait on criteria this report cannot measure yet', () => {
    const rows = evaluateGates(strongWeeks, { config: allLive, today: '2027-04-05' });
    assert.deepStrictEqual(rows.map((r) => r.status), ['PASS', 'PASS', 'PASS', 'not yet', 'not yet', 'not yet']);
    assert.strictEqual(criterion(rows, 'G3', 'WEU >= 150'), '✓');
    assert.strictEqual(criterion(rows, 'G3', 'leagues'), '✓');
    assert.strictEqual(criterion(rows, 'G3', 'Earn Back'), '✗');
    assert.match(rows.find((r) => r.gate === 'G3').detail, /not measured by this report yet/);
    assert.strictEqual(criterion(rows, 'G4', 'in a pact'), '✓');
    assert.strictEqual(criterion(rows, 'G5', 'WEU >= 2000'), '✓');
    rows.forEach((row) => assert.doesNotThrow(() => assertNoPii('gates', [row])));
});

test('a feature that is not live keeps its gate at not yet, and says why (today\'s state)', () => {
    const rows = evaluateGates(strongWeeks, { today: '2027-04-05' });
    ['G2', 'G3', 'G4', 'G5'].forEach((gate) => assert.strictEqual(statusOf(rows, gate), 'not yet', gate));
    assert.match(rows.find((r) => r.gate === 'G2').detail, /checkpointRewards not live/);
    assert.match(rows.find((r) => r.gate === 'G3').detail, /earnBack not live/);
});

test('each measurable criterion fails when one week of its window misses it', () => {
    const today = '2027-04-05';
    const dip = (field, value) => evaluateGates(
        strongWeeks.map((w, i) => (i === 2 ? { ...w, [field]: value } : w)),
        { config: allLive, today },
    );

    assert.strictEqual(statusOf(dip('breaks7Plus', 9), 'G2'), 'not yet');
    assert.strictEqual(criterion(dip('engaged', 149), 'G3', 'WEU >= 150'), '✗');
    assert.strictEqual(criterion(dip('leagues5Plus', 5), 'G3', 'leagues'), '✗');
    assert.strictEqual(criterion(dip('engaged', 499), 'G4', 'WEU >= 500'), '✗');
    // 749 of 2500 is 29.96%: under the 30% line even though it prints as 30%.
    assert.strictEqual(criterion(dip('paired', 749), 'G4', 'in a pact'), '✗');
    assert.strictEqual(criterion(dip('engaged', 1999), 'G5', 'WEU >= 2000'), '✗');
    // The league rule looks at the last 3 closes only: a dip in the oldest week does not count.
    const oldDip = evaluateGates(
        strongWeeks.map((w, i) => (i === 0 ? { ...w, leagues5Plus: 2 } : w)),
        { config: allLive, today },
    );
    assert.strictEqual(criterion(oldDip, 'G3', 'leagues'), '✓');
});

test('fewer complete weeks than the window never holds a 4-week criterion', () => {
    const rows = evaluateGates(strongWeeks.slice(1), { config: allLive, today: '2027-04-05' });
    assert.strictEqual(statusOf(rows, 'G2'), 'not yet');
    assert.strictEqual(criterion(rows, 'G3', 'WEU >= 150'), '✗');
    assert.strictEqual(criterion(rows, 'G3', 'leagues'), '✓'); // 3 closes are enough for this one
});

test('appendGateSection derives section 11 from sections 7 and 10, and skips when either is missing', () => {
    const sections = [
        { key: 'weeklyEngaged', rows: [engagedRow('2027-W13', 3, 1), engagedRow('2027-W14', 1, 0)] },
        { key: 'gateInputs', rows: [inputRow('2027-W13', 0, 0, 0)] },
    ];
    const withGates = appendGateSection(sections, { today: '2027-04-05' });
    assert.strictEqual(withGates.length, 3);
    assert.strictEqual(withGates[2].key, 'gates');
    assert.deepStrictEqual(withGates[2].rows.map((r) => r.gate), ['G0', 'G1', 'G2', 'G3', 'G4', 'G5']);
    assert.strictEqual(appendGateSection(sections.slice(0, 1)).length, 1);
});

test('the gate section keeps its place when later sections follow', () => {
    const sections = [
        { key: 'weeklyEngaged', rows: [] }, { key: 'gateInputs', rows: [] }, { key: 'pledges', rows: [] },
    ];
    assert.deepStrictEqual(
        appendGateSection(sections, { today: '2027-04-05' }).map((s) => s.key),
        ['weeklyEngaged', 'gateInputs', 'gates', 'pledges'],
    );
});

// --- charity pledges (#2990) -----------------------------------------------

test('pledges: both groups judged by one week rule, non-solo pacts only, from the day pledges shipped', () => {
    const { sql } = SECTIONS.find((s) => s.key === 'pledges');
    assert.match(sql, /date '2026-09-29'/);
    assert.match(sql, /NOT COALESCE\(p\."isSolo", false\)/);
    // A week is pledged only when the pledge was in force on its Monday, as in judgePledgeWeek.
    assert.match(sql, /r\.pledged_on <= w\.wk/);
    // Paused weeks and mid-week cadence changes are nobody's miss.
    assert.match(sql, /habits\.habit_pauses/);
    assert.match(sql, /g\."cadenceEffectiveFrom" <= mw\.wk/);
    // Freezes are only weighed for pledged members, so they must stay out of the comparison.
    assert.doesNotMatch(sql, /grace_used|streak_history/);
    ['habits', 'share_pct', 'd30_eligible', 'd30_retained', 'd30_pct', 'weeks', 'weeks_hit', 'hit_pct'].forEach((column) => {
        assert.match(sql, new RegExp(`AS ${column}\\b`), column);
    });
});

/** Answers the to_regclass probe with `found`, every other statement with no rows, and logs the SQL. */
const fakeClient = (found) => {
    const statements = [];
    return {
        statements,
        query: async (sql) => {
            statements.push(sql);
            return { rows: /to_regclass/.test(sql) ? [{ found }] : [] };
        },
    };
};

test('a section whose table does not exist yet is skipped, and the rest of the report still runs', async () => {
    const without = fakeClient(false);
    const results = await runSections(without, { days: 30 });
    assert.deepStrictEqual(results.map((s) => s.key), SECTIONS.map((s) => s.key));
    assert.match(results.find((s) => s.key === 'pledgeHonour').note, /^Skipped: habits\.pledge_misses/);
    assert.ok(!without.statements.some((sql) => /FROM habits\.pledge_misses/.test(sql)), 'queried a missing table');

    const withTable = fakeClient(true);
    await runSections(withTable, { days: 30 });
    assert.ok(withTable.statements.some((sql) => /FROM habits\.pledge_misses/.test(sql)));
    assert.strictEqual(withTable.statements.pop(), 'ROLLBACK');
});

// --- no PII ----------------------------------------------------------------

test('refuses identity-looking columns', () => {
    ['email', 'userName', 'phoneNumber', 'firstName', 'id', 'userId', 'claimToken'].forEach((column) => {
        assert.throws(() => assertNoPii('t', [{ [column]: 'x' }]), /identity field/, column);
    });
});

test('refuses values that look like an email address', () => {
    assert.throws(() => assertNoPii('t', [{ state: 'someone@example.com' }]), /email address/);
});

test('lets aggregates through', () => {
    const rows = [{ bucket: 'day 0', users_checking_in: 35, sent_per_user: 11.4 }];
    assert.strictEqual(assertNoPii('t', rows), rows);
});

// --- formatting and args ---------------------------------------------------

test('turns pg numeric strings back into numbers and leaves labels alone', () => {
    assert.deepStrictEqual(
        normalizeRow({
            users: '35', rate: '0.063', bucket: 'day 1-2', median: null,
        }),
        {
            users: 35, rate: 0.063, bucket: 'day 1-2', median: null,
        },
    );
});

test('renders a fixed-width table with a dash for nulls', () => {
    const text = renderTable([{ state: 'never', users: 12 }, { state: 'checked in <7d', users: null }]);
    const lines = text.split('\n');
    assert.strictEqual(lines.length, 4);
    assert.match(lines[0], /^state\s+users$/);
    assert.match(lines[3], /-$/);
    assert.strictEqual(renderTable([]), '(no rows)');
});

test('the report header says whether internal accounts were excluded', () => {
    const sections = [{ title: 'x', rows: [] }];
    assert.match(renderReport({ generatedAt: 'd', days: 30, sections }), /Excludes superusers/);
    assert.match(renderReport({
        generatedAt: 'd', days: 30, includeInternal: true, sections,
    }), /INCLUDES superusers/);
});

test('parses flags and rejects nonsense', () => {
    assert.deepStrictEqual(parseArgs([]), {
        days: 30, json: false, envFile: '', allowWriteCredentials: false, includeInternal: false,
    });
    const args = parseArgs(['--days', '14', '--json', '--env-file', 'x.env', '--allow-write-credentials', '--include-internal']);
    assert.strictEqual(args.days, 14);
    assert.strictEqual(args.json, true);
    assert.strictEqual(args.envFile, 'x.env');
    assert.strictEqual(args.allowWriteCredentials, true);
    assert.strictEqual(args.includeInternal, true);
    assert.throws(() => parseArgs(['--days', '0']), /--days/);
    assert.throws(() => parseArgs(['--days', 'abc']), /--days/);
    assert.throws(() => parseArgs(['--write']), /Unknown argument/);
});

test('reads KEY=value env files and strips quotes', () => {
    assert.deepStrictEqual(
        parseEnvFile('A=1\nB="two"\n# comment\nC=\'three\'\nnot a line'),
        { A: '1', B: 'two', C: 'three' },
    );
});

// ---------------------------------------------------------------------------

const run = async () => {
    let failed = 0;
    for (const { name, fn } of tests) {
        try {
            await fn(); // eslint-disable-line no-await-in-loop
            process.stdout.write(`ok - ${name}\n`);
        } catch (error) {
            failed += 1;
            process.stdout.write(`not ok - ${name}\n  ${error.message}\n`);
        }
    }
    process.stdout.write(`\n${tests.length - failed}/${tests.length} passed\n`);
    process.exit(failed ? 1 : 0);
};

run();
