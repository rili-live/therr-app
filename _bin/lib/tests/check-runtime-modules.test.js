// Tests for the check that a server bundle's external modules exist in the runtime image.
//
// The case it exists for: `semver` and `reselect` sat at the root of node_modules only
// because dev tooling hoisted them there, while every server bundle required them. Builds,
// type checks and tests all passed on the full install; the production-only image would
// have crashed on boot in all eight containers.

const assert = require('assert');
const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const SCRIPT = path.resolve(__dirname, '..', 'check-runtime-modules.js');
const { findRequiredModules } = require(SCRIPT); // eslint-disable-line import/no-dynamic-require

const withBundle = (source, fn) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'runtime-modules-'));
    fs.mkdirSync(path.join(dir, 'node_modules', 'installed'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'node_modules', 'installed', 'index.js'), '');
    fs.writeFileSync(path.join(dir, 'server.js'), source);
    try {
        return fn(spawnSync('node', [SCRIPT, path.join(dir, 'server.js')], { encoding: 'utf8' }));
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
};

// Minified and development output both count; builtins, relative paths and duplicates do not.
assert.deepStrictEqual(findRequiredModules([
    '1(e){"use strict";e.exports=require("express")}',
    'module.exports = require("moment/locale/es");',
    'e.exports=require("express")',
    'e.exports=require("fs")',
    'e.exports=require("node:http")',
    'e.exports=require("./local")',
].join('\n')), ['express', 'moment/locale/es']);

// @aws-sdk quotes a require() inside an error message. That is text, not a dependency.
assert.deepStrictEqual(findRequiredModules('"register the package by calling [require("@aws-sdk/signature-v4-crt");]"'), []);

withBundle('e.exports=require("installed")', (result) => {
    assert.strictEqual(result.status, 0, result.stderr);
});

withBundle('e.exports=require("installed");e.exports=require("dev-only")', (result) => {
    assert.strictEqual(result.status, 1, 'A module the image lacks must fail the build');
    assert.match(result.stderr, /not installed in the runtime image: dev-only\n/);
});

// Nothing found means the pattern no longer matches webpack's output. Must not read as a pass.
withBundle('console.log("no externals")', (result) => {
    assert.strictEqual(result.status, 1);
    assert.match(result.stderr, /nothing was checked/);
});

console.log('check-runtime-modules: all tests passed');
