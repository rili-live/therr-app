// Tests for the "only docs/memory changed" predicate that lets CI jobs end early.
//
// The costly mistake is in one direction only. Calling a real change inert ships it unchecked,
// while calling docs "not inert" just spends CI minutes. So most cases here pin what must NOT be
// inert.

const assert = require('assert');
const { spawnSync } = require('child_process');
const path = require('path');

const REPO_ROOT = path.resolve(__dirname, '..', '..', '..');

// No trailing newline on purpose: `git diff --name-only` piped through $(...) loses its last one,
// and an earlier draft of all_paths_inert dropped that last path, so "docs + code" read as inert.
const allInert = (paths) => spawnSync('bash', ['-c', 'source ./_bin/lib/inert-change.sh && all_paths_inert'], {
    cwd: REPO_ROOT,
    input: paths.join('\n'),
    encoding: 'utf8',
}).status === 0;

const cases = [
    // Inert: memory, docs, markdown.
    [['context/memory/2026-12-13.md'], true],
    [['context/MEMORY.md', 'context/USER.md'], true],
    [['docs/WORK_IN_PROGRESS.md', 'docs/FEATURES.md'], true],
    [['CLAUDE.md', 'TherrMobile/CLAUDE.md', '.claude/skills/release-prep/SKILL.md'], true],

    // Not inert: one real path anywhere in the delta keeps every check running.
    [['context/memory/2026-12-13.md', 'therr-services/users-service/src/handlers/buddyQuest.ts'], false],
    [['docs/FEATURES.md', 'TherrMobile/android/app/build.gradle'], false],
    [['.claude/hooks/session-briefing.js'], false], // test:harness covers it
    [['TherrMobile/fastlane/metadata/android/en-US/changelogs/472.txt'], false], // EAS job reads it
    [['VERSIONS.txt'], false],
    [['.circleci/config.yml'], false],
    [['therr-client-web/src/routes/ViewSpace.tsx'], false],
    [['docs-site/index.ts'], false], // a prefix, not the docs/ tree
    [['README.md.bak'], false],

    // Fails open: no paths at all is what a broken diff looks like.
    [[], false],
    [[''], false],
];

cases.forEach(([paths, expected]) => {
    assert.strictEqual(allInert(paths), expected, `${JSON.stringify(paths)} should ${expected ? '' : 'NOT '}be inert`);
});

console.log(`inert-change: ${cases.length} cases passed`);
