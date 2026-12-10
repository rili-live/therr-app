// Tests for the parallel image builder, run against a stub `docker`.
//
// What matters is what it does when something goes wrong: one broken service must fail the
// run (a green build step that built seven of eight is how a stale image ships) without
// hiding whether the others built.

const assert = require('assert');
const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const REPO_ROOT = path.resolve(__dirname, '..', '..', '..');

// Logs every build's arguments, and fails the ones whose context contains $FAIL_CONTEXT.
const DOCKER_STUB = `#!/bin/bash
if [ "$1" = "info" ]; then echo "$STUB_INFO"; exit 0; fi
if [ "$1 $2" = "buildx bake" ]; then set -- "$@" "$(cat)"; fi
echo "$*" >> "$STUB_LOG"
if [ -n "$FAIL_CONTEXT" ] && [[ "$*" == *"$FAIL_CONTEXT"* ]]; then echo "stub failure output"; exit 1; fi
`;

const run = (snippet, env = {}) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'build-images-'));
    const log = path.join(dir, 'docker.log');
    fs.writeFileSync(path.join(dir, 'docker'), DOCKER_STUB, { mode: 0o755 });
    fs.writeFileSync(log, '');
    try {
        const result = spawnSync('bash', ['-c', `
            set -e
            source ./_bin/lib/colorize.sh
            source ./_bin/lib/service-registry.sh
            source ./_bin/lib/build-images.sh
            ${snippet}
        `], {
            cwd: REPO_ROOT,
            encoding: 'utf8',
            env: {
                ...process.env, THERR_BUILD_PARALLELISM: '', STUB_LOG: log, ...env, PATH: `${dir}:${process.env.PATH}`,
            },
        });
        return { ...result, builds: fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean) };
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
};

// --- How many at once --------------------------------------------------------------------------

const parallelism = (info, override = '') => run('build_parallelism', { STUB_INFO: info, THERR_BUILD_PARALLELISM: override }).stdout.trim();

assert.strictEqual(parallelism('2 8000000000'), '2', 'CircleCI medium remote Docker: bounded by its CPUs');
assert.strictEqual(parallelism('16 8000000000'), '4', 'Bounded by memory when that runs out first');
assert.strictEqual(parallelism('1 1000000000'), '1', 'Never zero: xargs -P 0 means unlimited');
assert.strictEqual(parallelism(''), '1', 'A daemon that does not answer falls back to sequential');
assert.strictEqual(parallelism('2 8000000000', '6'), '6');

// --- What gets built ---------------------------------------------------------------------------

{
    const result = run('build_images_in_parallel "-stage" abc123 client-web users-service', { STUB_INFO: '2 8000000000' });
    assert.strictEqual(result.status, 0, result.stdout + result.stderr);
    const isBake = (line) => line.startsWith('buildx bake ');
    assert.deepStrictEqual(result.builds.filter((line) => !isBake(line)), [
        'build -t therrapp/client-web-stage:latest -t therrapp/client-web-stage:abc123 -f ./therr-client-web/Dockerfile .',
    ]);

    // One bake for both targets: as two builds, CI compiled every service twice.
    const bakes = result.builds.filter(isBake);
    assert.strictEqual(bakes.length, 1);
    const prefix = 'buildx bake -f - test runner ';
    assert.ok(bakes[0].startsWith(prefix), bakes[0]);
    const shared = {
        context: './therr-services/users-service',
        dockerfile: path.join(REPO_ROOT, 'therr-services/users-service/Dockerfile'),
    };
    assert.deepStrictEqual(JSON.parse(bakes[0].slice(prefix.length)).target, {
        test: { ...shared, target: 'test', tags: ['therrapp/users-service-test:latest'] },
        runner: { ...shared, target: 'runner', tags: ['therrapp/users-service-stage:latest', 'therrapp/users-service-stage:abc123'] },
    });
}

{
    const result = run('build_images_in_parallel "" "" client-web', { STUB_INFO: '2 8000000000' });
    assert.deepStrictEqual(result.builds, ['build -t therrapp/client-web:latest -f ./therr-client-web/Dockerfile .']);
}

// --- One failure -------------------------------------------------------------------------------

{
    const result = run('build_images_in_parallel "" "" maps-service users-service messages-service; echo REACHED', {
        STUB_INFO: '1 8000000000', FAIL_CONTEXT: 'maps-service',
    });
    assert.notStrictEqual(result.status, 0, 'A failed build must fail the step');
    assert.ok(!result.stdout.includes('REACHED'), 'and stop the script before it records a manifest');
    assert.match(result.stdout, /FAILED: maps-service/);
    assert.match(result.stdout, /stub failure output/, "The failing build's own log must be printed");
    assert.match(result.stdout, /Built messages-service/, 'The others still run, so one pass reports every broken service');
}

// --- The Dockerfiles as they stand -------------------------------------------------------------

{
    const result = run('for KEY in $(service_keys); do service_has_test_stage "$KEY" || echo "$KEY"; done');
    assert.strictEqual(result.stdout.trim(), 'client-web', 'Every backend service needs a test stage, or CI silently skips its tests');
}

{
    const dockerfiles = run('for KEY in $(service_keys); do service_dockerfile "$KEY"; echo; done').stdout.split('\n').filter(Boolean);
    assert.ok(dockerfiles.length >= 8);
    for (const file of dockerfiles) {
        const stages = fs.readFileSync(path.join(REPO_ROOT, file), 'utf8').match(/^FROM .+$/gm);
        assert.strictEqual(stages.at(-1), 'FROM therrapp/service-runtime AS runner', `${file} must ship on the slim base, not on its builder`);
    }
}

console.log('build-images: all tests passed');
