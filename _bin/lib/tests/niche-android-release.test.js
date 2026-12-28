// Tests for the niche Android release decisions: "is this versionCode new?" and "who is
// uploading it?".
//
// The incident: the Friends with Habits 1.12.0 (50) merge (c13592e43) went to
// niche/HABITS-main, and CircleCI's eas_build_habits_android failed without compiling
// anything because the EAS free-plan build quota was spent. It had failed the same way for
// builds 46–49, each built and uploaded by hand. A by-hand release can upload a versionCode
// Play has already seen, or race an EAS build that is only queued. Play rejects either one,
// and only after the upload.

const assert = require('assert');
const {
    NICHE_ANDROID_APPS, ledgerTagName, LEDGER_TAG_RE,
    parseGradleVersion, compareVersionNames, assessVersion, parseCircleJobUrl, classifyCiFailure, decideReleasePath,
    manifestProblems, ledgerTagPreflight, ledgerTagAfterSubmit,
} = require('../niche-android-release');

let passed = 0;
const test = (name, fn) => {
    try {
        fn();
        passed += 1;
    } catch (e) {
        console.error(`✗ ${name}`);
        throw e;
    }
};

// ------------------------------------------------------------------ parsing

test('parses versionCode, versionName and applicationId from build.gradle', () => {
    const gradle = `
    defaultConfig {
        applicationId "com.therr.habits"
        minSdkVersion rootProject.ext.minSdkVersion
        // versionCode 12 in a comment must not win
        versionCode 50
        versionName "1.12.0"
    }`;
    assert.deepStrictEqual(parseGradleVersion(gradle), { versionCode: 50, versionName: '1.12.0', applicationId: 'com.therr.habits' });
});

test('missing gradle text parses to nulls rather than throwing', () => {
    assert.deepStrictEqual(parseGradleVersion(null), { versionCode: null, versionName: null, applicationId: null });
});

test('versionName compares numerically, not lexically', () => {
    assert.strictEqual(compareVersionNames('1.12.0', '1.9.3'), 1);
    assert.strictEqual(compareVersionNames('1.12', '1.12.0'), 0);
    assert.strictEqual(compareVersionNames('1.11.9', '1.12.0'), -1);
});

test('ledger tag names round-trip through the tag regex', () => {
    const tag = ledgerTagName(NICHE_ANDROID_APPS.HABITS, 51);
    assert.strictEqual(tag, 'habits-android-vc51');
    assert.strictEqual(LEDGER_TAG_RE.exec(`abc123\trefs/tags/${tag}`)[1], '51');
});

// ------------------------------------------------------------------ assessVersion

const HABITS_ID = 'com.therr.habits';
const history = (...codes) => codes.map((versionCode) => ({ versionCode, applicationId: HABITS_ID }));
const base = {
    candidate: { versionCode: 51, versionName: '1.13.0', applicationId: HABITS_ID },
    mainTip: { versionCode: 50, versionName: '1.12.0' },
    mainHistory: history(50, 49, 48),
    easBuilds: [{ appBuildVersion: '45', status: 'FINISHED' }],
    ledgerTags: [],
    alreadyMerged: false,
};

test('a bumped, unmerged release is NEW', () => {
    const r = assessVersion(base);
    assert.strictEqual(r.status, 'NEW');
    assert.deepStrictEqual(r.blockers, []);
});

test('an unbumped versionCode is STALE', () => {
    const r = assessVersion({ ...base, candidate: { ...base.candidate, versionCode: 50 } });
    assert.strictEqual(r.status, 'STALE');
    assert.match(r.blockers[0], /versionCode 50 is not new/);
});

test("Therr's versionCodes from before the niche fork don't count against the niche app", () => {
    // niche/HABITS-main's first-parent history reaches back past the fork from Therr, where
    // build.gradle still said app.therrmobile / 445. Counting it demanded versionCode 446 for
    // Friends with Habits, which sat at 50.
    const r = assessVersion({ ...base, mainHistory: [...history(50, 49), { versionCode: 445, applicationId: 'app.therrmobile' }] });
    assert.strictEqual(r.status, 'NEW');
});

test('a versionCode only EAS has seen still counts as released', () => {
    // An EAS build that never merged to main (someone ran `eas build` by hand) still
    // consumed the versionCode on Play.
    const r = assessVersion({ ...base, easBuilds: [{ appBuildVersion: '51', status: 'FINISHED' }] });
    assert.strictEqual(r.status, 'STALE');
});

test('an ERRORED EAS build did not consume its versionCode', () => {
    const r = assessVersion({ ...base, easBuilds: [{ appBuildVersion: '51', status: 'ERRORED' }] });
    assert.strictEqual(r.status, 'NEW');
});

test('a locally uploaded versionCode (ledger tag) counts as released', () => {
    const r = assessVersion({ ...base, ledgerTags: [52] });
    assert.strictEqual(r.status, 'STALE');
    assert.match(r.blockers[0], /at least 53/);
});

test('an unchanged versionName blocks unless explicitly allowed', () => {
    const same = { ...base, candidate: { ...base.candidate, versionName: '1.12.0' } };
    assert.strictEqual(assessVersion(same).status, 'STALE');
    const allowed = assessVersion({ ...same, allowSameVersionName: true });
    assert.strictEqual(allowed.status, 'NEW');
    assert.strictEqual(allowed.warnings.length, 1);
});

test('a lower versionName always blocks', () => {
    const r = assessVersion({ ...base, candidate: { ...base.candidate, versionName: '1.11.0' }, allowSameVersionName: true });
    assert.strictEqual(r.status, 'STALE');
});

test('already merged with no upload on record is MERGED_PENDING, not STALE', () => {
    // The 2026-09-25 state: 50 merged to main, CI failed, nothing uploaded yet. The
    // versionCode equals main's tip, which must not read as "not bumped".
    const r = assessVersion({ ...base, candidate: { ...base.candidate, versionCode: 50, versionName: '1.12.0' }, alreadyMerged: true });
    assert.strictEqual(r.status, 'MERGED_PENDING');
    assert.deepStrictEqual(r.blockers, []);
});

test('already merged and uploaded (EAS or ledger tag) is ALREADY_RELEASED', () => {
    const merged = { ...base, candidate: { ...base.candidate, versionCode: 50, versionName: '1.12.0' }, alreadyMerged: true };
    assert.strictEqual(assessVersion({ ...merged, easBuilds: [{ appBuildVersion: '50', status: 'IN_QUEUE' }] }).status, 'ALREADY_RELEASED');
    assert.strictEqual(assessVersion({ ...merged, ledgerTags: [50] }).status, 'ALREADY_RELEASED');
});

test('an unreadable build.gradle is a blocker, not a pass', () => {
    const r = assessVersion({ ...base, candidate: { versionCode: null, versionName: null } });
    assert.strictEqual(r.status, 'STALE');
});

// ------------------------------------------------------------------ CI failure classification

// Verbatim from CircleCI job 18409.
const QUOTA_LOG = 'This account has used its Android builds from the Free plan this month, which will reset in 5 days '
    + '(on Thu Oct 01 2026). Upgrade your plan for more builds with shorter wait times\n    Error: build command failed.';

test('the EAS free-plan quota failure is recognised, with its reset date', () => {
    const c = classifyCiFailure(QUOTA_LOG);
    assert.strictEqual(c.reason, 'eas-quota');
    assert.match(c.detail, /Thu Oct 01 2026/);
});

test('an unrecognised CI failure is not mistaken for quota', () => {
    assert.strictEqual(classifyCiFailure('Task :app:mergeReleaseResources FAILED').reason, 'ci-failed');
});

test('a log that could not be read is not reported as "not the quota"', () => {
    const c = classifyCiFailure('');
    assert.strictEqual(c.reason, 'ci-failed');
    assert.match(c.detail, /couldn't be read/);
});

test('finds the job in both kinds of CircleCI link', () => {
    // The UUID form is from the Friends with Habits 1.48.0 (94) release, whose spent quota was
    // reported as an unknown failure because only the numbered form was understood.
    const workflowId = '90184826-7f13-4a3c-815c-9c339c278afd';
    const jobId = 'cbdee69f-afa3-4c8b-9008-6d28b911b226';
    const link = `https://app.circleci.com/workflow/${workflowId}/job/${jobId}`;
    assert.deepStrictEqual(parseCircleJobUrl(link), { workflowId, jobId });
    assert.deepStrictEqual(parseCircleJobUrl(`${link}?utm_source=github`), { workflowId, jobId });
    assert.deepStrictEqual(parseCircleJobUrl('https://circleci.com/gh/rili-live/therr-app/18409?utm_source=github'), { jobNumber: 18409 });
    assert.strictEqual(parseCircleJobUrl('https://app.circleci.com/pipelines'), null);
    assert.strictEqual(parseCircleJobUrl(null), null);
});

// ------------------------------------------------------------------ decideReleasePath

test('nothing reported yet means WAIT', () => {
    assert.strictEqual(decideReleasePath({ ciState: null }).decision, 'WAIT');
    assert.strictEqual(decideReleasePath({ ciState: 'pending' }).decision, 'WAIT');
});

test('a queued EAS build means EAS is handling it, even while CI is pending', () => {
    const d = decideReleasePath({ ciState: 'pending', easBuilds: [{ status: 'IN_QUEUE' }] });
    assert.strictEqual(d.decision, 'EAS_HANDLING');
});

test('an EAS build that exists beats a failed CI job (CLI killed by the no-output timeout)', () => {
    // The build is registered server-side at creation, so a killed CLI doesn't cancel it or
    // its auto-submit. Building locally here would race it for the same versionCode.
    const d = decideReleasePath({ ciState: 'failure', easBuilds: [{ status: 'IN_PROGRESS' }], ciLog: 'Too long with no output' });
    assert.strictEqual(d.decision, 'EAS_HANDLING');
});

test('a finished EAS build is EAS_DONE', () => {
    assert.strictEqual(decideReleasePath({ ciState: 'success', easBuilds: [{ status: 'FINISHED' }] }).decision, 'EAS_DONE');
});

test('CI failed on quota with no EAS build → LOCAL_NEEDED (eas-quota)', () => {
    const d = decideReleasePath({ ciState: 'failure', easBuilds: [], ciLog: QUOTA_LOG });
    assert.strictEqual(d.decision, 'LOCAL_NEEDED');
    assert.strictEqual(d.reason, 'eas-quota');
});

test('an EAS build that errored → LOCAL_NEEDED, flagged as a possible code failure', () => {
    const d = decideReleasePath({ ciState: 'failure', easBuilds: [{ status: 'ERRORED' }] });
    assert.strictEqual(d.decision, 'LOCAL_NEEDED');
    assert.strictEqual(d.reason, 'eas-build-errored');
});

test('CI green (--no-wait) but the EAS build errored afterwards → LOCAL_NEEDED (eas-build-errored), not ci-skipped', () => {
    const d = decideReleasePath({ ciState: 'success', easBuilds: [{ status: 'ERRORED' }] });
    assert.strictEqual(d.decision, 'LOCAL_NEEDED');
    assert.strictEqual(d.reason, 'eas-build-errored');
});

test('a retried EAS build that is running beats an earlier errored one', () => {
    const d = decideReleasePath({ ciState: 'success', easBuilds: [{ status: 'ERRORED' }, { status: 'IN_QUEUE' }] });
    assert.strictEqual(d.decision, 'EAS_HANDLING');
});

test('CI green with no EAS build means the job skipped itself → LOCAL_NEEDED (ci-skipped)', () => {
    const d = decideReleasePath({ ciState: 'success', easBuilds: [] });
    assert.strictEqual(d.decision, 'LOCAL_NEEDED');
    assert.strictEqual(d.reason, 'ci-skipped');
});

test('a ledger tag means it was already uploaded locally, whatever CI says', () => {
    assert.strictEqual(decideReleasePath({ ciState: 'failure', ciLog: QUOTA_LOG, ledgerTag: true }).decision, 'LOCAL_DONE');
});

// ------------------------------------------------------------------ decideReleasePath, preferLocal
//
// Preferring a local build must never produce two uploads of one versionCode: the EAS build
// CI started is canceled first, and the local path opens only once it is CANCELED and CI
// has stopped.

test('preferLocal: no EAS build registered yet means WAIT, not LOCAL_NEEDED', () => {
    assert.strictEqual(decideReleasePath({ ciState: 'pending', preferLocal: true }).decision, 'WAIT');
});

test('preferLocal: a queued or running EAS build is canceled', () => {
    ['NEW', 'IN_QUEUE', 'IN_PROGRESS'].forEach((status) => {
        const d = decideReleasePath({ ciState: 'pending', easBuilds: [{ id: 'b1', status }], preferLocal: true });
        assert.strictEqual(d.decision, 'CANCEL_EAS', status);
        assert.deepStrictEqual(d.builds.map((b) => b.id), ['b1']);
    });
});

test('preferLocal: a cancel still in flight means WAIT', () => {
    const d = decideReleasePath({ ciState: 'pending', easBuilds: [{ status: 'PENDING_CANCEL' }], preferLocal: true });
    assert.strictEqual(d.decision, 'WAIT');
    assert.strictEqual(d.reason, 'eas-cancel-pending');
});

test('preferLocal: a canceled build while CI still runs means WAIT (CI could register another)', () => {
    const d = decideReleasePath({ ciState: 'pending', easBuilds: [{ status: 'CANCELED' }], preferLocal: true });
    assert.strictEqual(d.decision, 'WAIT');
});

test('preferLocal: canceled build and CI stopped → LOCAL_NEEDED (local-preferred)', () => {
    const d = decideReleasePath({ ciState: 'failure', easBuilds: [{ status: 'CANCELED' }], preferLocal: true });
    assert.strictEqual(d.decision, 'LOCAL_NEEDED');
    assert.strictEqual(d.reason, 'local-preferred');
});

test('preferLocal: a build that finished before the cancel landed is EAS_DONE', () => {
    const d = decideReleasePath({
        ciState: 'success', easBuilds: [{ status: 'CANCELED' }, { status: 'FINISHED' }], preferLocal: true,
    });
    assert.strictEqual(d.decision, 'EAS_DONE');
});

test('preferLocal: an errored EAS build still asks for a look first (eas-build-errored)', () => {
    const d = decideReleasePath({ ciState: 'failure', easBuilds: [{ status: 'ERRORED' }], preferLocal: true });
    assert.strictEqual(d.reason, 'eas-build-errored');
});

test('without preferLocal a canceled build is not mistaken for a preference', () => {
    const d = decideReleasePath({ ciState: 'failure', easBuilds: [{ status: 'CANCELED' }] });
    assert.strictEqual(d.reason, 'eas-build-canceled');
});

// ------------------------------------------------------------------ built manifest
//
// Friends with Habits vc85 was built locally from a stale autolinking cache, so react-native-iap
// was never linked: the AAB declared BILLING with no Billing library in it, and Play rejected it
// as "Play Billing Library version AIDL" only after the upload.

const BILLING_PERMISSION = '<uses-permission android:name="com.android.vending.BILLING" />';
const BILLING_META = '<meta-data\n            android:name="com.google.android.play.billingclient.version"\n'
    + '            android:value="8.3.0" />';

test('a manifest declaring BILLING without the Billing library is a problem (vc85)', () => {
    const problems = manifestProblems(`<manifest>${BILLING_PERMISSION}<application /></manifest>`);
    assert.strictEqual(problems.length, 1);
    assert.match(problems[0], /AIDL/);
});

test('a manifest declaring BILLING with the Billing library version passes', () => {
    assert.deepStrictEqual(manifestProblems(`<manifest>${BILLING_PERMISSION}<application>${BILLING_META}</application></manifest>`), []);
});

test('a manifest without BILLING needs no Billing library', () => {
    assert.deepStrictEqual(manifestProblems('<manifest><application /></manifest>'), []);
});

// ------------------------------------------------------------------ ledger tag (#2994)

const SHA = 'a'.repeat(40);
const TAG = 'habits-android-vc90';

test('no ledger tag anywhere: submit may proceed', () => {
    assert.deepStrictEqual(ledgerTagPreflight({ tag: TAG, onOrigin: false, localCommit: null }), { ok: true });
});

test('a ledger tag on origin blocks a second submit', () => {
    const v = ledgerTagPreflight({ tag: TAG, onOrigin: true, localCommit: SHA });
    assert.strictEqual(v.ok, false);
    assert.strictEqual(v.reason, 'uploaded');
});

test('a local-only ledger tag blocks submit and says to push the tag instead', () => {
    const v = ledgerTagPreflight({ tag: TAG, onOrigin: false, localCommit: SHA });
    assert.strictEqual(v.ok, false);
    assert.strictEqual(v.reason, 'local-only');
    assert.match(v.message, /git push --no-verify origin refs\/tags\/habits-android-vc90/);
});

test('after a submit, a missing tag is created', () => {
    assert.strictEqual(ledgerTagAfterSubmit({ localCommit: null, sha: SHA }), 'create');
});

test('after a submit, a local tag at the same commit is reused, not re-created', () => {
    assert.strictEqual(ledgerTagAfterSubmit({ localCommit: SHA, sha: SHA }), 'reuse');
});

test('after a submit, a local tag at another commit is a conflict to warn about', () => {
    assert.strictEqual(ledgerTagAfterSubmit({ localCommit: 'b'.repeat(40), sha: SHA }), 'conflict');
});

console.log(`niche-android-release: ${passed} passed`);
