import { Pool } from 'pg';

export interface IConnection {
    read: Pool;
    write: Pool;
}

const read: Pool = new Pool({
    host: process.env.DB_HOST_MAIN_READ,
    user: process.env.DB_USER_MAIN_READ,
    password: process.env.DB_PASSWORD_MAIN_READ,
    database: process.env.NEW_SERVICE_DATABASE,
    port: Number(process.env.DB_PORT_MAIN_READ),
    // Every service shares one small production Postgres. Without a max, pg opens up to 10 per
    // pool. Add this service's row to docs/ARCHITECTURE.md → "Postgres connection budget" first.
    max: Number(process.env.DB_POOL_READ_MAX) || 2,
    application_name: 'new-service:read', // rename: attributes connections in pg_stat_activity
});

const write: Pool = new Pool({
    host: process.env.DB_HOST_MAIN_WRITE,
    user: process.env.DB_USER_MAIN_WRITE,
    password: process.env.DB_PASSWORD_MAIN_WRITE,
    database: process.env.NEW_SERVICE_DATABASE,
    port: Number(process.env.DB_PORT_MAIN_WRITE),
    max: Number(process.env.DB_POOL_WRITE_MAX) || 1,
    application_name: 'new-service:write',
});

export default {
    read,
    write,
};
