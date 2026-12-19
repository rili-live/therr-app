// Tests for which pod run-migrations.sh execs into.
//
// A pod being shut down keeps reporting phase=Running until its containers exit, and
// `kubectl rollout status` returns while it is still draining. Taking the first Running pod
// could therefore pick the old one. The exec then dies with the pod ("Could not read pending
// migrations for users-service", the likely cause of two failed deploys in 2026-11 and
// 2026-12), or worse, runs the old image's migrations and reports a clean success.

const assert = require('assert');
const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const REPO_ROOT = path.resolve(__dirname, '..', '..', '..');
const SCRIPT = path.join(REPO_ROOT, '_bin', 'cicd', 'run-migrations.sh');

// PODS holds "<name>\t<deletionTimestamp>\t<pod-template-hash>" lines. Answers the jsonpath
// that asks for every column, and one that only asks for the first item's name. REVISION is
// the deployment's current revision and RSS holds "<revision>\t<pod-template-hash>" lines for
// its ReplicaSets; an empty REVISION makes the deployment lookup fail, as kubectl would.
const FAKE_KUBECTL = `#!/bin/bash
case "$*" in
  "get deployment users-service "*) [ -n "$REVISION" ] || exit 1; printf "$REVISION" ;;
  "get replicasets -l component=users-service "*) printf "$RSS" ;;
  "get pods -l component=users-service "*deletionTimestamp*) printf "$PODS" ;;
  "get pods -l component=users-service "*) printf "$PODS" | head -n 1 | cut -f1 ;;
  *) echo "unexpected kubectl $*" >&2; exit 1 ;;
esac
`;

const podFor = (pods, { deployment = '', revision = '', rss = '' } = {}) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'run-migrations-pod-'));
    fs.writeFileSync(path.join(dir, 'kubectl'), FAKE_KUBECTL, { mode: 0o755 });

    try {
        return execFileSync('bash', ['-c', `source "${SCRIPT}" >/dev/null 2>&1; pod_for users-service ${deployment}`], {
            cwd: REPO_ROOT,
            encoding: 'utf8',
            env: {
                ...process.env,
                CICD_BRANCH: 'general',
                PATH: `${dir}${path.delimiter}${process.env.PATH}`,
                PODS: pods,
                REVISION: revision,
                RSS: rss,
            },
        }).trim();
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
};

const DELETED = '2026-12-02T10:00:00Z';

assert.strictEqual(podFor(`old-pod\\t${DELETED}\\nnew-pod\\t\\n`), 'new-pod', 'A terminating pod must be passed over.');
assert.strictEqual(podFor(`new-pod\\t\\nold-pod\\t${DELETED}\\n`), 'new-pod');
assert.strictEqual(podFor('pod-a\\t\\npod-b\\t\\n'), 'pod-a', 'Exactly one name, even with several replicas.');
assert.strictEqual(podFor(`old-pod\\t${DELETED}\\n`), '', 'Only terminating pods is the same as none.');
assert.strictEqual(podFor(''), '');

// #3090: an old-ReplicaSet pod that is still Running and not yet terminating, listed first.
// Given the deployment, the pod from its current ReplicaSet must be chosen.
const ROLLED = { deployment: 'users-service', revision: '7', rss: '6\\told111\\n7\\tnew222\\n' };
assert.strictEqual(
    podFor('old-pod\\t\\told111\\nnew-pod\\t\\tnew222\\n', ROLLED),
    'new-pod',
    'The current ReplicaSet\'s pod wins even when an old one is listed first.',
);
assert.strictEqual(podFor('new-pod\\t\\tnew222\\nold-pod\\t\\told111\\n', ROLLED), 'new-pod');
assert.strictEqual(
    podFor(`new-pod\\t${DELETED}\\tnew222\\nold-pod\\t\\told111\\n`, ROLLED),
    '',
    'A terminating current pod is never chosen, and an old ReplicaSet pod never stands in for it.',
);
assert.strictEqual(
    podFor('old-pod\\t\\told111\\nnew-pod\\t\\tnew222\\n', { deployment: 'users-service' }),
    'old-pod',
    'When the deployment lookup fails, fall back to the first pod that is not terminating.',
);

console.log('run-migrations-pod: all assertions passed');
