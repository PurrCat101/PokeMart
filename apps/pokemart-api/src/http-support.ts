import crypto from 'node:crypto';
import mysql from 'mysql2/promise';
import { Request, Response } from 'express';
import { AppError } from './ledger.js';
export type Row = Record<string, any>;
export const serviceName = 'pokemart-api';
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
export function log(fields: Record<string, unknown>) {
  console.log(
    JSON.stringify({
      timestamp: new Date().toISOString(),
      service: serviceName,
      environment: process.env.NODE_ENV ?? 'development',
      ...fields,
    }),
  );
}
export function pageParams(req: Request, extraAllowed: string[] = []): { limit: number; offset: number } {
  const allowed = new Set(['limit', 'offset', ...extraAllowed]);
  const unknown = Object.keys(req.query).find((key) => !allowed.has(key));
  if (unknown)
    throw new AppError(400, 'UNKNOWN_QUERY_PARAMETER', 'Unknown query parameter', [
      { field: unknown, message: 'is not supported' },
    ]);
  const parse = (value: unknown, field: string, fallback: number, min: number, max?: number) => {
    if (value === undefined) return fallback;
    if (typeof value !== 'string' || !/^(0|[1-9]\d*)$/.test(value))
      throw new AppError(400, 'VALIDATION_ERROR', 'Request validation failed', [
        { field, message: 'must be an integer' },
      ]);
    const number = Number(value);
    if (number < min || (max !== undefined && number > max))
      throw new AppError(400, 'VALIDATION_ERROR', 'Request validation failed', [
        { field, message: `must be between ${min} and ${max ?? 'infinity'}` },
      ]);
    return number;
  };
  return {
    limit: parse(req.query.limit, 'limit', 20, 1, 100),
    offset: parse(req.query.offset, 'offset', 0, 0),
  };
}
export function userId(res: Response): string {
  const value = res.locals.userId as unknown;
  if (typeof value !== 'string') throw new AppError(401, 'UNAUTHORIZED', 'A valid bearer token is required');
  return value;
}
export function isDuplicateEntry(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'ER_DUP_ENTRY';
}

export function requestId(req: Request): string {
  const value = req.header('x-request-id');
  return value && /^[A-Za-z0-9_-]{1,64}$/.test(value) ? value : crypto.randomUUID();
}
