#!/usr/bin/env node
// git-tidy — removes the worktrees and local branches that finished work leaves behind.
//
// Sessions create worktrees (../therr-app-<topic>, .claude/worktrees/*) and branches
// (claude/*, feat/*, fix/*) and nothing ever removed them, so they piled up: four stale
// worktrees and a dozen merged branches by 2026-12-14. `git branch --merged general`
// does not find most of them, for two reasons:
//   - work for a niche app merges into niche/<TAG>-general, never into general;
//   - a squash-merged PR leaves the local branch with commits nowhere else, and only its
//     deleted upstream (`[gone]`, since the repo sets delete_branch_on_merge) says so.
//
// What counts as finished, and so is removed:
//   - a local branch whose tip is in origin/general, origin/stage, origin/main or any
//     origin/niche/* branch, or whose upstream is gone and whose combined diff was
//     squash-merged into one of them (same patch id);
//   - a linked worktree that is clean (no modified or untracked files), whose branch is
//     finished as above (a detached HEAD: its commit is in one of those branches), that
//     nobody has touched for IDLE_HOURS, and that holds no gitignored file worth keeping.
//     `git worktree remove` deletes gitignored files without asking, so an .env or a
//     keystore that the main worktree has no copy of keeps its worktree (onlyCopies).
// Never touched: general, stage, main, deploy, niche/*, a branch checked out in a
// worktree that stays, the main worktree, the worktree this runs from, a locked one.
// Anything with work that is not on origin stays: this deletes only what origin holds.
//
// --remote also lists origin/claude/* branches already merged into one of those bases and
// idle for REMOTE_IDLE_DAYS; with --apply it deletes them on origin. Off by default and
// never run from the hook, because deleting on origin is visible to everyone.
//
// Usage:
//   node scripts/git-tidy/index.js                 dry run: print what would go and what stays
//   node scripts/git-tidy/index.js --apply         remove it
//   node scripts/git-tidy/index.js --apply --fetch --quiet   what the SessionStart hook runs
//   node scripts/git-tidy/index.js --remote        also list merged origin/claude/* branches
//   --json prints the plan as JSON. --idle-hours N overrides IDLE_HOURS.
//
// The last run's result is written to <git common dir>/therr-git-tidy.json, which the
// session briefing reads to surface worktrees that are stale but hold work or files to keep.
// Stdlib only. Always exits 0 from the hook path; a tidy must never break a session.

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const IDLE_HOURS = 12;
const REMOTE_IDLE_DAYS = 7;
const STALE_WORKTREE_DAYS = 7;
const LOCK_STALE_MS = 10 * 60 * 1000;
// Gitignored paths that a build, an install or a session makes again. Anything else that is
// ignored may be somebody's only copy. A new tool's output directory belongs here.
const DISPOSABLE_NAMES = new Set([
    'node_modules', 'build', 'coverage', 'Pods', 'DerivedData', 'xcuserdata', '__pycache__', '.venv', '.gradle', '.cxx',
    '.kotlin', '.idea', '.next', '.nyc_output', '.npm', '.memsearch', '.DS_Store', '.eslintcache',
]);
const DISPOSABLE_PATHS = [
    /^therr-public-library\/[^/]+\/lib$/, /^\.husky\/_$/, /^TherrMobile\/vendor$/, /^context\/transcripts$/, /\.(log|jsbundle)$/,
];
const PROTECTED = [/^(general|stage|main|deploy|HEAD)$/, /^niche\//];

const makeGit = (cwd, timeout = 15000) => (args, opts = {}) => {
    try {
        return execFileSync('git', args, {
            cwd: opts.cwd || cwd, encoding: 'utf8', timeout: opts.timeout || timeout, stdio: ['ignore', 'pipe', 'ignore'],
        }).trim();
    } catch (e) {
        return null;
    }
};

const isProtected = (branch) => PROTECTED.some((re) => re.test(branch));

const parseWorktrees = (porcelain) => (porcelain || '').split('\n\n').map((block) => {
    const wt = {};
    block.split('\n').filter(Boolean).forEach((line) => {
        const [key, ...rest] = line.split(' ');
        const value = rest.join(' ');
        if (key === 'worktree') wt.path = value;
        else if (key === 'HEAD') wt.head = value;
        else if (key === 'branch') wt.branch = value.replace(/^refs\/heads\//, '');
        else if (key === 'detached') wt.detached = true;
        else if (key === 'bare') wt.bare = true;
        else if (key === 'locked') wt.locked = value || true;
        else if (key === 'prunable') wt.prunable = value || true;
    });
    return wt;
}).filter((wt) => wt.path);

// The integration branches a finished branch ends up in. Remote refs only: a branch merged
// into a local general that was never pushed is not finished yet.
const listBases = (git) => {
    const refs = (git(['for-each-ref', '--format=%(refname:short)', 'refs/remotes/origin/']) || '').split('\n');
    return refs.filter((r) => /^origin\/(general|stage|main)$/.test(r) || /^origin\/niche\//.test(r));
};

// Where the branch's work is, if it is anywhere: { base, how } or null.
const findMerge = (git, ref, { bases, upstreamGone }) => {
    for (const base of bases) {
        if (git(['merge-base', '--is-ancestor', ref, base]) !== null) return { base, how: 'merged' };
    }
    if (!upstreamGone) return null;
    // Squash-merge check: build a throwaway commit holding the branch's whole diff on its
    // merge base, and ask `git cherry` whether the base already has a commit with that patch.
    const tree = git(['rev-parse', `${ref}^{tree}`]);
    if (!tree) return null;
    for (const base of bases.filter((b) => /^origin\/(general|niche\/.*-general)$/.test(b))) {
        const mb = git(['merge-base', base, ref]);
        if (!mb) continue;
        const squashed = git(['commit-tree', tree, '-p', mb, '-m', 'git-tidy squash probe']);
        if (!squashed) continue;
        const cherry = git(['cherry', base, squashed], { timeout: 60000 });
        if (cherry && cherry.startsWith('-')) return { base, how: 'squash-merged' };
    }
    return null;
};

const ageHours = (now, epochSeconds) => (epochSeconds ? (now.getTime() / 1000 - epochSeconds) / 3600 : Infinity);

// Last time anyone used a worktree through git: its HEAD log and index.
const worktreeLastUsed = (git, wtPath) => {
    const gitDir = git(['rev-parse', '--absolute-git-dir'], { cwd: wtPath });
    if (!gitDir) return null;
    let latest = 0;
    for (const f of ['index', 'logs/HEAD', 'HEAD']) {
        try {
            latest = Math.max(latest, fs.statSync(path.join(gitDir, f)).mtimeMs / 1000);
        } catch (e) {
            // missing file: ignore
        }
    }
    return latest || null;
};

const isDisposable = (rel) => DISPOSABLE_NAMES.has(path.basename(rel)) || DISPOSABLE_PATHS.some((re) => re.test(rel));

// Every gitignored file in a worktree that is not disposable, relative to it, or null when git
// or the disk can't say. A symlink is skipped: removing the worktree leaves its target alone.
const ignoredFiles = (git, wtPath) => {
    const listed = git(['ls-files', '-z', '--others', '--ignored', '--exclude-standard', '--directory'], { cwd: wtPath });
    if (listed === null) return null;
    const files = [];
    const walk = (rel) => {
        if (isDisposable(rel)) return;
        const abs = path.join(wtPath, rel);
        const st = fs.lstatSync(abs);
        if (st.isDirectory()) fs.readdirSync(abs).forEach((name) => walk(path.join(rel, name)));
        else if (!st.isSymbolicLink()) files.push({ rel, abs, size: st.size });
    };
    try {
        listed.split('\0').filter(Boolean).forEach((rel) => walk(rel.replace(/\/$/, '')));
    } catch (e) {
        return null;
    }
    return files;
};

// The gitignored files that would be lost with a worktree: those whose content no gitignored
// file of the main worktree has. Compared by content, not path, because switch-brand.sh copies
// a different brand's Firebase config to the same path. Null when it can't be determined.
const onlyCopies = (git, wtPath, mainPath) => {
    const files = ignoredFiles(git, wtPath);
    if (!files || !files.length) return files;
    const inMain = ignoredFiles(git, mainPath);
    if (!inMain) return null;
    try {
        return files.filter((f) => {
            const content = fs.readFileSync(f.abs);
            return !inMain.some((m) => m.size === f.size && fs.readFileSync(m.abs).equals(content));
        }).map((f) => f.rel);
    } catch (e) {
        return null;
    }
};

const plan = ({ root, now = new Date(), git = makeGit(root), idleHours = IDLE_HOURS, remote = false }) => {
    const bases = listBases(git);
    const result = {
        bases, worktrees: [], branches: [], remote: [], prune: false,
    };
    if (!bases.length) {
        result.error = 'no origin/general or origin/niche/* refs; nothing can be judged finished';
        return result;
    }
    const here = path.resolve(git(['rev-parse', '--show-toplevel']) || root);
    const worktrees = parseWorktrees(git(['worktree', 'list', '--porcelain']));
    const gone = new Set((git(['for-each-ref', '--format=%(refname:short) %(upstream:track)', 'refs/heads/']) || '')
        .split('\n').filter((l) => /\[gone\]$/.test(l)).map((l) => l.split(' ')[0]));
    const mergeCache = new Map();
    const merged = (branch) => {
        if (!mergeCache.has(branch)) mergeCache.set(branch, findMerge(git, `refs/heads/${branch}`, { bases, upstreamGone: gone.has(branch) }));
        return mergeCache.get(branch);
    };

    const staying = new Set();
    worktrees.forEach((wt, i) => {
        const entry = { path: wt.path, branch: wt.branch || null };
        const keep = (reason) => {
            Object.assign(entry, { action: 'keep', reason });
            if (wt.branch) staying.add(wt.branch);
            result.worktrees.push(entry);
        };
        if (i === 0 || wt.bare) return keep('main worktree');
        if (path.resolve(wt.path) === here) return keep('this session runs here');
        if (wt.prunable) {
            result.prune = true;
            return result.worktrees.push(Object.assign(entry, { action: 'prune', reason: 'directory is gone' }));
        }
        if (wt.locked) return keep('locked');
        const status = git(['status', '--porcelain'], { cwd: wt.path });
        if (status === null) return keep('git status failed');
        const lastUsed = worktreeLastUsed(git, wt.path);
        entry.idleDays = Math.floor(ageHours(now, lastUsed) / 24);
        if (status) return keep(`uncommitted changes (${status.split('\n').length} paths)`);
        const where = wt.branch ? merged(wt.branch) : findMerge(git, wt.head, { bases, upstreamGone: false });
        if (!where) return keep(wt.branch ? `branch not merged into ${bases.join(', ')}` : 'detached HEAD not merged');
        if (ageHours(now, lastUsed) < idleHours) return keep(`${where.how} into ${where.base}, but used in the last ${idleHours}h`);
        const lost = onlyCopies(git, wt.path, worktrees[0].path);
        if (!lost) return keep('could not check its gitignored files');
        if (lost.length) {
            const more = lost.length > 3 ? `, +${lost.length - 3} more` : '';
            return keep(`gitignored files that exist only here (${lost.slice(0, 3).join(', ')}${more})`);
        }
        return result.worktrees.push(Object.assign(entry, { action: 'remove', reason: `${where.how} into ${where.base}` }));
    });

    const current = git(['rev-parse', '--abbrev-ref', 'HEAD']);
    const branches = (git(['for-each-ref', '--format=%(refname:short)', 'refs/heads/']) || '').split('\n').filter(Boolean);
    branches.forEach((branch) => {
        if (isProtected(branch) || branch === current) return;
        const entry = { branch };
        if (staying.has(branch)) {
            result.branches.push(Object.assign(entry, { action: 'keep', reason: 'checked out in a worktree' }));
            return;
        }
        const where = merged(branch);
        if (!where) {
            result.branches.push(Object.assign(entry, {
                action: 'keep', reason: gone.has(branch) ? 'upstream gone, but its changes are not on a base' : 'not merged',
            }));
            return;
        }
        // A branch created a minute ago with no commits yet is "merged" too; leave it alone.
        const touched = parseInt(git(['reflog', 'show', '-n', '1', '--format=%ct', `refs/heads/${branch}`])
            || git(['log', '-1', '--format=%ct', `refs/heads/${branch}`]) || '0', 10);
        if (ageHours(now, touched) < idleHours) {
            result.branches.push(Object.assign(entry, { action: 'keep', reason: `${where.how} into ${where.base}, but updated in the last ${idleHours}h` }));
            return;
        }
        result.branches.push(Object.assign(entry, { action: 'delete', reason: `${where.how} into ${where.base}` }));
    });

    if (remote) {
        const claude = (git(['for-each-ref', '--format=%(refname:short) %(committerdate:unix)', 'refs/remotes/origin/claude/']) || '')
            .split('\n').filter(Boolean);
        claude.forEach((line) => {
            const [ref, ct] = line.split(' ');
            const where = findMerge(git, ref, { bases, upstreamGone: false });
            if (!where) return;
            if (ageHours(now, parseInt(ct, 10)) < REMOTE_IDLE_DAYS * 24) return;
            result.remote.push({ branch: ref.replace(/^origin\//, ''), action: 'delete', reason: `merged into ${where.base}` });
        });
    }
    return result;
};

const apply = (result, git) => {
    const done = { worktrees: [], branches: [], remote: [], failed: [] };
    result.worktrees.filter((w) => w.action === 'remove').forEach((w) => {
        // No --force: if anything appeared since the plan, git refuses and the worktree stays.
        if (git(['worktree', 'remove', w.path]) !== null) done.worktrees.push(w.path);
        else done.failed.push(`worktree ${w.path}`);
    });
    if (result.prune || done.worktrees.length) git(['worktree', 'prune']);
    // A worktree that refused to go still has its branch checked out; leave that branch too.
    const stillOut = new Set(result.worktrees.filter((w) => w.action === 'remove' && !done.worktrees.includes(w.path)).map((w) => w.branch));
    result.branches.filter((b) => b.action === 'delete' && !stillOut.has(b.branch)).forEach((b) => {
        // -D, not -d: -d judges against HEAD/upstream, and plan() already proved the work is on origin.
        if (git(['branch', '-D', b.branch]) !== null) done.branches.push(b.branch);
        else done.failed.push(`branch ${b.branch}`);
    });
    const remoteNames = result.remote.filter((r) => r.action === 'delete').map((r) => r.branch);
    for (let i = 0; i < remoteNames.length; i += 50) {
        const chunk = remoteNames.slice(i, i + 50);
        if (git(['push', '--quiet', 'origin', '--delete', ...chunk], { timeout: 60000 }) !== null) done.remote.push(...chunk);
        else done.failed.push(`remote ${chunk.join(' ')}`);
    }
    return done;
};

// Worktrees idle a week or more that hold unmerged or uncommitted work, or the only copy of a
// gitignored file: the ones a person has to decide about. The briefing surfaces these.
const staleWorktrees = (result) => result.worktrees.filter((w) => w.action === 'keep' && w.idleDays >= STALE_WORKTREE_DAYS
    && !/^(main worktree|this session|locked)/.test(w.reason));

const format = (result, done) => {
    const lines = [];
    const verb = done ? '' : 'would ';
    const removeWt = result.worktrees.filter((w) => w.action === 'remove' || w.action === 'prune');
    const del = result.branches.filter((b) => b.action === 'delete');
    if (result.error) lines.push(`git-tidy: ${result.error}`);
    removeWt.forEach((w) => lines.push(`${verb}remove worktree ${w.path} (${w.reason})`));
    del.forEach((b) => lines.push(`${verb}delete branch ${b.branch} (${b.reason})`));
    result.remote.forEach((r) => lines.push(`${verb}delete origin/${r.branch} (${r.reason})`));
    staleWorktrees(result).forEach((w) => lines.push(`keep worktree ${w.path}, idle ${w.idleDays}d: ${w.reason}`));
    const kept = result.branches.filter((b) => b.action === 'keep').length;
    if (kept) lines.push(`keep ${kept} unmerged or recent local branch(es)`);
    if (done && done.failed.length) lines.push(`failed: ${done.failed.join('; ')}`);
    return lines.length ? lines.join('\n') : 'git-tidy: nothing to remove';
};

const withLock = (commonDir, fn) => {
    const lock = path.join(commonDir, 'therr-git-tidy.lock');
    try {
        const st = fs.statSync(lock);
        if (Date.now() - st.mtimeMs < LOCK_STALE_MS) return null; // another session is tidying
    } catch (e) {
        // no lock
    }
    try {
        fs.writeFileSync(lock, String(process.pid));
        return fn();
    } finally {
        try { fs.unlinkSync(lock); } catch (e) { /* already gone */ }
    }
};

module.exports = {
    plan, apply, format, onlyCopies, parseWorktrees, findMerge, listBases, staleWorktrees, isProtected, makeGit,
};

if (require.main === module) {
    const args = process.argv.slice(2);
    const flag = (f) => args.includes(f);
    const idleIdx = args.indexOf('--idle-hours');
    const idleHours = idleIdx >= 0 ? Number(args[idleIdx + 1]) : IDLE_HOURS;
    const quiet = flag('--quiet');
    try {
        const root = process.env.CLAUDE_PROJECT_DIR || process.cwd();
        const git = makeGit(root);
        const common = git(['rev-parse', '--git-common-dir']);
        if (!common) process.exit(0);
        const commonDir = path.resolve(root, common);
        withLock(commonDir, () => {
            if (flag('--fetch')) git(['fetch', '--prune', '--quiet', 'origin'], { timeout: 60000 });
            const result = plan({ root, git, idleHours, remote: flag('--remote') });
            const done = flag('--apply') ? apply(result, git) : null;
            if (flag('--apply')) {
                fs.writeFileSync(path.join(commonDir, 'therr-git-tidy.json'), JSON.stringify({
                    ranAt: new Date().toISOString(),
                    removed: done,
                    stale: staleWorktrees(result).map(({ path: p, branch, idleDays, reason }) => ({
                        path: p, branch, idleDays, reason,
                    })),
                }, null, 2));
            }
            if (flag('--json')) process.stdout.write(`${JSON.stringify({ ...result, done }, null, 2)}\n`);
            else if (!quiet) process.stdout.write(`${format(result, done)}\n`);
        });
    } catch (e) {
        if (!quiet) process.stderr.write(`git-tidy: ${e.message}\n`);
    }
    process.exit(0);
}
