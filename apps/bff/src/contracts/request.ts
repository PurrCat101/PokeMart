import type { Request } from 'express';
import { AppError } from './shared.js';

export function pageParams(req: Request, extraAllowed: string[] = []): { limit: number; offset: number } {
  const allowed = new Set(['limit', 'offset', ...extraAllowed]);
  const unknown = Object.keys(req.query).find((key) => !allowed.has(key));
  if (unknown)
    throw new AppError(400, 'UNKNOWN_QUERY_PARAMETER', 'Unknown query parameter', [
      { field: unknown, message: 'is not supported' },
    ]);
  const parse = (value: unknown, field: string, fallback: number, minimum: number, maximum?: number) => {
    if (value === undefined) return fallback;
    if (typeof value !== 'string' || !/^(0|[1-9]\d*)$/.test(value))
      throw new AppError(400, 'VALIDATION_ERROR', 'Request validation failed', [
        { field, message: 'must be an integer' },
      ]);
    const result = Number(value);
    if (result < minimum || (maximum !== undefined && result > maximum))
      throw new AppError(400, 'VALIDATION_ERROR', 'Request validation failed', [
        { field, message: `must be between ${minimum} and ${maximum ?? 'infinity'}` },
      ]);
    return result;
  };
  return {
    limit: parse(req.query.limit, 'limit', 20, 1, 100),
    offset: parse(req.query.offset, 'offset', 0, 0),
  };
}

export function positivePathId(value: string) {
  if (!/^[1-9]\d*$/.test(value))
    throw new AppError(400, 'VALIDATION_ERROR', 'Request validation failed', [
      { field: 'id', message: 'must be a positive integer' },
    ]);
}
