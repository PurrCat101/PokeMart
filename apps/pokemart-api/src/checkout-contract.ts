import crypto from 'node:crypto';
import type mysql from 'mysql2/promise';
import { AppError } from './ledger.js';
type Row = Record<string, unknown>;
export function positiveInt(value: unknown, field: string, maximum?: number): number {
  if (
    typeof value !== 'number' ||
    !Number.isInteger(value) ||
    value < 1 ||
    (maximum !== undefined && value > maximum)
  ) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Request validation failed', [
      { field, message: maximum ? `must be an integer from 1 to ${maximum}` : 'must be a positive integer' },
    ]);
  }
  return value;
}
export const validUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export type PurchaseLine = {
  purchaseId: string;
  kind: 'pokemon' | 'item';
  productId: number;
  quantity: number;
};
// Validates one purchase body. A checkout calls it per line and prefixes the reported field path.
export function parsePurchaseLine(body: unknown, withId = true): PurchaseLine {
  const invalid = (field: string, message: string) =>
    new AppError(400, 'VALIDATION_ERROR', 'Request validation failed', [{ field, message }]);
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw invalid('body', 'must be an object');
  const candidate = body as Row;
  if (
    Object.keys(candidate).some(
      (field) =>
        (!['purchaseId', 'quoteId', 'couponCode'].includes(field) || !withId) &&
        field !== 'pokemonId' &&
        field !== 'itemId' &&
        field !== 'quantity',
    )
  )
    throw invalid('body', 'contains unknown fields');
  if (withId && (typeof candidate.purchaseId !== 'string' || !validUuid.test(candidate.purchaseId)))
    throw invalid('purchaseId', 'must be a UUID');
  if (candidate.pokemonId !== undefined && candidate.itemId !== undefined)
    throw invalid('body', 'provide either pokemonId or itemId, not both');
  const kind = candidate.itemId !== undefined ? 'item' : 'pokemon';
  const productId =
    kind === 'item' ? positiveInt(candidate.itemId, 'itemId') : positiveInt(candidate.pokemonId, 'pokemonId');
  const quantity = positiveInt(candidate.quantity, 'quantity', 99);
  return { purchaseId: withId ? (candidate.purchaseId as string) : '', kind, productId, quantity };
}

const MAX_CHECKOUT_LINES = 20;
export type CheckoutResult = { replayed: boolean; body: Row };

export function parseCheckout(body: unknown): { checkoutId: string; lines: PurchaseLine[] } {
  const invalid = (field: string, message: string) =>
    new AppError(400, 'VALIDATION_ERROR', 'Request validation failed', [{ field, message }]);
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw invalid('body', 'must be an object');
  const candidate = body as Row;
  if (
    Object.keys(candidate).some((field) => !['checkoutId', 'lines', 'quoteId', 'couponCode'].includes(field))
  )
    throw invalid('body', 'contains unknown fields');
  if (typeof candidate.checkoutId !== 'string' || !validUuid.test(candidate.checkoutId))
    throw invalid('checkoutId', 'must be a UUID');
  if (
    !Array.isArray(candidate.lines) ||
    candidate.lines.length < 1 ||
    candidate.lines.length > MAX_CHECKOUT_LINES
  )
    throw invalid('lines', `must be an array of 1 to ${MAX_CHECKOUT_LINES} lines`);
  const lines = candidate.lines.map((raw: unknown, index: number): PurchaseLine => {
    try {
      return parsePurchaseLine(raw, false);
    } catch (error) {
      if (error instanceof AppError && error.status === 400)
        throw new AppError(
          400,
          'VALIDATION_ERROR',
          'Request validation failed',
          (error.details as Row[]).map((d) => ({
            ...d,
            field: `lines[${index}]${d.field === 'body' ? '' : `.${d.field}`}`,
          })),
        );
      throw error;
    }
  });
  const seen = new Set<string>();
  lines.forEach((line, index) => {
    const key = `${line.kind}:${line.productId}`;
    if (seen.has(key))
      throw invalid(`lines[${index}]`, 'repeats a product from an earlier line; merge the quantities');
    seen.add(key);
  });
  return { checkoutId: candidate.checkoutId.toLowerCase(), lines };
}
// The same bag always hashes the same, whatever the order of its lines.
export function checkoutHash(lines: PurchaseLine[]): string {
  const normalized = lines
    .map((line) => `${line.kind}:${line.productId}:${line.quantity}`)
    .sort()
    .join(',');
  return crypto.createHash('sha256').update(normalized).digest('hex');
}
const checkoutConflict = () =>
  new AppError(409, 'CHECKOUT_ID_CONFLICT', 'Checkout ID was already used for a different order');
export async function findStoredCheckout(
  checkoutId: string,
  userId: string,
  hash: string,
  db: mysql.Pool | mysql.PoolConnection,
): Promise<CheckoutResult | null> {
  const [rows] = await db.query('SELECT user_id, request_hash, response_json FROM checkouts WHERE id=?', [
    checkoutId,
  ]);
  const row = (rows as Row[])[0];
  if (!row) return null;
  if (row.user_id !== userId || row.request_hash !== hash) throw checkoutConflict();
  return {
    replayed: true,
    body: typeof row.response_json === 'string' ? JSON.parse(row.response_json) : (row.response_json as Row),
  };
}
