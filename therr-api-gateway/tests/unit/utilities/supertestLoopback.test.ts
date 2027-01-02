import { createServer } from 'http';
import { expect } from 'chai';
import express from 'express';
import request from 'supertest';

/**
 * tests/setup.ts makes supertest listen on 127.0.0.1 only. On every address, macOS can hand it a
 * port another program already answers on (#3996). Nothing here opts in: new test files get it too.
 */
describe('supertest servers', () => {
    const app = express();
    app.use(express.json());
    app.all('/where', (req, res) => {
        res.status(200).send({
            listeningOn: (req.socket as any).server.address().address,
            query: req.query,
            body: req.body,
        });
    });

    it('listen on 127.0.0.1 only', async () => {
        const response = await request(app).post('/where?a=1').query({ b: '2' }).send({ c: 3 });

        expect(response.status).to.equal(200);
        expect(response.body).to.deep.equal({ listeningOn: '127.0.0.1', query: { a: '1', b: '2' }, body: { c: 3 } });
    });

    it('support expectations, callbacks and several requests at once', async () => {
        await request(app).get('/where').expect(200);
        await new Promise<void>((resolve, reject) => {
            request(app).get('/missing').expect(404).end((error) => (error ? reject(error) : resolve()));
        });
        const responses = await Promise.all(Array.from({ length: 20 }, () => request(app).get('/where')));

        responses.forEach(({ body }) => expect(body.listeningOn).to.equal('127.0.0.1'));
    });

    it('leave a server that is already listening as it is', async () => {
        const server = createServer(app);
        await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve); });
        try {
            expect((await request(server).get('/where')).status).to.equal(200);
            expect(server.listening).to.equal(true);
        } finally {
            server.close();
        }
    });

    it('start a server shared by two requests once', async () => {
        // Answers only once both requests are in: the first answer closes the server.
        const waiting: any[] = [];
        const server = createServer((req, res) => {
            waiting.push(res);
            if (waiting.length === 2) {
                waiting.forEach((response) => response.end());
            }
        });

        const responses = await Promise.all([request(server).get('/a'), request(server).get('/b')]);

        expect(responses.map(({ status }) => status)).to.deep.equal([200, 200]);
    });

    it('reject a request that cannot be sent', async () => {
        const error = await request(app).get('/where').set('x-bad', 'a\nb').then(() => null, (err) => err);

        expect(error.code).to.equal('ERR_INVALID_CHAR');
    });

    it('start again for an agent whose server is still closing', async () => {
        let finishSlow: () => void = () => {};
        let slowArrived: () => void;
        const slowIsIn = new Promise<void>((resolve) => { slowArrived = resolve; });
        const agent: any = request.agent((req: any, res: any) => {
            if (req.url === '/slow') {
                finishSlow = () => res.end();
                slowArrived();
            } else {
                res.end();
            }
        });
        const send = (path: string) => agent.get(path).then(({ status }) => status);

        // The first request started the server, so its answer closes it. `/slow` keeps that from finishing.
        const fast = send('/fast');
        const slow = send('/slow');
        await slowIsIn;
        while (agent.app.listening) {
            // eslint-disable-next-line no-await-in-loop
            await new Promise((resolve) => { setImmediate(resolve); });
        }
        const third = send('/third');
        finishSlow();

        expect(await Promise.all([fast, slow, third])).to.deep.equal([200, 200, 200]);
    });
});
