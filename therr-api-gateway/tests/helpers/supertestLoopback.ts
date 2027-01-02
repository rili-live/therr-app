/* eslint-disable no-underscore-dangle */
import request from 'supertest';

/**
 * Makes supertest's servers listen on 127.0.0.1, the address it sends its requests to.
 *
 * On its own, `request(app)` listens on every address. macOS lets such a server share a port that
 * another program already holds on 127.0.0.1 only, and the request then reaches that program: a
 * random `socket hang up`, `ETIMEDOUT` or empty 404 (#3996). Asked for 127.0.0.1 itself, the system
 * picks a port that is free there.
 *
 * supertest reads the port right after it starts the server, but `listen(0, '127.0.0.1')` binds only
 * after a name lookup, even for an address. `_listen2` is the step `listen` runs after that lookup,
 * and it binds at once. It is internal to Node, so this throws if an upgrade removes it.
 */
export const installSupertestLoopback = () => {
    const { prototype } = (request as any).Test;
    const { serverAddress } = prototype;

    prototype.serverAddress = function loopbackServerAddress(server: any, path: string) {
        if (!server.address()) {
            if (typeof server._listen2 !== 'function') {
                throw new Error('Node no longer has net.Server._listen2: see tests/helpers/supertestLoopback.ts');
            }
            // Address, port (0: any free one), IPv4, and the backlog `listen` uses by default.
            server._listen2('127.0.0.1', 0, 4, 511);
            // supertest closes this server after the response.
            this._server = server;
        }
        return serverAddress.call(this, server, path);
    };
};
