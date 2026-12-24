// Tests for the gateway route check, against real throwaway repos.
//
// What has to hold: a route the app calls that production lacks is always reported, also when
// one of production's `:param` routes would swallow it; a request only the websites make is not;
// and anything the script can't read is named instead of passing quietly.

const assert = require('assert');
const { execFileSync, spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { check, format, parseArgs } = require('../index');

const tests = [];
const test = (name, fn) => tests.push({ name, fn });

const ENTRY = `import express from 'express';
import usersRouter from '../services/users/router';
import mapsRouter from '../services/maps/router';
const router = express.Router();
router.use(genericRateLimiter);
router.use('/users-service', limiter(), usersRouter);
router.use('/maps-service', limiter(), mapsRouter);
export default router;
`;
const usersRouter = (routes) => `import express from 'express';
const usersRouter = express.Router();
${routes}
export default usersRouter;
`;
const MAPS_ROUTER = `import express from 'express';
const mapsRouter = express.Router();
mapsRouter.post('/moments/search', handler);
mapsRouter.post('/spaces/search', handler);
mapsRouter.get('/files/*', handler);
mapsRouter.use('/place', limiter, createProxyMiddleware({ target: 'https://example.com' }));
export default mapsRouter;
`;

const write = (root, files) => Object.entries(files).forEach(([file, text]) => {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), text);
});

/** A repo whose `production` branch has `live` routes, and whose working tree has `own` routes. */
const setup = ({
    live, own, app, library = '',
}) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gateway-routes-'));
    const git = (...args) => execFileSync('git', [
        '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args,
    ], { cwd: root, stdio: 'pipe' });
    git('init', '-q', '-b', 'production');
    write(root, {
        'therr-api-gateway/src/routes/index.ts': ENTRY,
        'therr-api-gateway/src/services/maps/router.ts': MAPS_ROUTER,
        'therr-api-gateway/src/services/users/router.ts': usersRouter(live),
    });
    git('add', '.');
    git('commit', '-q', '-m', 'production');
    write(root, {
        'therr-api-gateway/src/services/users/router.ts': usersRouter(own),
        'TherrMobile/main/app.ts': app,
        'therr-public-library/therr-react/src/services/Service.ts': library,
    });
    return { root, run: () => check({ root, server: 'production' }), git };
};

const paths = (items) => items.map((item) => `${item.method} ${item.path}`);
const PACT = "usersRouter.get('/pacts/:id', handler);";

test('a route only this checkout has is missing, and says where it was added', () => {
    const { run } = setup({
        live: PACT,
        own: `${PACT}\nusersRouter.post('/pacts/:id/members', handler);`,
        app: "axios({ method: 'post', url: `/users-service/pacts/${id}/members` });\naxios.get(`/users-service/pacts/${id}`);",
    });
    const result = run();
    assert.deepStrictEqual(paths(result.missing), ['POST /users-service/pacts/{…}/members']);
    assert.strictEqual(result.missing[0].gatewayRoute, 'therr-api-gateway/src/services/users/router.ts:4');
    assert.strictEqual(result.checked, 2);
    assert.match(format(result), /Deploy the backend first/);
});

test('the same path with another method is missing', () => {
    const { run } = setup({
        live: PACT,
        own: `${PACT}\nusersRouter.delete('/pacts/:id', handler);`,
        app: "axios({ method: 'delete', url: `/users-service/pacts/${id}` });",
    });
    assert.deepStrictEqual(paths(run().missing), ['DELETE /users-service/pacts/{…}']);
});

test("a fixed word that production's :param route would swallow is missing", () => {
    const { run } = setup({
        live: PACT,
        own: `usersRouter.get('/pacts/open', handler);\n${PACT}`,
        app: "axios({ method: 'get', url: '/users-service/pacts/open' });",
    });
    const result = run();
    assert.deepStrictEqual(paths(result.missing), ['GET /users-service/pacts/open']);
    assert.strictEqual(result.missing[0].productionAnswersWith, 'GET /users-service/pacts/:id');
});

test('an id that would have to equal a fixed word in production is missing', () => {
    const { run } = setup({
        live: "usersRouter.get('/checkins/pact/:pactId', handler);\nusersRouter.get('/pacts/search/proofs', handler);",
        own: "usersRouter.get('/checkins/:id/proofs', handler);\nusersRouter.get('/pacts/:id/proofs', handler);",
        app: 'axios.get(`/users-service/checkins/${id}/proofs`);\naxios.get(`/users-service/pacts/${id}/proofs`);',
    });
    assert.deepStrictEqual(
        paths(run().missing),
        ['GET /users-service/checkins/{…}/proofs', 'GET /users-service/pacts/{…}/proofs'],
    );
});

test('a request neither gateway serves is reported apart, since a deploy will not fix it', () => {
    const { run } = setup({
        live: PACT, own: PACT, app: "axios({ method: 'get', url: '/users-service/typo' });",
    });
    const result = run();
    assert.deepStrictEqual(paths(result.missing), []);
    assert.deepStrictEqual(paths(result.nowhere), ['GET /users-service/typo']);
});

test('query strings, variables, ternaries and typed segments resolve to their paths', () => {
    const { run } = setup({
        live: PACT,
        own: PACT,
        app: `type Area = 'moments' | 'spaces';
const search = (area: Area, queryString) => axios({ method: 'post', url: \`/maps-service/\${area}/search\${queryString}\` });
const load = (id, full) => {
    let url = \`/users-service/pacts/\${id}\${full ? '?full=true' : ''}\`;
    url = \`\${url}&x=1\`;
    return axios({ method: 'get', url });
};
const upload = { url: \`\${getConfig().base}/maps-service/spaces/search\` };
const place = () => axios.get('/maps-service/place/details/json?' + args);
const file = () => axios.get('/maps-service/files/a/b.png');`,
    });
    const result = run();
    assert.deepStrictEqual([...result.missing, ...result.nowhere, ...result.unreadableCalls, ...result.unreadableRoutes], []);
    assert.strictEqual(result.checked, 6);
});

test('library requests the app never reaches are left out, also through an action', () => {
    const { run } = setup({
        live: PACT,
        own: PACT,
        app: 'dispatch(Actions.loadUsed());',
        library: `class Service {
    used = () => axios({ method: 'get', url: '/users-service/used' });
    webOnly = () => axios({ method: 'get', url: '/users-service/web-only' });
}
const Actions = { loadUsed: () => service.used(), loadWebOnly: () => service.webOnly() };`,
    });
    const result = run();
    assert.deepStrictEqual(paths(result.nowhere), ['GET /users-service/used']);
    assert.strictEqual(result.unusedByApp, 1);
});

test('a URL or route it cannot read is named, not passed', () => {
    const { run } = setup({
        live: PACT,
        own: `${PACT}\nusersRouter.get(/^\\/odd/, handler);`,
        app: 'axios({ method: \'get\', url: buildUrl(id) });\naxios.get(`/users-service/pacts/${id}`);',
    });
    const result = run();
    assert.deepStrictEqual(result.unreadableCalls, ['TherrMobile/main/app.ts:1']);
    assert.deepStrictEqual(result.unreadableRoutes, ['therr-api-gateway/src/services/users/router.ts:4']);
    assert.match(format(result), /Check by hand/);
});

test('--client reads the ref, not the working tree', () => {
    const { root, git } = setup({ live: PACT, own: PACT, app: 'axios.get(`/users-service/pacts/${id}`);' });
    git('checkout', '-q', '-b', 'release');
    git('add', '.');
    git('commit', '-q', '-m', 'release');
    write(root, { 'TherrMobile/main/app.ts': "axios.get('/users-service/typo');" });
    assert.strictEqual(check({ root, client: 'release', server: 'production' }).nowhere.length, 0);
    assert.strictEqual(check({ root, server: 'production' }).nowhere.length, 1);
});

test('an unknown ref or an app with no requests is an error, never a pass', () => {
    const { root } = setup({ live: PACT, own: PACT, app: 'export default 1;' });
    assert.throws(() => check({ root, server: 'nope' }), /unknown ref "nope"/);
    assert.throws(() => check({ root, server: 'production' }), /found no requests/);
    assert.throws(() => parseArgs(['--sever=x']), /unknown argument/);
    const cli = spawnSync('node', [path.resolve(__dirname, '..', 'index.js'), '--server=nope']);
    assert.strictEqual(cli.status, 2);
});

let failed = 0;
tests.forEach(({ name, fn }) => {
    try {
        fn();
        console.log(`  ✓ ${name}`);
    } catch (err) {
        failed += 1;
        console.log(`  ✗ ${name}\n${err.stack}`);
    }
});
console.log(`gateway-routes: ${tests.length - failed}/${tests.length} passed`);
process.exit(failed ? 1 : 0);
