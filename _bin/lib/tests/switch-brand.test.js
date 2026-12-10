// Tests for how switch-brand.sh places the iOS Firebase plist.
//
// The bug these were written for: the script copied the plist to ios/TherrMobile/, a
// directory that does not exist and that Xcode never reads. With a plist in the vault the
// copy failed after brandConfig.ts had already been rewritten; with the directory created
// by hand, the build silently kept the previous brand's Firebase app.
//
// Each case runs the real script in a throwaway repo. pgrep and pkill are stubbed so a
// developer's running Metro is left alone, and TMPDIR points into the throwaway directory
// so their Metro caches are too.

const assert = require('assert');
const { execFileSync, spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const REPO_ROOT = path.resolve(__dirname, '..', '..', '..');
const THERR_ID = 'com.therr.mobile.Therr';
const HABITS_ID = 'com.example.habits';

const plist = (bundleId) => `<plist version="1.0">
<dict>
\t<key>API_KEY</key>
\t<string>fake</string>
\t<key>BUNDLE_ID</key>
\t<string>${bundleId}</string>
\t<key>PROJECT_ID</key>
\t<string>fake</string>
</dict>
</plist>
`;

const pbxproj = (bundleId) => `
\t\t\t\tPRODUCT_BUNDLE_IDENTIFIER = "org.reactjs.native.example.$(PRODUCT_NAME:rfc1034identifier)";
\t\t\t\tPRODUCT_BUNDLE_IDENTIFIER = ${bundleId};
`;

// vault/active: the BUNDLE_ID in that plist, or undefined for no file.
const run = ({
    brand, branch, projectId, vault, active,
}) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'switch-brand-'));
    const write = (file, content, mode) => {
        const full = path.join(root, file);
        fs.mkdirSync(path.dirname(full), { recursive: true });
        fs.writeFileSync(full, content, { mode });
    };
    const activePath = path.join(root, 'TherrMobile/ios/GoogleService-Info.plist');
    const brandConfigPath = 'TherrMobile/main/config/brandConfig.ts';

    try {
        for (const file of ['_bin/switch-brand.sh', '_bin/lib/colorize.sh']) {
            write(file, fs.readFileSync(path.join(REPO_ROOT, file)), 0o755);
        }
        // Already on the target brand, so the macOS-only `sed -i ''` rewrite is not reached.
        write(brandConfigPath, `export const CURRENT_BRAND_VARIATION = BrandVariations.${brand.toUpperCase()};\n`);
        write('TherrMobile/ios/Therr.xcodeproj/project.pbxproj', pbxproj(projectId));
        if (vault) write(`_bin/firebase/${brand}/GoogleService-Info.plist`, plist(vault));
        if (active) write('TherrMobile/ios/GoogleService-Info.plist', plist(active));
        write('stubs/pgrep', '#!/bin/sh\nexit 1\n', 0o755);
        write('stubs/pkill', '#!/bin/sh\nexit 1\n', 0o755);
        fs.mkdirSync(path.join(root, 'tmp'));

        const git = (...args) => execFileSync('git', args, { cwd: root });
        git('init', '-q', '-b', branch);
        git('-c', 'user.email=test@example.com', '-c', 'user.name=Test', 'commit', '-q', '--allow-empty', '-m', 'base');

        const result = spawnSync('bash', ['_bin/switch-brand.sh', brand], {
            cwd: root,
            encoding: 'utf8',
            env: { ...process.env, PATH: `${root}/stubs:${process.env.PATH}`, TMPDIR: `${root}/tmp/` },
        });

        return {
            status: result.status,
            output: `${result.stdout}${result.stderr}`,
            active: fs.existsSync(activePath) ? fs.readFileSync(activePath, 'utf8') : undefined,
        };
    } finally {
        fs.rmSync(root, { recursive: true, force: true });
    }
};

const therr = { brand: 'therr', branch: 'general', projectId: THERR_ID };
const habits = { brand: 'habits', branch: 'niche/HABITS-general', projectId: HABITS_ID };

// The vault plist replaces the previous brand's, at the path Xcode reads.
for (const [target, previous] of [[therr, HABITS_ID], [habits, THERR_ID]]) {
    const result = run({ ...target, vault: target.projectId, active: previous });
    assert.strictEqual(result.status, 0, result.output);
    assert.strictEqual(result.active, plist(target.projectId));
    assert.match(result.output, new RegExp(`npm run ios:${target.brand}`));
}

// A wrong export on the brand's own branch stops the switch and leaves the active plist alone.
{
    const result = run({ ...therr, vault: HABITS_ID, active: THERR_ID });
    assert.strictEqual(result.status, 1, result.output);
    assert.strictEqual(result.active, plist(THERR_ID));
    assert.match(result.output, /has BUNDLE_ID \[com\.example\.habits\]/);
    assert.doesNotMatch(result.output, /brandConfig\.ts/, 'must stop before touching brandConfig.ts');
}

// A plist with no readable BUNDLE_ID is a mismatch too, not a pass.
assert.strictEqual(run({ ...therr, vault: ' ', active: THERR_ID }).status, 1);

// On another brand's branch the switch still works for Android, but the plist is not copied.
{
    const result = run({
        ...habits, branch: 'general', projectId: THERR_ID, vault: HABITS_ID, active: THERR_ID,
    });
    assert.strictEqual(result.status, 0, result.output);
    assert.strictEqual(result.active, plist(THERR_ID));
    assert.match(result.output, /Not copying the habits iOS plist/);
}

// No vault plist: never fatal, but a stale plist from another brand is called out.
{
    const matching = run({ ...therr, active: THERR_ID });
    assert.strictEqual(matching.status, 0, matching.output);
    assert.match(matching.output, /matches the Xcode project/);

    const stale = run({ ...habits, active: THERR_ID });
    assert.strictEqual(stale.status, 0, stale.output);
    assert.match(stale.output, /Do not build iOS until it is replaced/);

    const missing = run({ ...habits });
    assert.strictEqual(missing.status, 0, missing.output);
    assert.match(missing.output, /iOS builds will fail until/);
}

console.log('switch-brand: all assertions passed');
