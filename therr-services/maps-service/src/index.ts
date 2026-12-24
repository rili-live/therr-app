/* eslint-disable import/no-import-module-exports */
import tracing from './tracing'; // eslint-disable-line import/order
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import * as path from 'path';
import logSpan from 'therr-js-utilities/log-or-update-span';
import { catchRouteErrors } from 'therr-js-utilities/http';
import router from './routes';
import reqLogDecorator from './middleware/reqLogDecorator';
import { version as packageVersion } from '../package.json';
import config, { validateEnv } from './config';

validateEnv();
tracing.start();

const API_BASE_ROUTE = `/v${packageVersion.split('.')[0]}`;

const app = express();

// Open Telemetry Logging Middleware
app.use(reqLogDecorator);

app.use(helmet());
app.use(express.urlencoded({ extended: true, limit: '1mb' }));
app.use(express.json({ limit: '1mb' }));

// Mobile apps have no concept of CORS, so we allow all origins across environments
app.use(cors());

// Serves static files in the /build/static directory
app.use(express.static(path.join(__dirname, 'static')));

// Configure routes
app.get('/', (req, res) => { res.status(200).json('OK'); }); // Healthcheck
app.get('/healthcheck', (req, res) => { res.status(200).json('OK'); }); // Healthcheck
app.use(API_BASE_ROUTE, catchRouteErrors(router));

const server = app.listen(config.port, () => {
    logSpan({
        level: 'info',
        messageOrigin: 'API_SERVER',
        messages: [`Server (maps service) running on port ${config.port} with process id`, process.pid],
        traceArgs: {
            port: config.port,
            'process.id': process.pid,
        },
    });
});

// Callers reuse sockets through keep-alive agents that ignore our advertised timeout. With
// Node's 5s default, a request landing on a socket that is just expiring (likelier while the
// event loop is busy) is reset, and the gateway answers 500 with `read ECONNRESET` or
// `socket hang up`. Matches users-service.
server.keepAliveTimeout = 30000;
server.headersTimeout = 35000;

// Hot Module Reloading
type ModuleId = string | number;

interface WebpackHotModule {
    hot?: {
        data: any;
        accept(
            dependencies: string[],
            callback?: (updatedDependencies: ModuleId[]) => void,
        ): void;
        accept(dependency: string, callback?: () => void): void;
        accept(errHandler?: (err: Error) => void): void;
        dispose(callback: (data: any) => void): void;
    };
}

declare const module: WebpackHotModule;

if (config.nodeEnv === 'development' && module.hot) {
    module.hot.accept();
    module.hot.dispose(() => server.close());
}

process.on('uncaughtExceptionMonitor', (err, origin) => {
    logSpan({
        level: 'error',
        messageOrigin: 'API_SERVER',
        messages: ['Uncaught Exception'],
        traceArgs: {
            port: config.port,
            'process.id': process.pid,
            'error.isUncaughtException': true,
            'error.message': err?.message,
            'error.origin': origin,
            source: origin,
        },
    });
});

process.on('uncaughtException', (err, origin) => {
    logSpan({
        level: 'error',
        messageOrigin: 'API_SERVER',
        messages: ['Uncaught Exception - Shutting down'],
        traceArgs: {
            'error.message': err?.message,
            'process.origin': origin,
        },
    });
    setTimeout(() => process.exit(1), 1000);
});
