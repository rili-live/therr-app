import { expect } from 'chai';
import express from 'express';
import { AddressInfo } from 'net';
import catchRouteErrors from '../src/http/catch-route-errors';

describe('catchRouteErrors', () => {
    let server: any;

    const serve = async (router: any) => {
        const app = express();
        app.use('/v1', catchRouteErrors(router));
        await new Promise<void>((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
        return `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
    };

    afterEach(() => {
        server?.close();
        server = undefined;
    });

    // Without the wrapper these requests never get an answer, and the rejection reaches the process
    it('answers 500 when an async handler throws, on the root router', async () => {
        const router = express.Router();
        router.get('/broken', async (req: any) => { req.query.missing.includes('x'); });
        const response = await fetch(`${await serve(router)}/broken`);

        expect(response.status).to.equal(500);
        expect((await response.json()).message).to.equal('UNCAUGHT_ROUTE:ERROR');
    });

    it('covers nested routers, route middleware and router-level middleware', async () => {
        const inner = express.Router();
        inner.get('/handler', (req, res, next) => next(), async () => { throw new Error('handler'); });
        inner.get('/route-middleware', async () => { throw new Error('middleware'); }, (req, res) => { res.send('no'); });
        const guarded = express.Router();
        guarded.use(async () => { throw new Error('use'); });
        const router = express.Router();
        router.use('/inner', inner);
        router.use('/guarded', guarded);
        const url = await serve(router);

        const statuses = await Promise.all(['/inner/handler', '/inner/route-middleware', '/guarded/any']
            .map((path) => fetch(`${url}${path}`).then((response) => response.status)));

        expect(statuses).to.deep.equal([500, 500, 500]);
    });

    it('covers a nested router that instrumentation has wrapped', async () => {
        const inner = express.Router();
        inner.get('/handler', async () => { throw new Error('handler'); });
        const router: any = express.Router();
        router.use('/inner', inner);
        // What `@opentelemetry/instrumentation-express` leaves on the layer
        router.stack[0].handle = Object.assign(
            (req: any, res: any, next: any) => (inner as any)(req, res, next),
            { __original: inner },
        );
        const response = await fetch(`${await serve(router)}/inner/handler`);

        expect(response.status).to.equal(500);
    });

    it('handles a rejection that carries no error', async () => {
        const router = express.Router();
        router.get('/empty', () => Promise.reject()); // eslint-disable-line prefer-promise-reject-errors
        const response = await fetch(`${await serve(router)}/empty`);

        expect(response.status).to.equal(500);
    });

    it('keeps the first answer when a handler fails after responding', async () => {
        const router = express.Router();
        router.get('/late', async (req, res) => {
            res.status(201).send({ ok: true });
            throw new Error('late');
        });
        const response = await fetch(`${await serve(router)}/late`);

        expect(response.status).to.equal(201);
        expect(await response.json()).to.deep.equal({ ok: true });
    });

    it('leaves working handlers, params and error handlers alone', async () => {
        const router = express.Router();
        router.get('/ok/:id', async (req, res) => { res.send({ id: req.params.id }); });
        router.get('/sync', () => { throw new Error('sync'); });
        router.use((err: any, req: any, res: any, next: any) => { // eslint-disable-line @typescript-eslint/no-unused-vars
            res.status(418).send({ handled: err.message });
        });
        const url = await serve(router);

        expect(await (await fetch(`${url}/ok/7`)).json()).to.deep.equal({ id: '7' });
        const sync = await fetch(`${url}/sync`);
        expect(sync.status).to.equal(418);
        expect(await sync.json()).to.deep.equal({ handled: 'sync' });
    });
});
