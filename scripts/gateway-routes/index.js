#!/usr/bin/env node
/* eslint-disable no-console */
/**
 * Does production's gateway have every route this version of the mobile app calls?
 *
 * The app ships from `niche/<TAG>-main` (or `general`) and the gateway ships from
 * `general → stage → main`, on separate pipelines. The gateway names every route it proxies,
 * so an app released first gets a 404 for anything not on `main` yet, and no build, test or
 * type check notices. Phones keep that build until people update.
 *
 * It compares three things, all read from git or the working tree without running any code:
 *   - the requests the app makes: `TherrMobile/main` and the `therr-react` services it uses
 *   - the gateway in the same checkout, which says which route each request is meant to reach
 *   - the gateway on `origin/main`, which stands in for production
 *
 * Usage:
 *   npm run gateway-routes:check
 *   node scripts/gateway-routes/index.js [--client=<ref>] [--server=<ref>] [--json] [--verbose]
 *
 *   --client   ref of the app being released. Default: the working tree.
 *   --server   ref of the gateway it will talk to. Default: origin/main. Fetch it first.
 *
 * Exit codes:
 *   0 — production has every route found
 *   1 — at least one route is missing in production, or missing everywhere
 *   2 — could not run (unknown ref, missing file, dependencies not installed)
 *
 * What it can't see: response fields and request bodies, whether the service behind the
 * gateway has the handler, and whether `main` has finished deploying.
 */

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

let ts;
try {
    // eslint-disable-next-line global-require
    ts = require('typescript');
} catch (err) {
    console.error('✖ typescript is not installed. Run npm install at the repo root first.');
    process.exit(2);
}

const REPO_ROOT = path.resolve(__dirname, '..', '..');
const APP_DIR = 'TherrMobile/main';
const LIBRARY_DIR = 'therr-public-library/therr-react/src';
const GATEWAY_DIR = 'therr-api-gateway/src';
const GATEWAY_ENTRY = 'therr-api-gateway/src/routes/index.ts';
const HTTP_METHODS = ['get', 'post', 'put', 'patch', 'delete'];
const PRODUCTION_API = /^https:\/\/api\.therr\.com\/v1(?=\/)/;

// Stands for a value only known at run time, inside an otherwise literal path.
const UNKNOWN = '\u0000';
const MAX_VARIANTS = 24;

class UsageError extends Error {}

/* ------------------------------------------------------------------ reading */

const isSource = (file) => /\.tsx?$/.test(file)
    && !file.endsWith('.d.ts')
    && !/(^|\/)(__tests__|__mocks__)\//.test(file)
    && !/\.test\.tsx?$/.test(file);

const git = (root, args, input) => {
    const result = spawnSync('git', args, { cwd: root, input, maxBuffer: 1024 * 1024 * 512 });
    if (result.status !== 0) {
        const detail = result.error ? result.error.message : String(result.stderr).trim();
        throw new UsageError(`git ${args[0]} failed: ${detail}`);
    }
    return result.stdout;
};

const listWorkingTree = (root, dir) => {
    const absolute = path.join(root, dir);
    if (!fs.existsSync(absolute)) {
        return [];
    }
    return fs.readdirSync(absolute, { withFileTypes: true }).flatMap((entry) => {
        const relative = `${dir}/${entry.name}`;
        return entry.isDirectory() ? listWorkingTree(root, relative) : [relative];
    });
};

/** Map of path → text for every source file under `dirs`, at `ref` or in the working tree. */
const readSources = (root, ref, dirs) => {
    const files = new Map();
    if (!ref) {
        dirs.flatMap((dir) => listWorkingTree(root, dir)).filter(isSource)
            .forEach((file) => files.set(file, fs.readFileSync(path.join(root, file), 'utf8')));
        return files;
    }

    if (spawnSync('git', ['rev-parse', '--verify', '--quiet', '--end-of-options', `${ref}^{commit}`], { cwd: root }).status !== 0) {
        throw new UsageError(`unknown ref "${ref}". Fetch it first, e.g. git fetch origin ${ref.replace(/^origin\//, '')}`);
    }
    const names = git(root, ['ls-tree', '-r', '-z', '--name-only', ref, '--', ...dirs])
        .toString('utf8').split('\0').filter((name) => name && isSource(name));
    if (!names.length) {
        return files;
    }
    const output = git(root, ['cat-file', '--batch'], names.map((name) => `${ref}:${name}\n`).join(''));
    let offset = 0;
    names.forEach((name) => {
        const headerEnd = output.indexOf(10, offset);
        const size = Number(output.toString('utf8', offset, headerEnd).split(' ')[2]);
        files.set(name, output.toString('utf8', headerEnd + 1, headerEnd + 1 + size));
        offset = headerEnd + 1 + size + 1;
    });
    return files;
};

const parse = (file, text) => ts.createSourceFile(
    file,
    text,
    ts.ScriptTarget.Latest,
    true,
    file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
);

const walk = (node, visit) => {
    visit(node);
    ts.forEachChild(node, (child) => walk(child, visit));
};

const lineOf = (source, node) => source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;

const nameOf = (node) => (node && (ts.isIdentifier(node) || ts.isStringLiteral(node)) ? node.text : null);

/* ------------------------------------------------------------------ gateway */

const splitPath = (value) => value.split('/').filter(Boolean);

/**
 * Every route the gateway serves, in registration order, following `router.use('/x', child)`
 * from the entry file. A `use` that ends in a proxy serves everything below its path.
 */
const collectRoutes = (files, entry = GATEWAY_ENTRY) => {
    const routes = [];
    const unreadable = [];

    const visitRouter = (file, prefix, seen) => {
        if (!files.has(file)) {
            throw new UsageError(`gateway file not found: ${file}`);
        }
        const source = parse(file, files.get(file));
        const imports = new Map();
        source.statements.filter(ts.isImportDeclaration).forEach((statement) => {
            const from = statement.moduleSpecifier.text;
            if (statement.importClause?.name && from.startsWith('.')) {
                const base = path.posix.join(path.posix.dirname(file), from);
                const target = [`${base}.ts`, `${base}/index.ts`].find((candidate) => files.has(candidate));
                imports.set(statement.importClause.name.text, target);
            }
        });
        const routers = new Set();
        walk(source, (node) => {
            if (ts.isVariableDeclaration(node) && node.initializer
                && /^(express\.)?Router\(/.test(node.initializer.getText(source))) {
                routers.add(node.name.getText(source));
            }
        });

        walk(source, (node) => {
            if (!ts.isCallExpression(node) || !ts.isPropertyAccessExpression(node.expression)
                || !routers.has(node.expression.expression.getText(source))) {
                return;
            }
            const verb = node.expression.name.text;
            const [first, ...rest] = node.arguments;
            const where = `${file}:${lineOf(source, node)}`;
            const last = rest[rest.length - 1];

            if (verb === 'use') {
                if (!first || !ts.isStringLiteralLike(first)) {
                    return; // middleware for every path
                }
                const child = last && ts.isIdentifier(last) ? imports.get(last.text) : null;
                if (child && !seen.includes(child) && /[rR]outer/.test(last.text)) {
                    visitRouter(child, [...prefix, ...splitPath(first.text)], [...seen, child]);
                } else if (last && /^createProxyMiddleware\(/.test(last.getText(source))) {
                    routes.push({
                        method: '*', segments: [...prefix, ...splitPath(first.text)], isPrefix: true, where,
                    });
                }
                return;
            }
            if (!HTTP_METHODS.includes(verb) && verb !== 'all') {
                return;
            }
            const paths = first && ts.isArrayLiteralExpression(first) ? [...first.elements] : [first];
            paths.forEach((item) => {
                const isPrefix = Boolean(item && ts.isStringLiteralLike(item) && item.text.endsWith('/*'));
                const text = isPrefix ? item.text.slice(0, -1) : item?.text;
                if (item && ts.isStringLiteralLike(item) && !/[*()?+]/.test(text)) {
                    routes.push({
                        method: verb === 'all' ? '*' : verb,
                        segments: [...prefix, ...splitPath(text)],
                        isPrefix,
                        where,
                    });
                } else {
                    unreadable.push(where);
                }
            });
        });
    };

    visitRouter(entry, [], [entry]);
    return { routes, unreadable };
};

/* ------------------------------------------------------------------ app */

const combine = (left, right) => left.flatMap((a) => right.map((b) => a + b)).slice(0, MAX_VARIANTS);

const enclosingFunctions = (node) => {
    const found = [];
    for (let current = node.parent; current; current = current.parent) {
        if (ts.isFunctionLike(current) || ts.isSourceFile(current)) {
            found.push(current);
        }
    }
    return found;
};

/** Literal values of a type such as `'events' | 'moments'`, following aliases in the same file. */
const literalsOfType = (type, source, depth = 0) => {
    if (!type || depth > 3) {
        return null;
    }
    if (ts.isLiteralTypeNode(type) && ts.isStringLiteral(type.literal)) {
        return [type.literal.text];
    }
    if (ts.isUnionTypeNode(type)) {
        const parts = type.types.map((part) => literalsOfType(part, source, depth + 1));
        return parts.every(Boolean) ? parts.flat() : null;
    }
    if (ts.isTypeReferenceNode(type)) {
        const alias = source.statements.find((statement) => ts.isTypeAliasDeclaration(statement)
            && statement.name.text === type.typeName.getText(source));
        return alias ? literalsOfType(alias.type, source, depth + 1) : null;
    }
    return null;
};

/** Every string an expression can produce, with UNKNOWN for the parts only known at run time. */
const evaluate = (node, source, depth = 0) => {
    if (!node || depth > 8) {
        return [UNKNOWN];
    }
    const next = (child) => evaluate(child, source, depth + 1);

    if (ts.isStringLiteralLike(node)) {
        return [node.text];
    }
    if (ts.isTemplateExpression(node)) {
        return node.templateSpans.reduce(
            (values, span) => combine(combine(values, next(span.expression)), [span.literal.text]),
            [node.head.text],
        );
    }
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
        return combine(next(node.left), next(node.right));
    }
    if (ts.isConditionalExpression(node)) {
        return [...next(node.whenTrue), ...next(node.whenFalse)];
    }
    if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isNonNullExpression(node)) {
        return next(node.expression);
    }
    if (ts.isIdentifier(node)) {
        // eslint-disable-next-line no-restricted-syntax
        for (const scope of enclosingFunctions(node)) {
            const parameter = (scope.parameters || []).find((item) => nameOf(item.name) === node.text);
            if (parameter) {
                return literalsOfType(parameter.type, source) || [UNKNOWN];
            }
            let declaration = null;
            walk(scope, (candidate) => {
                if (!declaration && ts.isVariableDeclaration(candidate) && nameOf(candidate.name) === node.text
                    && enclosingFunctions(candidate)[0] === scope) {
                    declaration = candidate;
                }
            });
            if (declaration) {
                // A variable's type can be wider than its first value, so a declared union wins.
                return literalsOfType(declaration.type, source) || next(declaration.initializer);
            }
        }
    }
    return [UNKNOWN];
};

/**
 * Turn an evaluated URL into gateway path segments, or null when it isn't a gateway URL.
 * An unknown value glued to the end of a segment is a query string (`/search${queryString}`),
 * since ids always follow a slash.
 */
const toSegments = (url, mounts) => {
    const local = url.replace(PRODUCTION_API, '').replace(new RegExp(`^${UNKNOWN}(?=/)`), '');
    if (!local.startsWith('/')) {
        return null;
    }
    const segments = local.split(/[?#]/)[0].split('/').slice(1)
        .map((segment) => (segment.length > 1 && segment.endsWith(UNKNOWN) && !segment.slice(0, -1).includes(UNKNOWN)
            && !segment.endsWith(`-${UNKNOWN}`)
            ? segment.slice(0, -1)
            : segment))
        .filter(Boolean);
    return segments.length && mounts.has(segments[0]) ? segments : null;
};

const propertyOf = (object, name) => object.properties.find((property) => nameOf(property.name) === name);

const valueOf = (property) => {
    if (!property) {
        return null;
    }
    return ts.isShorthandPropertyAssignment(property) ? property.name : property.initializer;
};

/** The name a request can be reached by: the nearest named function or class member around it. */
const ownerOf = (node) => {
    for (let current = node.parent; current; current = current.parent) {
        const isNamed = ts.isMethodDeclaration(current) || ts.isFunctionDeclaration(current)
            || ts.isPropertyDeclaration(current)
            || ((ts.isVariableDeclaration(current) || ts.isPropertyAssignment(current)) && current.initializer
                && (ts.isArrowFunction(current.initializer) || ts.isFunctionExpression(current.initializer)));
        if (isNamed && nameOf(current.name)) {
            return nameOf(current.name);
        }
    }
    return null;
};

/** Requests in one file: `axios({ method, url })`, `axios.get(url)` and native `{ url }` options. */
const collectFileCalls = (file, source, mounts) => {
    const calls = [];
    const unreadable = [];
    const add = (node, method, expression) => {
        const variants = evaluate(expression, source).map((url) => toSegments(url, mounts)).filter(Boolean);
        const unique = new Map(variants.map((segments) => [segments.join('/'), segments]));
        unique.forEach((segments) => calls.push({
            method, segments, where: `${file}:${lineOf(source, node)}`, owner: ownerOf(node),
        }));
        return unique.size > 0;
    };

    walk(source, (node) => {
        if (ts.isObjectLiteralExpression(node) && propertyOf(node, 'url')) {
            const methodNode = valueOf(propertyOf(node, 'method'));
            const isAxios = ts.isCallExpression(node.parent) && /^axios\b/.test(node.parent.expression.getText(source));
            const fallback = isAxios ? 'get' : '*';
            const methods = methodNode ? evaluate(methodNode, source).map((value) => value.toLowerCase()) : [fallback];
            const found = methods.map((method) => (
                add(node, HTTP_METHODS.includes(method) ? method : '*', valueOf(propertyOf(node, 'url')))
            ));
            if (isAxios && !found.some(Boolean)) {
                unreadable.push(`${file}:${lineOf(source, node)}`);
            }
        }
        if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)
            && node.expression.expression.getText(source) === 'axios'
            && HTTP_METHODS.includes(node.expression.name.text)
            && !add(node, node.expression.name.text, node.arguments[0])) {
            unreadable.push(`${file}:${lineOf(source, node)}`);
        }
    });
    return { calls, unreadable };
};

/**
 * `therr-react` also serves the websites, so keep only what the app can reach. Reach is by name:
 * start from every identifier in the app, and add the ones used inside any library function
 * already reached. A shared name can keep a call that isn't used, and never drops one that is.
 */
const reachableNames = (appSources, librarySources) => {
    const identifiersIn = (node) => {
        const names = new Set();
        walk(node, (child) => ts.isIdentifier(child) && names.add(child.text));
        return names;
    };
    const definitions = new Map();
    librarySources.forEach((source) => walk(source, (node) => {
        const body = node.initializer || node.body;
        if (body && nameOf(node.name) && !ts.isParameter(node)) {
            const name = nameOf(node.name);
            // An object or class is only a container: reaching it doesn't reach every member.
            if (!ts.isObjectLiteralExpression(body)) {
                definitions.set(name, [...(definitions.get(name) || []), body]);
            }
        }
    }));

    const reached = new Set();
    const queue = appSources.flatMap((source) => [...identifiersIn(source)]);
    while (queue.length) {
        const name = queue.pop();
        if (!reached.has(name)) {
            reached.add(name);
            (definitions.get(name) || []).forEach((body) => identifiersIn(body).forEach((used) => queue.push(used)));
        }
    }
    return reached;
};

const collectCalls = (files, mounts) => {
    const sources = [...files].map(([file, text]) => [file, parse(file, text)]);
    const inApp = ([file]) => file.startsWith(`${APP_DIR}/`);
    const reached = reachableNames(
        sources.filter(inApp).map(([, source]) => source),
        sources.filter((entry) => !inApp(entry)).map(([, source]) => source),
    );
    const perFile = sources.map(([file, source]) => collectFileCalls(file, source, mounts));
    const all = perFile.flatMap(({ calls }) => calls);
    const isUsed = (call) => call.where.startsWith(`${APP_DIR}/`) || !call.owner || reached.has(call.owner);
    return {
        calls: all.filter(isUsed),
        unusedCount: all.filter((call) => !isUsed(call)).length,
        unreadable: perFile.flatMap(({ unreadable }) => unreadable),
    };
};

/* ------------------------------------------------------------------ comparing */

const isParam = (segment) => segment.startsWith(':');

const segmentMatches = (wanted, served) => {
    if (isParam(served) || wanted === served) {
        return true;
    }
    if (!wanted.includes(UNKNOWN)) {
        return false;
    }
    const pattern = wanted.split(UNKNOWN).map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.+');
    return new RegExp(`^${pattern}$`).test(served);
};

const routeMatches = (call, route) => (route.method === '*' || call.method === '*' || route.method === call.method)
    && (route.isPrefix ? call.segments.length >= route.segments.length : call.segments.length === route.segments.length)
    && route.segments.every((served, index) => segmentMatches(call.segments[index], served));

/** Run-time segments of the call that this route only fits if they happen to equal a fixed word. */
const guesses = (call, route) => route.segments
    .filter((served, index) => !isParam(served) && call.segments[index] !== served).length;

/** Express answers with the first match, but a run-time id is better explained by a `:param` route. */
const findRoute = (call, routes) => routes
    .filter((route) => routeMatches(call, route))
    .sort((a, b) => guesses(call, a) - guesses(call, b))[0] || null;

/** Literal segments of the call that this route only matches through a `:param`. */
const swallowed = (call, route) => route.segments
    .filter((served, index) => isParam(served) && !call.segments[index].includes(UNKNOWN)).length;

const showSegments = (segments) => `/${segments.join('/').split(UNKNOWN).join('{…}')}`;
const showRoute = (route) => `${route.method === '*' ? 'ANY' : route.method.toUpperCase()} ${showSegments(route.segments)}${route.isPrefix ? '/…' : ''}`;

/**
 * - missing: this checkout's gateway has the route and production's doesn't
 * - nowhere: neither gateway has it, so deploying won't help
 */
const compare = (calls, ownRoutes, serverRoutes) => {
    const missing = new Map();
    const nowhere = new Map();
    const checked = new Set();
    calls.forEach((call) => {
        const key = `${call.method} ${showSegments(call.segments)}`;
        checked.add(key);
        const own = findRoute(call, ownRoutes);
        const live = findRoute(call, serverRoutes);
        // `/pacts/open` also fits production's `/pacts/:id`. That answers, but for the wrong thing.
        const isLive = live && (!own
            || (swallowed(call, live) <= swallowed(call, own) && guesses(call, live) <= guesses(call, own)));
        if (isLive) {
            return;
        }
        const bucket = own ? missing : nowhere;
        if (!bucket.has(key)) {
            bucket.set(key, {
                method: call.method === '*' ? 'ANY' : call.method.toUpperCase(),
                path: showSegments(call.segments),
                calledFrom: [],
                gatewayRoute: own ? own.where : null,
                productionAnswersWith: live ? showRoute(live) : null,
            });
        }
        bucket.get(key).calledFrom.push(call.where);
    });
    return { checked: checked.size, missing: [...missing.values()], nowhere: [...nowhere.values()] };
};

const check = ({ root = REPO_ROOT, client = null, server = 'origin/main' } = {}) => {
    const clientFiles = readSources(root, client, [APP_DIR, LIBRARY_DIR]);
    if (![...clientFiles.keys()].some((file) => file.startsWith(`${APP_DIR}/`))) {
        throw new UsageError(`no app source found in ${client || 'the working tree'}`);
    }
    const own = collectRoutes(readSources(root, client, [GATEWAY_DIR]));
    const live = collectRoutes(readSources(root, server, [GATEWAY_DIR]));
    if (!own.routes.length || !live.routes.length) {
        throw new UsageError('found no gateway routes, so the gateway layout has probably changed');
    }
    const mounts = new Set([...own.routes, ...live.routes].map((route) => route.segments[0]));
    const { calls, unusedCount, unreadable } = collectCalls(clientFiles, mounts);
    if (!calls.length) {
        throw new UsageError('found no requests in the app, so the way it calls the API has probably changed');
    }
    return {
        client: client || 'working tree',
        server,
        ...compare(calls, own.routes, live.routes),
        unusedByApp: unusedCount,
        unreadableCalls: unreadable,
        unreadableRoutes: [...new Set([...own.unreadable, ...live.unreadable])],
    };
};

/* ------------------------------------------------------------------ output */

const format = (result, { verbose = false } = {}) => {
    const lines = [];
    const list = (items) => items.forEach((item) => {
        lines.push(`  ${item.method} ${item.path}`);
        lines.push(`      called from ${[...new Set(item.calledFrom)].join(', ')}`);
        if (item.gatewayRoute) {
            lines.push(`      route added in ${item.gatewayRoute}`);
        }
        if (item.productionAnswersWith) {
            lines.push(`      production would answer with ${item.productionAnswersWith} instead`);
        }
    });

    if (result.missing.length) {
        lines.push(`✖ ${result.missing.length} route(s) this app calls are not on ${result.server}. Deploy the backend first:`, '');
        list(result.missing);
        lines.push('');
    }
    if (result.nowhere.length) {
        lines.push(`✖ ${result.nowhere.length} request(s) match no gateway route here or on ${result.server}. Deploying won't fix these:`, '');
        list(result.nowhere);
        lines.push('');
    }
    if (result.unreadableRoutes.length) {
        lines.push(`⚠ ${result.unreadableRoutes.length} gateway route(s) use a pattern this can't read: ${result.unreadableRoutes.join(', ')}`);
    }
    if (result.unreadableCalls.length) {
        lines.push(`⚠ ${result.unreadableCalls.length} request(s) build their URL in a way this can't read. Check by hand:`);
        result.unreadableCalls.forEach((where) => lines.push(`      ${where}`));
    }
    const failed = result.missing.length + result.nowhere.length;
    lines.push(`${failed ? '✖' : '✓'} ${result.checked - failed} of ${result.checked} gateway requests in ${result.client} are on ${result.server}`);
    if (verbose) {
        lines.push(`  ${result.unusedByApp} request(s) in therr-react skipped: the app doesn't use them`);
    }
    return lines.join('\n');
};

const parseArgs = (argv) => {
    const args = { json: false, verbose: false };
    argv.forEach((arg) => {
        const [, name, value] = arg.match(/^--(client|server)=(.+)$/) || [];
        if (name) {
            args[name] = value;
        } else if (arg === '--json') {
            args.json = true;
        } else if (arg === '--verbose' || arg === '-v') {
            args.verbose = true;
        } else {
            throw new UsageError(`unknown argument: ${arg}`);
        }
    });
    return args;
};

const main = () => {
    try {
        const args = parseArgs(process.argv.slice(2));
        const result = check(args);
        console.log(args.json ? JSON.stringify(result, null, 2) : format(result, args));
        process.exitCode = result.missing.length || result.nowhere.length ? 1 : 0;
    } catch (err) {
        if (!(err instanceof UsageError)) {
            throw err;
        }
        console.error(`✖ ${err.message}`);
        process.exitCode = 2;
    }
};

if (require.main === module) {
    main();
}

module.exports = {
    check, compare, collectRoutes, collectCalls, format, parseArgs, UNKNOWN, UsageError,
};
