// Fails an image build when a bundled server requires a package the image does not have.
//
// webpack externalises every package in the root node_modules, so a server bundle still
// `require`s express, knex and the rest at runtime. The runtime image installs the root
// `dependencies` only. A package that is used by a server but listed under
// `devDependencies` therefore builds, type-checks and passes its tests (those run on the
// full install), and then crashes the container on boot with MODULE_NOT_FOUND. This turns
// that into a failed build that names the package.
//
// Usage: node check-runtime-modules.js <bundle.js> [<bundle.js>...]

const fs = require('fs');
const { createRequire, isBuiltin } = require('module');
const path = require('path');

// The exact shape webpack emits for an external: `module.exports = require("express")`,
// minified to `e.exports=require("express")`. Matching any `require("…")` would also hit
// the ones quoted inside bundled error messages, which @aws-sdk has.
const REQUIRE_PATTERN = /\.exports\s*=\s*require\((["'])([^"'./\\][^"'\\]*)\1\)/g;

const findRequiredModules = (source) => [...new Set([...source.matchAll(REQUIRE_PATTERN)].map((match) => match[2]))]
    .filter((id) => !isBuiltin(id))
    .sort();

const findMissingModules = (bundlePath) => {
    const requireFromBundle = createRequire(path.resolve(bundlePath));
    const required = findRequiredModules(fs.readFileSync(bundlePath, 'utf8'));
    const missing = required.filter((id) => {
        try {
            requireFromBundle.resolve(id);
            return false;
        } catch (err) {
            return true;
        }
    });

    return { required, missing };
};

const main = (bundlePaths) => {
    if (!bundlePaths.length) {
        console.error('Usage: node check-runtime-modules.js <bundle.js> [<bundle.js>...]');
        return 1;
    }

    let failed = false;
    bundlePaths.forEach((bundlePath) => {
        const { required, missing } = findMissingModules(bundlePath);
        if (!required.length) {
            // Every server here requires at least express. Finding nothing means the
            // pattern stopped matching webpack's output, not that there is nothing to check.
            console.error(`${bundlePath}: found no external modules, so nothing was checked.`);
            failed = true;
        } else if (missing.length) {
            console.error(`${bundlePath}: not installed in the runtime image: ${missing.join(', ')}`);
            console.error('  Move each one from devDependencies to dependencies in the root package.json.');
            failed = true;
        } else {
            console.log(`${bundlePath}: all ${required.length} external modules resolve.`);
        }
    });

    return failed ? 1 : 0;
};

module.exports = { findMissingModules, findRequiredModules };

if (require.main === module) {
    process.exit(main(process.argv.slice(2)));
}
