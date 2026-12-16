// Tests for git-tidy, against real throwaway repos (a bare origin and a clone).
//
// What has to hold: nothing whose work is not on origin is ever removed, the integration
// branches are never touched, and the two kinds of finished branch that
// `git branch --merged general` misses (merged into a niche branch, squash-merged with a
// gone upstream) are found.

const assert = require('assert');
const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const {
    plan, apply, format, parseWorktrees, isProtected, makeGit, staleWorktrees,
} = require('../index');

Object.assign(process.env, {
    GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.com',
    GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: os.devNull,
});

const tests = [];
const test = (name, fn) => tests.push({ name, fn });
const LATER = new Date(Date.now() + 3 * 86400000); // everything counts as idle

const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

// origin with general and niche/HABITS-general; clone at <dir>/repo on general.
const setup = () => {
    const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'git-tidy-')));
    const origin = path.join(dir, 'origin.git');
    const repo = path.join(dir, 'repo');
    sh(dir, 'init', '-q', '--bare', '-b', 'general', origin);
    sh(dir, 'clone', '-q', origin, repo);
    const commit = (name) => {
        fs.writeFileSync(path.join(repo, name), `${name}\n`);
        sh(repo, 'add', name);
        sh(repo, 'commit', '-q', '-m', name);
    };
    sh(repo, 'checkout', '-q', '-b', 'general');
    commit('base');
    sh(repo, 'push', '-q', '-u', 'origin', 'general');
    sh(repo, 'checkout', '-q', '-b', 'niche/HABITS-general');
    commit('brand');
    sh(repo, 'push', '-q', '-u', 'origin', 'niche/HABITS-general');
    sh(repo, 'checkout', '-q', 'general');
    return {
        dir, repo, commit, git: makeGit(repo),
    };
};

const byName = (list, key, value) => list.find((x) => x[key] === value);

test('a branch merged into origin/general is deleted; the integration branches are not', () => {
    const r = setup();
    sh(r.repo, 'checkout', '-q', '-b', 'claude/done');
    r.commit('done');
    sh(r.repo, 'checkout', '-q', 'general');
    sh(r.repo, 'merge', '-q', '--ff-only', 'claude/done');
    sh(r.repo, 'push', '-q', 'origin', 'general');
    const p = plan({ root: r.repo, git: r.git, now: LATER });
    assert.strictEqual(byName(p.branches, 'branch', 'claude/done').action, 'delete');
    assert.ok(!byName(p.branches, 'branch', 'general'), 'the current/integration branch is never listed');
    assert.ok(!byName(p.branches, 'branch', 'niche/HABITS-general'));
    apply(p, r.git);
    assert.ok(!sh(r.repo, 'branch', '--list', 'claude/done'));
    assert.ok(sh(r.repo, 'branch', '--list', 'niche/HABITS-general'));
});

test('a branch merged only into a niche branch counts as finished', () => {
    const r = setup();
    sh(r.repo, 'checkout', '-q', '-b', 'feat/habits-thing', 'niche/HABITS-general');
    r.commit('thing');
    sh(r.repo, 'checkout', '-q', 'niche/HABITS-general');
    sh(r.repo, 'merge', '-q', '--ff-only', 'feat/habits-thing');
    sh(r.repo, 'push', '-q', 'origin', 'niche/HABITS-general');
    sh(r.repo, 'checkout', '-q', 'general');
    const b = byName(plan({ root: r.repo, git: r.git, now: LATER }).branches, 'branch', 'feat/habits-thing');
    assert.strictEqual(b.action, 'delete');
    assert.match(b.reason, /origin\/niche\/HABITS-general/);
});

test('work that is not on origin stays: unmerged, and merged only into a local general', () => {
    const r = setup();
    sh(r.repo, 'checkout', '-q', '-b', 'feat/open');
    r.commit('open');
    sh(r.repo, 'checkout', '-q', 'general');
    sh(r.repo, 'checkout', '-q', '-b', 'feat/local-merge');
    r.commit('local');
    sh(r.repo, 'checkout', '-q', 'general');
    sh(r.repo, 'merge', '-q', '--ff-only', 'feat/local-merge'); // not pushed
    const p = plan({ root: r.repo, git: r.git, now: LATER });
    assert.strictEqual(byName(p.branches, 'branch', 'feat/open').action, 'keep');
    assert.strictEqual(byName(p.branches, 'branch', 'feat/local-merge').action, 'keep');
});

test('a squash-merged branch with a gone upstream is deleted; a gone but unmerged one stays', () => {
    const r = setup();
    for (const name of ['feat/squashed', 'feat/abandoned']) {
        sh(r.repo, 'checkout', '-q', '-b', name, 'general');
        r.commit(`${name.split('/')[1]}-1`);
        r.commit(`${name.split('/')[1]}-2`);
        sh(r.repo, 'push', '-q', '-u', 'origin', name);
    }
    sh(r.repo, 'checkout', '-q', 'general');
    sh(r.repo, 'merge', '-q', '--squash', 'feat/squashed');
    sh(r.repo, 'commit', '-q', '-m', 'squash');
    sh(r.repo, 'push', '-q', 'origin', 'general', ':feat/squashed', ':feat/abandoned');
    sh(r.repo, 'fetch', '-q', '--prune');
    const p = plan({ root: r.repo, git: r.git, now: LATER });
    const squashed = byName(p.branches, 'branch', 'feat/squashed');
    assert.strictEqual(squashed.action, 'delete');
    assert.match(squashed.reason, /squash-merged/);
    assert.strictEqual(byName(p.branches, 'branch', 'feat/abandoned').action, 'keep');
});

test('a branch updated in the last idle window stays, even with nothing to lose', () => {
    const r = setup();
    sh(r.repo, 'branch', 'feat/just-made');
    assert.strictEqual(byName(plan({ root: r.repo, git: r.git }).branches, 'branch', 'feat/just-made').action, 'keep');
    assert.strictEqual(byName(plan({ root: r.repo, git: r.git, now: LATER }).branches, 'branch', 'feat/just-made').action, 'delete');
});

test('a clean, merged, idle worktree is removed along with its branch', () => {
    const r = setup();
    const wt = path.join(r.dir, 'wt-done');
    sh(r.repo, 'worktree', 'add', '-q', '-b', 'claude/wt-done', wt, 'general');
    fs.writeFileSync(path.join(wt, 'x'), 'x\n');
    sh(wt, 'add', 'x');
    sh(wt, 'commit', '-q', '-m', 'x');
    sh(r.repo, 'merge', '-q', '--ff-only', 'claude/wt-done');
    sh(r.repo, 'push', '-q', 'origin', 'general');
    const p = plan({ root: r.repo, git: r.git, now: LATER });
    assert.strictEqual(byName(p.worktrees, 'path', wt).action, 'remove');
    assert.strictEqual(byName(p.branches, 'branch', 'claude/wt-done').action, 'delete', 'freed by the worktree going');
    const done = apply(p, r.git);
    assert.deepStrictEqual(done.worktrees, [wt]);
    assert.ok(done.branches.includes('claude/wt-done'), 'the freed branch goes in the same run');
    assert.ok(!fs.existsSync(wt));
});

test('a worktree with untracked files, or an unmerged branch, stays', () => {
    const r = setup();
    const dirty = path.join(r.dir, 'wt-dirty');
    const open = path.join(r.dir, 'wt-open');
    sh(r.repo, 'worktree', 'add', '-q', '-b', 'claude/dirty', dirty, 'general');
    fs.writeFileSync(path.join(dirty, 'new-file'), 'work\n');
    sh(r.repo, 'worktree', 'add', '-q', '-b', 'claude/open', open, 'general');
    fs.writeFileSync(path.join(open, 'y'), 'y\n');
    sh(open, 'add', 'y');
    sh(open, 'commit', '-q', '-m', 'y');
    const p = plan({ root: r.repo, git: r.git, now: new Date(Date.now() + 10 * 86400000) });
    assert.match(byName(p.worktrees, 'path', dirty).reason, /uncommitted/);
    assert.match(byName(p.worktrees, 'path', open).reason, /not merged/);
    assert.strictEqual(staleWorktrees(p).length, 2, 'both are surfaced for a person to decide');
    apply(p, r.git);
    assert.ok(fs.existsSync(dirty) && fs.existsSync(open));
});

// A merged, idle worktree in a repo whose .gitignore covers the given patterns.
const setupIgnored = () => {
    const r = setup();
    fs.writeFileSync(path.join(r.repo, '.gitignore'), '.env\nnode_modules\nbuild/\n*google-services.json\nprivate/\n');
    sh(r.repo, 'add', '.gitignore');
    sh(r.repo, 'commit', '-q', '-m', 'ignore');
    sh(r.repo, 'push', '-q', 'origin', 'general');
    const wt = path.join(r.dir, 'wt-ignored');
    sh(r.repo, 'worktree', 'add', '-q', '-b', 'claude/ignored', wt, 'general');
    const write = (base, rel, content) => {
        fs.mkdirSync(path.dirname(path.join(base, rel)), { recursive: true });
        fs.writeFileSync(path.join(base, rel), content);
    };
    return {
        ...r, wt, write, planned: () => byName(plan({ root: r.repo, git: r.git, now: LATER }).worktrees, 'path', wt),
    };
};

// Regression: `git status` does not list gitignored files and `git worktree remove` deletes them
// without --force, so a merged worktree took the only copy of its .env with it.
test('a worktree holding the only copy of a gitignored file stays, and so does the file', () => {
    const r = setupIgnored();
    r.write(r.repo, '.env', 'KEY=main\n');
    r.write(r.wt, '.env', 'KEY=edited-here\n');
    r.write(r.wt, 'private/deep/key.pem', 'pem\n');
    const p = plan({ root: r.repo, git: r.git, now: new Date(Date.now() + 10 * 86400000) });
    const w = byName(p.worktrees, 'path', r.wt);
    assert.strictEqual(w.action, 'keep');
    assert.match(w.reason, /gitignored files that exist only here/);
    assert.ok(w.reason.includes('.env') && w.reason.includes('private/deep/key.pem'), w.reason);
    assert.strictEqual(staleWorktrees(p).length, 1, 'surfaced for a person to decide');
    apply(p, r.git);
    assert.strictEqual(fs.readFileSync(path.join(r.wt, '.env'), 'utf8'), 'KEY=edited-here\n');
    assert.ok(sh(r.repo, 'branch', '--list', 'claude/ignored'), 'its branch stays with it');
});

test('copies of the main worktree\'s files, build output and symlinks do not hold a worktree back', () => {
    const r = setupIgnored();
    r.write(r.repo, '.env', 'KEY=main\n');
    r.write(r.wt, '.env', 'KEY=main\n');
    // Same content at another path: switch-brand.sh copies a brand's config into the app.
    r.write(r.repo, 'firebase/habits/google-services.json', '{"habits":1}');
    r.write(r.repo, 'app/google-services.json', '{"therr":1}');
    r.write(r.wt, 'app/google-services.json', '{"habits":1}');
    r.write(r.wt, 'build/out.js', 'built here\n');
    fs.mkdirSync(path.join(r.repo, 'node_modules'));
    fs.symlinkSync(path.join(r.repo, 'node_modules'), path.join(r.wt, 'node_modules'));
    assert.strictEqual(r.planned().action, 'remove', r.planned().reason);
    apply(plan({ root: r.repo, git: r.git, now: LATER }), r.git);
    assert.ok(!fs.existsSync(r.wt));
    assert.ok(fs.existsSync(path.join(r.repo, 'node_modules')), 'the symlink target survives');
});

test('a worktree whose gitignored files cannot be listed stays', () => {
    const r = setupIgnored();
    const git = (args, opts) => (args[0] === 'ls-files' ? null : r.git(args, opts));
    const w = byName(plan({ root: r.repo, git, now: LATER }).worktrees, 'path', r.wt);
    assert.strictEqual(w.action, 'keep');
    assert.match(w.reason, /could not check/);
});

test('the worktree a session runs from is never removed', () => {
    const r = setup();
    const wt = path.join(r.dir, 'wt-here');
    sh(r.repo, 'worktree', 'add', '-q', '-b', 'claude/here', wt, 'general');
    const p = plan({ root: wt, git: makeGit(wt), now: LATER });
    assert.strictEqual(byName(p.worktrees, 'path', wt).reason, 'this session runs here');
    assert.ok(!byName(p.branches, 'branch', 'claude/here'));
});

test('a worktree whose directory is gone is pruned', () => {
    const r = setup();
    const wt = path.join(r.dir, 'wt-gone');
    sh(r.repo, 'worktree', 'add', '-q', '-b', 'claude/gone-dir', wt, 'general');
    fs.rmSync(wt, { recursive: true, force: true });
    const p = plan({ root: r.repo, git: r.git, now: LATER });
    assert.strictEqual(byName(p.worktrees, 'path', wt).action, 'prune');
    apply(p, r.git);
    assert.ok(!sh(r.repo, 'worktree', 'list').includes('wt-gone'));
    assert.ok(!sh(r.repo, 'branch', '--list', 'claude/gone-dir'), 'its merged branch goes too');
});

test('--remote lists only merged origin/claude/* branches, and only when asked', () => {
    const r = setup();
    sh(r.repo, 'push', '-q', 'origin', 'general:claude/merged-remote');
    sh(r.repo, 'checkout', '-q', '-b', 'claude/open-remote');
    r.commit('open-remote');
    sh(r.repo, 'push', '-q', 'origin', 'claude/open-remote', 'general:feat/not-claude');
    sh(r.repo, 'checkout', '-q', 'general');
    sh(r.repo, 'fetch', '-q');
    assert.deepStrictEqual(plan({ root: r.repo, git: r.git, now: LATER }).remote, []);
    const remote = plan({ root: r.repo, git: r.git, now: new Date(Date.now() + 30 * 86400000), remote: true }).remote.map((x) => x.branch);
    assert.deepStrictEqual(remote, ['claude/merged-remote']);
});

test('without origin refs nothing is judged finished', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'git-tidy-'));
    sh(dir, 'init', '-q', '-b', 'general');
    fs.writeFileSync(path.join(dir, 'a'), 'a');
    sh(dir, 'add', 'a');
    sh(dir, 'commit', '-q', '-m', 'a');
    sh(dir, 'branch', 'feat/x');
    const p = plan({ root: dir, git: makeGit(dir), now: LATER });
    assert.ok(p.error);
    assert.deepStrictEqual(p.branches, []);
    assert.match(format(p, null), /nothing can be judged/);
});

test('parseWorktrees and isProtected', () => {
    const wts = parseWorktrees([
        'worktree /a\nHEAD 1\nbranch refs/heads/general',
        'worktree /b\nHEAD 2\ndetached\nlocked reason here',
        'worktree /c\nHEAD 3\nbranch refs/heads/claude/x\nprunable gitdir file points to non-existent location',
    ].join('\n\n'));
    assert.deepStrictEqual(wts.map((w) => w.path), ['/a', '/b', '/c']);
    assert.strictEqual(wts[1].locked, 'reason here');
    assert.ok(wts[1].detached);
    assert.strictEqual(wts[2].branch, 'claude/x');
    assert.ok(wts[2].prunable);
    ['general', 'stage', 'main', 'deploy', 'niche/HABITS-general', 'niche/TEEM-main'].forEach((b) => assert.ok(isProtected(b), b));
    ['claude/x', 'feat/general', 'mainline'].forEach((b) => assert.ok(!isProtected(b), b));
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
console.log(`git-tidy: ${tests.length - failed}/${tests.length} passed`);
process.exit(failed ? 1 : 0);
