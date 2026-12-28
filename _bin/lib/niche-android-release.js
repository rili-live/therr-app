// Decision logic for releasing a niche Android app (niche/<TAG>-general → niche/<TAG>-main
// → Play). Pure functions only: the CLI in _bin/niche-android-release.js gathers the facts
// (git, EAS, CircleCI) and these decide what they mean, so the decisions are unit-testable
// without a network. Tests: _bin/lib/tests/niche-android-release.test.js.
//
// WHY THIS EXISTS
//
// A merge into niche/HABITS-main is what ships Friends with Habits: CircleCI's
// eas_build_habits_android job runs `eas build --auto-submit` and the AAB lands on the
// Play internal track as a draft. That job can fail without ever compiling anything — on
// 2026-09-25 (merge c13592e43, versionCode 50) it died because the EAS free-plan Android
// build quota was spent — and builds 46–49 had all been built and uploaded by hand for the
// same reason. Doing that by hand has two ways to go wrong that Play only reports after the
// upload attempt:
//
//   1. A versionCode that isn't new. Play rejects any versionCode <= one it has seen.
//   2. A local upload racing an EAS build of the same versionCode. Whichever lands second
//      is rejected, and if the EAS one is still queued you can't tell which it will be.
//
// So the rule these functions enforce: a local build happens only when nothing else is
// going to upload this versionCode.

// Niche apps whose release runs through a niche/<TAG>-main merge. The flagship Therr app
// releases from `main` (eas_build_therr_android) and is deliberately not here. Teem is
// shelved and has no CI job.
const NICHE_ANDROID_APPS = {
    HABITS: {
        brand: 'habits',
        brandVariation: 'HABITS',
        displayName: 'Friends with Habits',
        applicationId: 'com.therr.habits',
        easProfile: 'habits-internal',
        // `eas` resolves the project from TherrMobile/app.json in the working tree, so on a
        // checkout of another brand every EAS query silently answers for the wrong app.
        easProjectId: '59e59c96-e58a-4b93-bed5-d20ccdf395c2',
        ciJob: 'eas_build_habits_android',
        // The OU on the Friends with Habits upload key. Checked on the built AAB so a build
        // that fell back to another brand's key (the signingConfig prefix is chosen from
        // applicationId) is caught before Play rejects it.
        uploadCertOu: 'Friends with Habits',
        uploadKeyPropertyPrefix: 'HABITS',
    },
};

// EAS build statuses (as `eas build:list --json` reports them).
const EAS_ACTIVE = ['NEW', 'IN_QUEUE', 'IN_PROGRESS', 'PENDING_CANCEL'];
const EAS_FAILED = ['ERRORED', 'CANCELED'];
// Statuses `eas build:cancel` can still stop before the build finishes and auto-submits.
const EAS_CANCELLABLE = ['NEW', 'IN_QUEUE', 'IN_PROGRESS'];

// A tag per locally uploaded versionCode, pushed to origin. EAS keeps its own record of
// the builds it made; this is the record for the ones it didn't.
const ledgerTagName = (app, versionCode) => `${app.brand}-android-vc${versionCode}`;
const LEDGER_TAG_RE = /-android-vc(\d+)$/;

const parseGradleVersion = (gradleText) => {
    const code = /^\s*versionCode\s+(\d+)\s*$/m.exec(gradleText || '');
    const name = /^\s*versionName\s+"([^"]+)"\s*$/m.exec(gradleText || '');
    const appId = /^\s*applicationId\s+"([^"]+)"\s*$/m.exec(gradleText || '');
    return {
        versionCode: code ? Number(code[1]) : null,
        versionName: name ? name[1] : null,
        applicationId: appId ? appId[1] : null,
    };
};

// Numeric dotted compare ("1.12.0" > "1.9.3"). Non-numeric segments compare as 0, which
// is fine for the X.Y.Z names this repo uses.
const compareVersionNames = (a, b) => {
    const pa = String(a).split('.').map((n) => parseInt(n, 10) || 0);
    const pb = String(b).split('.').map((n) => parseInt(n, 10) || 0);
    for (let i = 0; i < Math.max(pa.length, pb.length); i += 1) {
        const d = (pa[i] || 0) - (pb[i] || 0);
        if (d !== 0) return d > 0 ? 1 : -1;
    }
    return 0;
};

// Is the candidate on niche/<TAG>-general a new release?
//
// candidate:     { versionCode, versionName } from build.gradle at the general tip
// mainTip:       { versionCode, versionName } from build.gradle at origin/niche/<TAG>-main
// mainHistory:   [{ versionCode, applicationId }] from build.gradle along main's first-parent
//                history. Only entries with the candidate's applicationId count: the niche
//                branch was forked from Therr's, so its older history carries Therr's
//                versionCodes (445+), which are a different Play app's and say nothing here.
// easBuilds:     [{ appBuildVersion, status }] for the app's EAS project
// ledgerTags:    versionCodes with a pushed ledger tag (local uploads)
// alreadyMerged: the general tip is already an ancestor of origin/niche/<TAG>-main
//
// status:
//   NEW              — not merged yet and the versionCode is above everything seen
//   MERGED_PENDING   — merged already, and no record of an upload yet (go watch CI)
//   ALREADY_RELEASED — merged and an EAS build or ledger tag already covers it
//   STALE            — not merged, but the versionCode/versionName wasn't bumped
const assessVersion = ({
    candidate, mainTip, mainHistory = [], easBuilds = [], ledgerTags = [], alreadyMerged,
    allowSameVersionName = false,
}) => {
    const blockers = [];
    const warnings = [];
    const vc = candidate.versionCode;

    if (!Number.isInteger(vc) || !candidate.versionName) {
        return { status: 'STALE', blockers: ['could not read versionCode/versionName from build.gradle'], warnings };
    }

    const liveEas = easBuilds.filter((b) => !EAS_FAILED.includes(b.status));
    const uploaded = new Set([
        ...liveEas.map((b) => Number(b.appBuildVersion)),
        ...ledgerTags.map(Number),
    ]);

    if (alreadyMerged) {
        if (uploaded.has(vc)) {
            return { status: 'ALREADY_RELEASED', blockers, warnings };
        }
        return { status: 'MERGED_PENDING', blockers, warnings };
    }

    const released = mainHistory
        .filter((h) => !candidate.applicationId || h.applicationId === candidate.applicationId)
        .map((h) => h.versionCode);
    const seen = [...released, ...uploaded].filter(Number.isInteger);
    const highest = seen.length ? Math.max(...seen) : null;
    if (highest !== null && vc <= highest) {
        blockers.push(`versionCode ${vc} is not new — ${highest} has already been released or built. `
            + `Bump versionCode in TherrMobile/android/app/build.gradle to at least ${highest + 1}.`);
    }

    if (mainTip && mainTip.versionName) {
        const cmp = compareVersionNames(candidate.versionName, mainTip.versionName);
        if (cmp < 0) {
            blockers.push(`versionName ${candidate.versionName} is lower than the released ${mainTip.versionName}.`);
        } else if (cmp === 0) {
            const msg = `versionName ${candidate.versionName} is unchanged from the last release — users can't tell `
                + 'the builds apart in a bug report.';
            if (allowSameVersionName) warnings.push(msg); else blockers.push(`${msg} Bump it, or pass --allow-same-version-name.`);
        }
    }

    return { status: blockers.length ? 'STALE' : 'NEW', blockers, warnings };
};

// Which job a CircleCI commit status links to. The links used to end in the job number, which is
// what the API that serves the step logs takes. Since December 2026 they name the workflow and the
// job by UUID, and the job number has to be looked up in the workflow.
const parseCircleJobUrl = (url) => {
    const link = String(url || '').replace(/[?#].*$/, '').replace(/\/$/, '');
    const byId = /\/workflow\/([0-9a-f-]{36})\/job\/([0-9a-f-]{36})$/i.exec(link);
    if (byId) return { workflowId: byId[1], jobId: byId[2] };
    const byNumber = /\/(\d+)$/.exec(link);
    return byNumber ? { jobNumber: Number(byNumber[1]) } : null;
};

// The CircleCI job's failure log, reduced to why it failed.
const classifyCiFailure = (log) => {
    const text = String(log || '');
    if (!text.trim()) {
        return { reason: 'ci-failed', detail: "CI job failed and its log couldn't be read — open the job before building locally" };
    }
    if (/used its Android builds from the Free plan|Upgrade your plan for more builds/i.test(text)) {
        const reset = /reset in [^(]*\(on ([^)]+)\)/i.exec(text);
        return { reason: 'eas-quota', detail: `EAS free-plan Android build quota is spent${reset ? ` (resets ${reset[1]})` : ''}` };
    }
    if (/EXPO_TOKEN|not logged in|Unauthorized/i.test(text)) {
        return { reason: 'eas-auth', detail: 'EAS rejected the CI credentials (EXPO_TOKEN)' };
    }
    return { reason: 'ci-failed', detail: 'CI job failed for a reason other than EAS quota — read the log before building locally' };
};

// Given what CI and EAS say about a release merge, who is uploading this versionCode?
//
// ciState:   GitHub commit-status state for `ci/circleci: <job>` — null (not reported
//            yet), 'pending', 'success', 'failure' or 'error'
// easBuilds: EAS builds for this merge commit (or this versionCode)
// ciLog:     the failed step's output, when ciState is failure/error
// ledgerTag: a ledger tag for this versionCode already exists
// preferLocal: the user would rather build and upload from this machine than wait on EAS
//
// decision:
//   WAIT          — nothing decided yet; poll again
//   EAS_HANDLING  — an EAS build exists and is running; it will auto-submit
//   EAS_DONE      — an EAS build finished; it auto-submitted to Play
//   LOCAL_DONE    — a ledger tag says this was already uploaded locally
//   CANCEL_EAS    — (preferLocal) cancel `builds`, then poll again
//   LOCAL_NEEDED  — nothing is going to upload this versionCode; build and submit locally
//
// An EAS build that exists always wins over the CI job's state: the job only starts the
// build (`--no-wait`, #3440) and goes green before EAS has built anything, and older
// jobs could be killed by their no-output timeout after the build was registered. Either
// way the build (and its auto-submit) carries on server-side regardless.
const decideReleasePath = ({
    ciState, easBuilds = [], ciLog = '', ledgerTag = false, preferLocal = false,
}) => {
    if (ledgerTag) return { decision: 'LOCAL_DONE', reason: 'ledger-tag' };

    // Preferring local doesn't skip EAS, it cancels it: CI starts an EAS build on every
    // release merge whether or not anyone waits for it, and its auto-submit would race the
    // local upload. EAS registers that submission at build creation but only fires it on a
    // successful build, so a CANCELED build never reaches Play.
    if (preferLocal) {
        const finished = easBuilds.find((b) => b.status === 'FINISHED');
        if (finished) return { decision: 'EAS_DONE', reason: 'eas-build-finished', build: finished };
        const cancellable = easBuilds.filter((b) => EAS_CANCELLABLE.includes(b.status));
        if (cancellable.length) {
            return {
                decision: 'CANCEL_EAS', reason: 'local-preferred', build: cancellable[0], builds: cancellable,
            };
        }
        const pending = easBuilds.find((b) => b.status === 'PENDING_CANCEL');
        if (pending) return { decision: 'WAIT', reason: 'eas-cancel-pending', build: pending };
        // Hand over only once the CI job has stopped too: while it runs it could still
        // register another build. With no EAS build yet, fall through — the build has to
        // exist before it can be cancelled, and a quota or CI failure means there won't be one.
        const canceled = easBuilds.find((b) => b.status === 'CANCELED');
        if (canceled && ciState && ciState !== 'pending') {
            return {
                decision: 'LOCAL_NEEDED',
                reason: 'local-preferred',
                detail: 'the EAS build was canceled so this machine can build and upload instead',
                build: canceled,
            };
        }
        if (canceled) return { decision: 'WAIT', reason: 'ci-still-running', build: canceled };
    }

    const active = easBuilds.find((b) => EAS_ACTIVE.includes(b.status));
    if (active) return { decision: 'EAS_HANDLING', reason: 'eas-build-active', build: active };
    const finished = easBuilds.find((b) => b.status === 'FINISHED');
    if (finished) return { decision: 'EAS_DONE', reason: 'eas-build-finished', build: finished };

    // The CI job runs `eas build --no-wait` (#3440), so it goes green as soon as EAS
    // accepts the build. A build that fails afterwards leaves a green job behind it,
    // so a failed EAS build is checked whatever the CI state.
    const failedEas = easBuilds.find((b) => EAS_FAILED.includes(b.status));
    if (failedEas && ciState && ciState !== 'pending') {
        return {
            decision: 'LOCAL_NEEDED',
            reason: `eas-build-${failedEas.status.toLowerCase()}`,
            detail: 'the EAS build itself failed — read its log before building locally, it may fail the same way',
            build: failedEas,
        };
    }

    if (ciState === 'failure' || ciState === 'error') {
        return { decision: 'LOCAL_NEEDED', ...classifyCiFailure(ciLog) };
    }

    if (ciState === 'success') {
        // The job's first step halts (green, no build) when HEAD^1..HEAD didn't touch
        // TherrMobile/ or therr-public-library/. A release merge carries a versionCode bump,
        // so this means the merge wasn't what we thought it was.
        return {
            decision: 'LOCAL_NEEDED',
            reason: 'ci-skipped',
            detail: 'CI went green without starting an EAS build — it judged the merge to have no mobile changes',
        };
    }

    return { decision: 'WAIT', reason: ciState ? `ci-${ciState}` : 'ci-not-reported' };
};

/**
 * Problems with a merged release AndroidManifest.xml that Play only reports after the upload.
 *
 * Play reads the Billing library version from the `com.google.android.play.billingclient.version`
 * meta-data that the Billing AAR merges into the manifest. With the BILLING permission declared
 * (TherrMobile declares it explicitly) and that meta-data missing, Play calls the app's billing
 * "AIDL" and blocks the release. That is what a build without react-native-iap linked looks
 * like: Friends with Habits vc85 was built locally from a stale autolinking cache that predated
 * react-native-iap reaching node_modules, so the Billing library never made it into the AAB.
 *
 * Returns a list of human-readable problems; empty means the manifest is fine.
 */
const manifestProblems = (manifest) => {
    const problems = [];
    const declaresBilling = /android:name="com\.android\.vending\.BILLING"/.test(manifest);
    const billingVersion = /android:name="com\.google\.android\.play\.billingclient\.version"\s+android:value="([^"]+)"/
        .exec(manifest)?.[1];
    if (declaresBilling && !billingVersion) {
        problems.push('declares com.android.vending.BILLING but has no Play Billing Library in it (no '
            + 'com.google.android.play.billingclient.version meta-data) — Play reads that as AIDL billing and rejects the release. '
            + 'react-native-iap was not linked into the build');
    }
    return problems;
};

/**
 * Before an upload: may this machine submit `versionCode`, given its ledger tag?
 *
 * The ledger tag is the only record that a versionCode went to Play from a machine rather
 * than from EAS. A tag that exists only locally is what a submit leaves behind when its tag
 * push failed (#2994): Play already has the build, so a second submit would upload the same
 * versionCode again, and Play rejects it. The fix there is to push the tag, not re-submit.
 *
 * @param {object} p
 * @param {string} p.tag - the ledger tag name
 * @param {boolean} p.onOrigin - the tag is on origin
 * @param {string|null} p.localCommit - the commit the local tag points at, or null
 * @returns {{ ok: boolean, reason?: string, message?: string }}
 */
const ledgerTagPreflight = ({ tag, onOrigin, localCommit }) => {
    if (onOrigin) {
        return { ok: false, reason: 'uploaded', message: `tag ${tag} exists — this versionCode was already uploaded locally` };
    }
    if (localCommit) {
        return {
            ok: false,
            reason: 'local-only',
            message: `tag ${tag} exists locally but not on origin — an earlier submit uploaded this versionCode and then failed `
                + `to push its ledger tag. Don't submit again; push the tag: git push --no-verify origin refs/tags/${tag}`,
        };
    }
    return { ok: true };
};

/**
 * After a successful upload: create the ledger tag, reuse one already at this commit, or
 * leave a conflicting tag alone and warn. Never throw: Play already has the build (#2994).
 *
 * @param {object} p
 * @param {string|null} p.localCommit - the commit an existing local tag points at, or null
 * @param {string} p.sha - the merge commit that was built and uploaded
 * @returns {'create'|'reuse'|'conflict'}
 */
const ledgerTagAfterSubmit = ({ localCommit, sha }) => {
    if (!localCommit) return 'create';
    return localCommit === sha ? 'reuse' : 'conflict';
};

module.exports = {
    NICHE_ANDROID_APPS,
    EAS_ACTIVE,
    EAS_FAILED,
    EAS_CANCELLABLE,
    LEDGER_TAG_RE,
    ledgerTagName,
    parseGradleVersion,
    compareVersionNames,
    assessVersion,
    parseCircleJobUrl,
    classifyCiFailure,
    decideReleasePath,
    manifestProblems,
    ledgerTagPreflight,
    ledgerTagAfterSubmit,
};
