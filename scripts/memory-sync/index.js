#!/usr/bin/env node
// memory-sync — commits the agent memory a session leaves behind, and pushes it when that is safe.
//
// Every session writes to context/memory/<date>.md, so every session used to end with a dirty
// tree and a hand-made "chore: memory" commit (52 of them in the first 23 days of 2026-12).
// SessionEnd runs this. SessionStart runs it again for a session that died before SessionEnd.
//
// Commits, on the branch that is checked out, only context/memory/**, context/MEMORY.md and
// context/USER.md. Anything else, staged or not, is left exactly as it was. Does nothing on a
// release branch (stage, main, niche/*-main: a push there starts a build or a deploy), on a
// detached HEAD, or in the middle of a merge or rebase. A deleted memory file is left for a person.
//
// Pushes only when all of these hold, and never forces:
//   - the branch tracks the branch of the same name on origin, and that branch still exists;
//   - every commit origin does not have touches only the paths above, so this can never be
//     what publishes somebody's unpushed code;
//   - origin has nothing this branch lacks. It does not pull: that would change source files
//     under whoever is working in the checkout. The next pull merges, the next run pushes.
// The push skips the pre-push hook, which would run test suites for a markdown-only change.
//
// The repo is PUBLIC and nobody reads these lines before they are pushed, so added lines are
// checked for credentials, email addresses and phone numbers first. A match holds everything
// back, uncommitted. If the line is fine, commit it by hand.
//
// Usage:
//   npm run memory:sync                        sync now and say what happened
//   node scripts/memory-sync/index.js --hook   what the hooks run: detached, silent, not in cloud
//                                              sessions (those commit their log with their PR)
//   THERR_MEMORY_SYNC=0                        turns the hooks off
//
// Results go to <git common dir>/therr-memory-sync.json, keyed by checkout. The session
// briefing reads it, so memory that could not be synced is reported rather than forgotten.
// Stdlib only. The hook path always exits 0.

const fs = require('fs');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

const SCOPE = ['context/memory', 'context/MEMORY.md', 'context/USER.md'];
const RELEASE_BRANCH = /^(stage|main|deploy|niche\/.+-main)$/;
const IN_PROGRESS = ['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'rebase-merge', 'rebase-apply'];
const LOCK_STALE_MS = 5 * 60 * 1000;
const MESSAGE = 'chore: memory';

// NAME=value or name: value, where the value is 12+ characters with a letter and a digit.
const CREDENTIAL = new RegExp([
    /(api[_-]?key|token|secret|password|passwd)[A-Za-z_]*["'`]?\s*[=:]\s*["'`]?/,
    /(?=[^\s"'`]*\d)(?=[^\s"'`]*[A-Za-z])[A-Za-z0-9_+/=!@#$%^&*-]{12,}/,
].map((re) => re.source).join(''), 'i');

// Tighter than session-digest.js's REDACTIONS on purpose. Those may over-match, because they
// only blank out a local file; here a false match blocks the sync (theirs hit 14 past log lines,
// mostly long identifiers).
const SENSITIVE = [
    ['a private key', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
    ['a GitHub token', /\b(gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})/],
    ['an API key', /\b(sk-[A-Za-z0-9_-]{16,}|AIza[A-Za-z0-9_-]{30,}|AKIA[0-9A-Z]{16})/],
    ['a Stripe key', /\b([srp]k_(live|test)_[A-Za-z0-9]{10,}|whsec_[A-Za-z0-9]{16,})/],
    ['a Slack token', /\bxox[abprs]-[A-Za-z0-9-]{10,}/],
    ['a JWT', /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/],
    ['a bearer token', /Bearer\s+(?=[A-Za-z0-9._~+/=-]*\d)[A-Za-z0-9._~+/=-]{20,}/i],
    ['a URL with a password', /\b[a-z][a-z0-9+]*:\/\/[^\s:/@]+:[^\s/@]+@/i],
    ['a credential', CREDENTIAL],
    ['an email address', /[A-Za-z0-9._%+-]+@(?!(?:[a-z0-9-]+\.)*(?:therr|example)\.com\b)[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/i],
    ['a phone number', /\+\d[\d\s().-]{7,}\d/],
];

const inScope = (file) => SCOPE.some((s) => file === s || file.startsWith(`${s}/`));

const findSensitive = (lines) => {
    for (const line of lines) {
        const hit = SENSITIVE.find(([, re]) => re.test(line));
        if (hit) return hit[0];
    }
    return null;
};

const makeGit = (cwd) => (args, { timeout = 15000 } = {}) => {
    const r = spawnSync('git', args, {
        cwd, encoding: 'utf8', timeout, maxBuffer: 64 * 1024 * 1024, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
    });
    return { ok: r.status === 0, out: r.stdout || '', err: (r.stderr || (r.error && r.error.message) || '').trim() };
};

const addedLines = (diff) => diff.split('\n').filter((l) => l.startsWith('+') && !l.startsWith('+++ ')).map((l) => l.slice(1));
const lastLine = (text) => text.split('\n').filter(Boolean).pop() || 'no output';

// Returns { files } to commit, or { hold } when a person has to look first.
const pendingFiles = (root, git) => {
    const status = git(['status', '--porcelain', '-z', '--no-renames', '--untracked-files=all', '--', ...SCOPE]);
    if (!status.ok) return { hold: `git status failed: ${lastLine(status.err)}` };
    const files = [];
    for (const row of status.out.split('\0').filter(Boolean)) {
        const code = row.slice(0, 2);
        const file = row.slice(3);
        if (/U|AA|DD/.test(code)) return { hold: `${file} has an unresolved conflict` };
        if (!code.includes('D')) files.push(file);
    }
    for (const file of files) {
        const body = fs.readFileSync(path.join(root, file), 'utf8');
        if (/^(<{7} |>{7} )/m.test(body)) return { hold: `${file} contains conflict markers` };
        const tracked = git(['cat-file', '-e', `HEAD:${file}`]).ok;
        const added = tracked ? addedLines(git(['diff', '--no-ext-diff', '--no-color', 'HEAD', '--', file]).out) : body.split('\n');
        const found = findSensitive(added);
        if (found) return { hold: `${file} looks like it contains ${found}` };
    }
    return { files };
};

const behindResult = (branch) => ({ status: 'behind', reason: `origin/${branch} has newer commits; pull, and the next session pushes` });

// A non-ok push result never undoes the commit; the next run tries again.
const push = (branch, git) => {
    const tracking = `refs/remotes/origin/${branch}`;
    const upstream = git(['rev-parse', '--symbolic-full-name', '@{upstream}']);
    if (!upstream.ok || upstream.out.trim() !== tracking) return { status: 'local', reason: `${branch} does not track origin/${branch}` };

    const fetched = git(['fetch', '--quiet', 'origin', branch], { timeout: 60000 });
    if (/couldn't find remote ref/i.test(fetched.err)) return { status: 'local', reason: `origin/${branch} no longer exists` };

    const head = git(['rev-parse', 'HEAD']).out.trim();
    const range = `${tracking}..${head}`;
    const ahead = git(['rev-list', '--count', range]);
    const behind = git(['rev-list', '--count', `${head}..${tracking}`]);
    if (!ahead.ok || !behind.ok) return { status: 'push-failed', reason: `could not compare with origin/${branch}` };
    if (ahead.out.trim() === '0') return { status: 'nothing' };

    const memoryOnly = (args) => {
        const r = git([...args, '--no-renames', '--name-only', '-z']);
        return r.ok && r.out.split('\0').map((f) => f.trim()).filter(Boolean).every(inScope);
    };
    const mixed = { status: 'local', reason: 'there are other unpushed commits, and the memory goes up with them' };
    if (!memoryOnly(['log', '--no-merges', '--format=', range])) return mixed;
    if (behind.out.trim() !== '0') return behindResult(branch);
    // origin's tip is now an ancestor of head, so this diff is exactly what the push publishes. It
    // also catches a merge commit that carries an edit of its own, which the log above leaves out.
    if (!memoryOnly(['diff', tracking, head])) return mixed;
    const patch = git(['log', '-p', '--no-ext-diff', '--no-color', '--format=', range]);
    if (!patch.ok) return { status: 'push-failed', reason: 'could not read the unpushed changes' };
    const found = findSensitive(addedLines(patch.out));
    if (found) return { status: 'held', reason: `an unpushed memory commit looks like it contains ${found}` };

    const pushed = git(['push', '--quiet', '--no-verify', 'origin', `${head}:refs/heads/${branch}`], { timeout: 90000 });
    if (pushed.ok) return { status: 'pushed' };
    if (/non-fast-forward|fetch first/i.test(pushed.err)) return behindResult(branch);
    return { status: 'push-failed', reason: lastLine(pushed.err) };
};

const sync = ({ root, git = makeGit(root) }) => {
    const head = git(['symbolic-ref', '--short', '-q', 'HEAD']);
    if (!head.ok) return { status: 'skipped', reason: 'detached HEAD' };
    const branch = head.out.trim();
    if (RELEASE_BRANCH.test(branch)) return { status: 'skipped', branch, reason: `${branch} is a release branch` };
    const busy = IN_PROGRESS.find((f) => fs.existsSync(path.resolve(root, git(['rev-parse', '--git-path', f]).out.trim())));
    if (busy) return { status: 'skipped', branch, reason: `a merge or rebase is in progress (${busy})` };

    const { files, hold } = pendingFiles(root, git);
    if (hold) return { status: 'held', branch, reason: hold };
    if (files.length) {
        // `commit --only` takes these paths and leaves the rest of the index alone, but it does
        // not know an untracked file (each day's new log) until that file has been added.
        const added = git(['add', '--', ...files]);
        const committed = added.ok ? git(['commit', '--quiet', '--only', '-m', MESSAGE, '--', ...files], { timeout: 60000 }) : added;
        if (!committed.ok) return { status: 'commit-failed', branch, reason: lastLine(committed.err) };
    }
    return { branch, committed: files, ...push(branch, git) };
};

const describe = (r) => {
    const parts = [];
    if (r.committed && r.committed.length) parts.push(`committed ${r.committed.join(', ')} on ${r.branch}`);
    if (r.status === 'pushed') parts.push(`pushed to origin/${r.branch}`);
    else if (r.status !== 'nothing') parts.push(`${r.status === 'skipped' || r.status === 'held' ? r.status : 'not pushed'}: ${r.reason}`);
    return `memory-sync: ${parts.join('; ') || 'nothing to sync'}`;
};

const withLock = (commonDir, fn) => {
    const lock = path.join(commonDir, 'therr-memory-sync.lock');
    try {
        if (Date.now() - fs.statSync(lock).mtimeMs > LOCK_STALE_MS) fs.unlinkSync(lock);
    } catch (e) {
        // no lock
    }
    try {
        fs.writeFileSync(lock, String(process.pid), { flag: 'wx' });
    } catch (e) {
        return null; // another session is syncing
    }
    try {
        return fn();
    } finally {
        try { fs.unlinkSync(lock); } catch (e) { /* already gone */ }
    }
};

const record = (commonDir, root, result) => {
    const file = path.join(commonDir, 'therr-memory-sync.json');
    let all = {};
    try {
        all = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch (e) {
        all = {};
    }
    const kept = Object.entries(all).filter(([dir]) => fs.existsSync(dir));
    fs.writeFileSync(file, JSON.stringify({ ...Object.fromEntries(kept), [root]: { ...result, ranAt: new Date().toISOString() } }, null, 2));
};

const run = (dir) => {
    const top = makeGit(dir)(['rev-parse', '--show-toplevel']);
    if (!top.ok) return { status: 'skipped', reason: 'not a git repository' };
    const root = top.out.trim();
    const git = makeGit(root);
    const common = git(['rev-parse', '--git-common-dir']);
    const commonDir = path.resolve(root, common.out.trim());
    return withLock(commonDir, () => {
        const result = sync({ root, git });
        record(commonDir, root, result);
        return result;
    }) || { status: 'skipped', reason: 'another session is syncing' };
};

module.exports = {
    sync, run, describe, findSensitive,
};

if (require.main === module) {
    const root = process.env.CLAUDE_PROJECT_DIR || process.cwd();
    if (process.argv.includes('--hook')) {
        // SessionEnd hooks share a 1.5 s budget, less than a push takes, so the work outlives the hook.
        if (process.env.THERR_MEMORY_SYNC !== '0' && process.env.CLAUDE_CODE_REMOTE !== 'true') {
            try {
                spawn(process.execPath, [__filename, '--quiet'], { cwd: root, detached: true, stdio: 'ignore' }).unref();
            } catch (e) {
                // Never break a session over a memory commit.
            }
        }
    } else {
        const result = run(root);
        if (!process.argv.includes('--quiet')) process.stdout.write(`${describe(result)}\n`);
        if (['commit-failed', 'push-failed', 'held'].includes(result.status)) process.exitCode = 1;
    }
}
