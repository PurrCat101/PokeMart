import mysql, { type Pool, type PoolConnection } from 'mysql2/promise';

/** Anything that can run a statement: the pool, or the one connection that holds a transaction. */
export type Queryable = Pool | PoolConnection;
// For modules whose queries are not typed yet. Purchase, wallet and auth declare their own row types.
export type Row = Record<string, any>;

// Creating the pool opens no connection, but only route and process wiring should import it, so that business logic
// can be tested with a stand-in.
export const pool = mysql.createPool({
  host: process.env.MYSQL_HOST ?? 'localhost',
  port: Number(process.env.MYSQL_PORT ?? 3306),
  user: process.env.MYSQL_USER ?? 'pokemart_user',
  password: process.env.MYSQL_PASSWORD ?? 'change_me_for_local_development',
  database: process.env.MYSQL_DATABASE ?? 'pokemart_lab',
  waitForConnections: true,
  connectionLimit: 10,
  timezone: 'Z',
});
