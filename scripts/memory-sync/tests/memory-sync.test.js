// Tests for memory-sync, against real throwaway repos (a bare origin and a clone).
//
// What has to hold: it commits memory files and nothing else, it never publishes a commit that
// is not memory, it never pushes to a release branch, and it holds back anything that looks
// like a credential or a person's contact details, because the repo is public.

const assert = require('assert');
const { execFileSync, spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { run, describe, findSensitive } = require('../index');

Object.assign(process.env, {
    GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.com',
    GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: os.devNull,
});

const tests = [];
const test = (name, fn) => tests.push({ name, fn });
const LOG = 'context/memory/2026-12-23.md';

const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

// origin with <branch>, tracked by a clone at <dir>/repo and by a second one at <dir>/other.
const setup = (branch = 'general') => {
    const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'memory-sync-')));
    const origin = path.join(dir, 'origin.git');
    const repo = path.join(dir, 'repo');
    const write = (file, body, root = repo) => {
        fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
        fs.writeFileSync(path.join(root, file), body);
    };
    const commit = (file, body, root = repo) => {
        write(file, body, root);
        sh(root, 'add', file);
        sh(root, 'commit', '-q', '-m', file);
    };
    sh(dir, 'init', '-q', '--bare', '-b', branch, origin);
    sh(dir, 'clone', '-q', origin, repo);
    sh(repo, 'checkout', '-q', '-B', branch);
    write('.gitattributes', 'context/memory/*.md merge=union\n');
    sh(repo, 'add', '.');
    commit('app.js', 'one\n');
    commit(LOG, 'first\n');
    sh(repo, 'push', '-q', '-u', 'origin', branch);
    const other = path.join(dir, 'other');
    sh(dir, 'clone', '-q', origin, other);
    return {
        dir, origin, repo, other, write, commit, onOrigin: () => sh(origin, 'rev-parse', branch), head: () => sh(repo, 'rev-parse', 'HEAD'),
    };
};

test('a changed log and a new one are committed and pushed', () => {
    const r = setup();
    r.write(LOG, 'first\nsecond\n');
    r.write('context/memory/2026-12-24.md', 'new day\n');
    const result = run(r.repo);
    assert.strictEqual(result.status, 'pushed', describe(result));
    assert.strictEqual(r.onOrigin(), r.head());
    assert.strictEqual(sh(r.repo, 'log', '-1', '--format=%s'), 'chore: memory');
    assert.strictEqual(sh(r.repo, 'status', '--porcelain'), '');
});

test('other work, staged and unstaged, is left exactly as it was', () => {
    const r = setup();
    r.write('app.js', 'edited\n');
    r.write('staged.js', 'x\n');
    sh(r.repo, 'add', 'staged.js');
    r.write('context/external/doc.md', 'not memory\n');
    r.write(LOG, 'first\nsecond\n');
    assert.strictEqual(run(r.repo).status, 'pushed');
    assert.strictEqual(sh(r.repo, 'show', '--name-only', '--format=', 'HEAD'), LOG);
    assert.deepStrictEqual(sh(r.repo, 'status', '--porcelain', '-uall').split('\n').map((l) => l.trim()).sort(), [
        '?? context/external/doc.md', 'A  staged.js', 'M app.js',
    ]);
});

test('unpushed code is never published: the memory is committed and stays local', () => {
    const r = setup();
    const before = r.onOrigin();
    r.commit('app.js', 'unpushed\n');
    r.write(LOG, 'first\nsecond\n');
    const result = run(r.repo);
    assert.strictEqual(result.status, 'local', describe(result));
    assert.deepStrictEqual(result.committed, [LOG]);
    assert.strictEqual(r.onOrigin(), before);
});

test('unpushed code that a later commit reverts still counts as code', () => {
    const r = setup();
    const before = r.onOrigin();
    r.commit('app.js', 'oops\n');
    r.commit('app.js', 'one\n');
    r.write(LOG, 'first\nsecond\n');
    assert.strictEqual(run(r.repo).status, 'local');
    assert.strictEqual(r.onOrigin(), before);
});

test('behind origin: commits, does not push, and the run after a pull pushes', () => {
    const r = setup();
    r.commit('app.js', 'from a teammate\n', r.other);
    r.commit(LOG, 'first\ntheirs\n', r.other);
    sh(r.other, 'push', '-q');
    const before = r.onOrigin();
    r.write(LOG, 'first\nours\n');
    const result = run(r.repo);
    assert.strictEqual(result.status, 'behind', describe(result));
    assert.strictEqual(r.onOrigin(), before);
    assert.strictEqual(fs.readFileSync(path.join(r.repo, 'app.js'), 'utf8'), 'one\n', 'nothing is pulled in');
    // Both sides appended to the same log; the union merge driver keeps both without a conflict.
    sh(r.repo, 'pull', '-q', '--no-rebase', '--no-edit');
    const log = fs.readFileSync(path.join(r.repo, LOG), 'utf8');
    assert.ok(log.includes('ours') && log.includes('theirs') && !log.includes('<<<<'), log);
    assert.strictEqual(run(r.repo).status, 'pushed');
    assert.strictEqual(r.onOrigin(), r.head());
});

test('a merge commit that carries its own code edit is not pushed', () => {
    const r = setup();
    r.commit(LOG, 'first\ntheirs\n', r.other);
    sh(r.other, 'push', '-q');
    r.commit(LOG, 'first\nours\n');
    sh(r.repo, 'fetch', '-q');
    sh(r.repo, 'merge', '-q', '--no-commit', 'origin/general');
    r.write('app.js', 'slipped into the merge\n');
    sh(r.repo, 'commit', '-q', '-a', '-m', 'merge');
    const before = r.onOrigin();
    assert.strictEqual(run(r.repo).status, 'local');
    assert.strictEqual(r.onOrigin(), before);
});

test('release branches, a detached HEAD and a merge in progress are left alone', () => {
    ['main', 'stage', 'niche/HABITS-main'].forEach((branch) => {
        const r = setup(branch);
        r.write(LOG, 'first\nsecond\n');
        const before = r.head();
        assert.strictEqual(run(r.repo).status, 'skipped', branch);
        assert.strictEqual(r.head(), before);
    });
    const d = setup();
    sh(d.repo, 'checkout', '-q', '--detach');
    d.write(LOG, 'first\nsecond\n');
    assert.strictEqual(run(d.repo).status, 'skipped');
    const m = setup();
    fs.writeFileSync(path.join(m.repo, '.git', 'MERGE_HEAD'), `${m.head()}\n`);
    m.write(LOG, 'first\nsecond\n');
    assert.strictEqual(run(m.repo).status, 'skipped');
});

test('a branch that tracks a different branch, or none, is committed but not pushed', () => {
    const r = setup();
    const before = r.onOrigin();
    sh(r.repo, 'checkout', '-q', '-b', 'claude/topic', '--track', 'origin/general');
    r.write(LOG, 'first\nsecond\n');
    assert.strictEqual(run(r.repo).status, 'local');
    assert.strictEqual(r.onOrigin(), before);
    sh(r.repo, 'branch', '--unset-upstream');
    r.write(LOG, 'first\nsecond\nthird\n');
    assert.strictEqual(run(r.repo).status, 'local');
    assert.strictEqual(sh(r.origin, 'branch', '--list', 'claude/topic'), '');
});

test('a branch deleted on origin after its PR merged is not pushed back', () => {
    const r = setup();
    sh(r.repo, 'checkout', '-q', '-b', 'claude/merged');
    r.commit('feature.js', 'x\n');
    sh(r.repo, 'push', '-q', '-u', 'origin', 'claude/merged');
    sh(r.origin, 'branch', '-D', 'claude/merged');
    r.write(LOG, 'first\nsecond\n');
    assert.strictEqual(run(r.repo).status, 'local');
    assert.strictEqual(sh(r.origin, 'branch', '--list', 'claude/merged'), '');
});

test('a sensitive line holds everything back, in a changed file, a new file or an unpushed commit', () => {
    const key = `AKIA${'A1B2C3D4E5F6G7H8'}`;
    const changed = setup();
    const before = changed.head();
    changed.write(LOG, `first\nkey ${key}\n`);
    const result = run(changed.repo);
    assert.strictEqual(result.status, 'held');
    assert.ok(result.reason.includes(LOG) && !result.reason.includes(key), 'names the file, never repeats the value');
    assert.strictEqual(changed.head(), before);

    const fresh = setup();
    fresh.write('context/memory/2026-12-24.md', 'ask jane.doe@gmail.com\n');
    assert.strictEqual(run(fresh.repo).status, 'held');

    const committed = setup();
    const origin = committed.onOrigin();
    committed.commit(LOG, `first\nkey ${key}\n`);
    committed.commit(LOG, 'first\n');
    assert.strictEqual(run(committed.repo).status, 'held', 'removed later, but still in the history a push publishes');
    assert.strictEqual(committed.onOrigin(), origin);
});

test('conflict markers hold it back, and a deleted log is not committed', () => {
    const c = setup();
    c.write(LOG, 'first\n<<<<<<< HEAD\na\n=======\nb\n>>>>>>> x\n');
    assert.strictEqual(run(c.repo).status, 'held');
    const d = setup();
    fs.unlinkSync(path.join(d.repo, LOG));
    assert.strictEqual(run(d.repo).status, 'nothing');
    assert.strictEqual(sh(d.repo, 'status', '--porcelain'), `D ${LOG}`);
});

test('the last result is recorded per checkout, for the session briefing', () => {
    const r = setup();
    r.write(LOG, 'first\n+1 555 010 9999\n');
    run(r.repo);
    const state = JSON.parse(fs.readFileSync(path.join(r.repo, '.git', 'therr-memory-sync.json'), 'utf8'));
    assert.strictEqual(state[r.repo].status, 'held');
    assert.ok(!fs.existsSync(path.join(r.repo, '.git', 'therr-memory-sync.lock')));
});

test('--hook returns at once and syncs in the background, except in cloud sessions or when turned off', () => {
    const script = path.resolve(__dirname, '..', 'index.js');
    const env = { ...process.env };
    delete env.CLAUDE_CODE_REMOTE;
    delete env.THERR_MEMORY_SYNC;
    const hook = (r, extra) => {
        r.write(LOG, 'first\nsecond\n');
        const res = spawnSync(process.execPath, [script, '--hook'], { env: { ...env, CLAUDE_PROJECT_DIR: r.repo, ...extra }, encoding: 'utf8' });
        assert.strictEqual(res.status, 0);
        assert.strictEqual(res.stdout + res.stderr, '');
    };
    const waitFor = (cond, ms) => {
        const end = Date.now() + ms;
        while (!cond() && Date.now() < end) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
        return cond();
    };
    const recorded = (r) => () => fs.existsSync(path.join(r.repo, '.git', 'therr-memory-sync.json'));
    const on = setup();
    hook(on, {});
    assert.ok(waitFor(recorded(on), 15000), 'the detached run finished');
    assert.strictEqual(on.onOrigin(), on.head());
    assert.strictEqual(sh(on.repo, 'status', '--porcelain'), '');
    const cloud = setup();
    const off = setup();
    hook(cloud, { CLAUDE_CODE_REMOTE: 'true' });
    hook(off, { THERR_MEMORY_SYNC: '0' });
    assert.ok(!waitFor(() => recorded(cloud)() || recorded(off)(), 1500));
});

test('findSensitive catches secrets and contact details, not the way logs are written', () => {
    [
        'password: hunter2hunter2x', 'DB_PASSWORD=abc123def456ghi', 'postgres://therr:pw@10.0.0.1/db', '-----BEGIN RSA PRIVATE KEY-----',
        `Authorization: Bearer ${'a1'.repeat(15)}`, 'jane@some-company.co.uk', '+14155550123',
    ].forEach((l) => assert.ok(findSensitive([l]), l));
    [
        'ran by the `oldPassword && password === repeatPassword` guard', 'mailto support@habits.therr.com', 'see 0156aecf3 and f21778108',
        'token: rotated', '`accessToken: string | undefined`', 'reactions-serviceHandlersIntegrationWithLongName.test.ts',
    ].forEach((l) => assert.strictEqual(findSensitive([l]), null, l));
});

let failed = 0;
for (const { name, fn } of tests) {
    try {
        fn();
        console.log(`  ✓ ${name}`);
    } catch (e) {
        failed += 1;
        console.log(`  ✗ ${name}\n    ${e.message}`);
    }
}
console.log(`memory-sync: ${tests.length - failed}/${tests.length} passed`);
process.exit(failed ? 1 : 0);
