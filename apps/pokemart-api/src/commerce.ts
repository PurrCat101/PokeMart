import { createHash } from 'node:crypto';
import type { Pool, PoolConnection, RowDataPacket } from 'mysql2/promise';
import type { Request } from 'express';
import { AppError } from './ledger.js';

export type DB = PoolConnection;
export async function rows(db: DB | Pool, sql: string, values: unknown[] = []) {
  return (await db.query<RowDataPacket[]>(sql, values))[0];
}

export function reject(code: string, status = 409): never {
  throw new AppError(status, code, code.replaceAll('_', ' ').toLowerCase());
}
export function message(value: unknown) {
  if (typeof value !== 'string' || !value.trim() || value.length > 1000)
    reject('VALIDATION_ERROR', 400);
  return value.trim();
}
export function version(req: Request, current: number) {
  if (!req.header('if-match')) reject('VERSION_REQUIRED', 428);
  if (req.header('if-match') !== String(current))
    reject('VERSION_CONFLICT', 412);
}
export async function role(db: DB | Pool, user: string) {
  return (
    await rows(db, 'SELECT role FROM admin_roles WHERE user_id=?', [user])
  )[0]?.role as string | undefined;
}
export async function transaction<T>(pool: Pool, work: (db: DB) => Promise<T>) {
  const db = await pool.getConnection();
  try {
    await db.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
    await db.beginTransaction();
    const result = await work(db);
    await db.commit();
    return result;
  } catch (e) {
    await db.rollback();
    throw e;
  } finally {
    db.release();
  }
}
export const hash = (body: unknown) =>
  createHash('sha256').update(JSON.stringify(body)).digest('hex');

export async function command(
  pool: Pool,
  req: Request,
  user: string,
  work: (db: DB) => Promise<unknown>,
) {
  const key = req.header('idempotency-key');
  if (
    !key ||
    !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(key) ||
    !req.body ||
    typeof req.body !== 'object' ||
    Array.isArray(req.body)
  )
    reject('VALIDATION_ERROR', 400);
  const fingerprint = hash([req.method, req.originalUrl, req.body]);
  return transaction(pool, async (db) => {
    await db.execute(
      'INSERT INTO commerce_actions(actor,action_key,fingerprint) VALUES(?,?,?) ON DUPLICATE KEY UPDATE actor=actor',
      [user, key, fingerprint],
    );
    const [saved] = await rows(
      db,
      'SELECT * FROM commerce_actions WHERE actor=? AND action_key=? FOR UPDATE',
      [user, key],
    );
    if (saved.fingerprint !== fingerprint) reject('REQUEST_CONFLICT');
    if (saved.result) return saved.result;
    const result = await work(db);
    await db.execute(
      'UPDATE commerce_actions SET result=? WHERE actor=? AND action_key=?',
      [JSON.stringify(result), user, key],
    );
    if (req.path.startsWith('/admin/'))
      await db.execute(
        'INSERT INTO admin_audit_log(actor,action,entity_id,details) VALUES(?,?,?,?)',
        [
          user,
          req.path.slice(0, 100),
          req.params.id ?? key,
          JSON.stringify(req.body),
        ],
      );
    return result;
  });
}
