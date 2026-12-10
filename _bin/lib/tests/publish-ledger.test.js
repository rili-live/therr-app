// Tests for committing VERSIONS.txt rows when stage has moved since the job checked out.
//
// On 2026-12-01 a second merge to stage landed while the first one's publish job was still
// running. The job committed VERSIONS.txt on top of its own checkout, the push was rejected
// as non-fast-forward, and the next deploy refused all eight services: their images were in
// the registry, but no row said so. These run the real function against real git remotes.

const assert = require('assert');
const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const REPO_ROOT = path.resolve(__dirname, '..', '..', '..');
const LIB = path.join(REPO_ROOT, '_bin', 'lib');

const run = (cwd, snippet) => execFileSync('bash', ['-c', snippet], {
    cwd,
    encoding: 'utf8',
    // git reports rejected pushes on stderr, which some of these cases provoke on purpose.
    stdio: ['ignore', 'pipe', 'ignore'],
    env: {
        ...process.env,
        GIT_AUTHOR_NAME: 'Test',
        GIT_AUTHOR_EMAIL: 'test@example.com',
        GIT_COMMITTER_NAME: 'Test',
        GIT_COMMITTER_EMAIL: 'test@example.com',
        GIT_CONFIG_GLOBAL: '/dev/null',
        // Set by git when this runs from a hook, where it would redirect every command
        // below at the real repository.
        GIT_DIR: undefined,
        GIT_WORK_TREE: undefined,
        GIT_INDEX_FILE: undefined,
    },
}).trim();

const withRemote = (fn) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'publish-ledger-'));
    const seed = path.join(dir, 'seed');

    try {
        run(dir, 'git init -q --bare -b stage origin.git && git clone -q origin.git seed 2>/dev/null; cd seed && git checkout -q -B stage');

        // Merges a change to stage through the seed clone, and returns its SHA.
        const merge = (file) => run(seed, `
            set -e
            git pull -q origin stage 2>/dev/null || true
            mkdir -p "$(dirname ${file})"; echo change >> ${file}
            git add -A; git commit -q -m 'merge ${file}'; git push -q origin stage
            git rev-parse HEAD
        `);

        fs.writeFileSync(
            path.join(seed, 'VERSIONS.txt'),
            'LAST_PUBLISHED_GIT_SHA=old\nPUBLISHED_CLIENT_WEB=old\nPUBLISHED_MAPS_SERVICE=old\nPUBLISHED_USERS_SERVICE=old\n',
        );
        merge('README.md');

        // A CI job: a fresh clone at the branch tip as it is right now.
        const job = (name, cloneArgs = '') => {
            run(dir, `git clone -q ${cloneArgs} "file://${dir}/origin.git" ${name}`);
            return path.join(dir, name);
        };

        const publish = (jobDir, sha, keys, before = '') => run(jobDir, `
            source "${LIB}/colorize.sh"; source "${LIB}/versions-ledger.sh"; source "${LIB}/publish-ledger.sh"
            ledger_load VERSIONS.txt
            for KEY in ${keys}; do ledger_set "$KEY" ${sha}; done
            LEDGER_LAST_PUBLISHED=${sha}
            ${before}
            RC=0; publish_ledger_rows stage "[skip ci] Publish ${keys}" ${keys} || RC=$?
            echo "RC=$RC"
        `);

        const origin = path.join(dir, 'origin.git');
        return fn({
            dir,
            merge,
            job,
            publish,
            ledger: () => run(origin, 'git show stage:VERSIONS.txt'),
            count: () => Number(run(origin, 'git rev-list --count stage')),
            files: () => run(origin, 'git ls-tree -r --name-only stage').split('\n'),
        });
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
};

const row = (ledger, name) => (ledger.match(new RegExp(`^${name}=(.*)$`, 'm')) || [])[1];

withRemote(({
    merge, job, publish, ledger, files,
}) => {
    // The incident: a second merge lands while the first job is building.
    const first = merge('users.ts');
    const jobA = job('a');
    const second = merge('maps.ts');
    const jobB = job('b');

    assert.match(publish(jobA, first, 'users-service'), /RC=0/);
    assert.ok(files().includes('maps.ts'), 'The ledger commit must sit on top of the second merge, not replace it.');

    // The second job's checkout predates the first job's row, which must survive.
    assert.match(publish(jobB, second, 'maps-service'), /RC=0/);
    assert.strictEqual(row(ledger(), 'PUBLISHED_USERS_SERVICE'), first);
    assert.strictEqual(row(ledger(), 'PUBLISHED_MAPS_SERVICE'), second);
    assert.strictEqual(row(ledger(), 'PUBLISHED_CLIENT_WEB'), 'old', 'Rows nobody published are untouched.');
    assert.strictEqual(row(ledger(), 'LAST_PUBLISHED_GIT_SHA'), second);
});

// Run against a shallow clone too: CircleCI has handed these jobs one, and there the
// ancestry check would call related commits unrelated.
['', '--depth 1'].forEach((cloneArgs) => withRemote(({
    merge, job, publish, ledger,
}) => {
    // The later merge publishes first. The earlier one must not point users-service back.
    const first = merge('users.ts');
    const jobA = job('a', cloneArgs);
    const second = merge('users.ts');
    const jobB = job('b', cloneArgs);

    assert.match(publish(jobB, second, 'users-service'), /RC=0/);
    const output = publish(jobA, first, 'users-service client-web');

    assert.match(output, /RC=0/);
    assert.match(output, /users-service: origin\/stage already records/);
    assert.strictEqual(row(ledger(), 'PUBLISHED_USERS_SERVICE'), second, 'A row must never move backwards.');
    assert.strictEqual(row(ledger(), 'PUBLISHED_CLIENT_WEB'), first, 'The rest of the older run is still recorded.');
    assert.strictEqual(row(ledger(), 'LAST_PUBLISHED_GIT_SHA'), second);
}));

withRemote(({
    merge, job, publish, count,
}) => {
    // A CircleCI rerun: a fresh checkout at the original SHA, after the first run pushed.
    const first = merge('users.ts');
    const original = job('a');
    const rerun = job('b');

    assert.match(publish(original, first, 'users-service'), /RC=0/);
    const commits = count();
    const output = publish(rerun, first, 'users-service');

    assert.match(output, /RC=0/);
    assert.match(output, /nothing to commit/);
    assert.strictEqual(count(), commits, 'A rerun must not add a second ledger commit.');
});

withRemote(({
    dir, merge, job, publish, ledger, files,
}) => {
    // Stage moves in the gap between our fetch and our push: the first push is rejected.
    const first = merge('users.ts');
    const output = publish(job('a'), first, 'users-service', `
        git() {
            if [ "$1" = push ] && [ ! -f "${dir}/raced" ]; then
                touch "${dir}/raced"
                (cd "${dir}/seed" && echo x > racer.ts && command git add -A && command git commit -q -m racer && command git push -q origin stage)
            fi
            command git "$@"
        }
    `);

    assert.match(output, /attempt 1 of 5/);
    assert.match(output, /RC=0/);
    assert.ok(files().includes('racer.ts'));
    assert.strictEqual(row(ledger(), 'PUBLISHED_USERS_SERVICE'), first);
});

withRemote(({
    merge, job, publish, ledger,
}) => {
    // A push that never succeeds must fail the job, and must not touch the checkout.
    const first = merge('users.ts');
    const jobA = job('a');
    const output = publish(jobA, first, 'users-service', `
        LEDGER_PUSH_ATTEMPTS=2
        git() { if [ "$1" = push ]; then return 1; fi; command git "$@"; }
    `);

    assert.match(output, /RC=1/);
    assert.match(output, /could not be pushed/);
    assert.strictEqual(row(ledger(), 'PUBLISHED_USERS_SERVICE'), 'old');
    assert.strictEqual(run(jobA, 'git status --porcelain'), '');
    assert.strictEqual(run(jobA, 'git rev-parse HEAD'), first);
});

withRemote(({
    dir, merge, job, publish,
}) => {
    // No ledger at the tip is an error, not an empty ledger that drops everyone's row.
    const jobA = job('a');
    run(path.join(dir, 'seed'), 'git rm -q VERSIONS.txt && git commit -q -m rm && git push -q origin stage');
    const sha = merge('users.ts');
    assert.match(publish(jobA, sha, 'users-service'), /RC=1/);
});

console.log('publish-ledger: all assertions passed');
