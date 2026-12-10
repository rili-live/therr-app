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

// PODS holds "<name>\t<deletionTimestamp>" lines. Answers the jsonpath that asks for both
// columns, and one that only asks for the first item's name.
const FAKE_KUBECTL = `#!/bin/bash
case "$*" in
  "get pods -l component=users-service "*deletionTimestamp*) printf "$PODS" ;;
  "get pods -l component=users-service "*) printf "$PODS" | head -n 1 | cut -f1 ;;
  *) echo "unexpected kubectl $*" >&2; exit 1 ;;
esac
`;

const podFor = (pods) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'run-migrations-pod-'));
    fs.writeFileSync(path.join(dir, 'kubectl'), FAKE_KUBECTL, { mode: 0o755 });

    try {
        return execFileSync('bash', ['-c', `source "${SCRIPT}" >/dev/null 2>&1; pod_for users-service`], {
            cwd: REPO_ROOT,
            encoding: 'utf8',
            env: {
                ...process.env,
                CICD_BRANCH: 'general',
                PATH: `${dir}${path.delimiter}${process.env.PATH}`,
                PODS: pods,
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

console.log('run-migrations-pod: all assertions passed');
