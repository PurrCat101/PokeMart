import { price,coupon } from './pricing.js';
import { commerceRoutes } from './commerce-routes.js';
import { callPayment, finalizeTopUp } from './payments.js';
import crypto from 'node:crypto';
import express, { NextFunction, Request, Response } from 'express';
import { registry, observeRequest } from './metrics.js';
import { installLogShipper } from './log-shipper.js';
import mysql from 'mysql2/promise';
import { appendOutboxEvent } from './outbox.js';

type Row = Record<string, any>;

import { AppError, recordSale, transactions } from './ledger.js';

const port = Number(process.env.PORT ?? 4000);
const serviceName = 'pokemart-api';
installLogShipper(serviceName);
const jwtSecret = process.env.AUTH_JWT_SECRET ?? '';
if (!jwtSecret || Buffer.byteLength(jwtSecret) < 32) {
  throw new Error('AUTH_JWT_SECRET must be configured with at least 32 bytes');
}
const jwtIssuer = 'pokemart-api';
const jwtAudience = 'pokemart-bff';
// Session lifetimes (specs/14-auth-sessions.md, section 7). Defaults are the lab values; tests may backdate rows instead of changing these.
function positiveSeconds(name: string, fallback: number): number {
  const value = Number(process.env[name] ?? fallback);
  if (!Number.isInteger(value) || value < 1) throw new Error(`${name} must be a positive integer`);
  return value;
}
const accessTokenLifetimeSeconds = positiveSeconds('ACCESS_TOKEN_TTL_SECONDS', 15 * 60);
const refreshIdleTtlSeconds = positiveSeconds('REFRESH_IDLE_TTL_SECONDS', 30 * 60);
const sessionMaxAgeSeconds = positiveSeconds('SESSION_MAX_AGE_SECONDS', 8 * 60 * 60);
const refreshReuseGraceMs = Number(process.env.REFRESH_REUSE_GRACE_MS ?? 10000);
if (!Number.isInteger(refreshReuseGraceMs) || refreshReuseGraceMs < 0) throw new Error('REFRESH_REUSE_GRACE_MS must be a non-negative integer');
const paymentBaseUrl = (process.env.PAYMENT_BASE_URL ?? 'http://localhost:4004').replace(/\/$/, '');
const kycBaseUrl = (process.env.KYC_BASE_URL ?? 'http://localhost:4005').replace(/\/$/, '');
const kycApiKey = process.env.KYC_API_KEY ?? 'local-only-kyc-key';
const kycTimeoutMs = Number(process.env.KYC_REQUEST_TIMEOUT_MS ?? 2000);
const demoPasswordHash = 'scrypt$16384$8$1$B4ogYl9H5OdXpeDMU2nqIw$78Yct8q9I6o2YRWXLjT98fVCqz_sojm0bF-4fXq_sh5_xkXcvQx-7ErS3FFsKgdC7zGF7IuItadWHOM09h1HTA';
const pool = mysql.createPool({
  host: process.env.MYSQL_HOST ?? 'localhost',
  port: Number(process.env.MYSQL_PORT ?? 3306),
  user: process.env.MYSQL_USER ?? 'pokemart_user',
  password: process.env.MYSQL_PASSWORD ?? 'change_me_for_local_development',
  database: process.env.MYSQL_DATABASE ?? 'pokemart_lab',
  waitForConnections: true,
  connectionLimit: 10,
  timezone: 'Z'
});
const app = express();

function requestId(req: Request): string {
  const value = req.header('x-request-id');
  return value && /^[A-Za-z0-9_-]{1,64}$/.test(value) ? value : crypto.randomUUID();
}
function errorBody(error: AppError, id: string) {
  return { error: { code: error.code, message: error.message, requestId: id, details: error.details } };
}
function log(fields: Record<string, unknown>) { console.log(JSON.stringify({ timestamp: new Date().toISOString(), service: serviceName, environment: process.env.NODE_ENV ?? 'development', ...fields })); }
function positiveInt(value: unknown, field: string, maximum?: number): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || (maximum !== undefined && value > maximum)) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Request validation failed', [{ field, message: maximum ? `must be an integer from 1 to ${maximum}` : 'must be a positive integer' }]);
  }
  return value;
}
function pageParams(req: Request, extraAllowed: string[] = []): { limit: number; offset: number } {
  const allowed = new Set(['limit', 'offset', ...extraAllowed]);
  const unknown = Object.keys(req.query).find((key) => !allowed.has(key));
  if (unknown) throw new AppError(400, 'UNKNOWN_QUERY_PARAMETER', 'Unknown query parameter', [{ field: unknown, message: 'is not supported' }]);
  const parse = (value: unknown, field: string, fallback: number, min: number, max?: number) => {
    if (value === undefined) return fallback;
    if (typeof value !== 'string' || !/^(0|[1-9]\d*)$/.test(value)) throw new AppError(400, 'VALIDATION_ERROR', 'Request validation failed', [{ field, message: 'must be an integer' }]);
    const number = Number(value);
    if (number < min || (max !== undefined && number > max)) throw new AppError(400, 'VALIDATION_ERROR', 'Request validation failed', [{ field, message: `must be between ${min} and ${max ?? 'infinity'}` }]);
    return number;
  };
  return { limit: parse(req.query.limit, 'limit', 20, 1, 100), offset: parse(req.query.offset, 'offset', 0, 0) };
}
function userId(res: Response): string {
  const value = res.locals.userId as unknown;
  if (typeof value !== 'string') throw new AppError(401, 'UNAUTHORIZED', 'A valid bearer token is required');
  return value;
}
function derivePassword(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, 64, { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }, (error, key) => {
      if (error) reject(error);
      else resolve(key);
    });
  });
}
function decodePasswordHash(value: string) {
  const parts = value.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt' || parts[1] !== '16384' || parts[2] !== '8' || parts[3] !== '1') return undefined;
  const salt = Buffer.from(parts[4], 'base64url');
  const digest = Buffer.from(parts[5], 'base64url');
  if (salt.length !== 16 || digest.length !== 64 || salt.toString('base64url') !== parts[4] || digest.toString('base64url') !== parts[5]) return undefined;
  return { salt, digest };
}
async function passwordMatches(password: string, encodedHash: string): Promise<boolean> {
  const parsed = decodePasswordHash(encodedHash);
  const fallback = decodePasswordHash(demoPasswordHash);
  if (!fallback) throw new Error('Configured demo password hash is invalid');
  const { salt, digest } = parsed ?? fallback;
  const derived = await derivePassword(password, salt);
  return Boolean(parsed && crypto.timingSafeEqual(derived, digest));
}
function createAccessToken(id: string, sessionId: string): string {
  const issuedAt = Math.floor(Date.now() / 1000);
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify({
    iss: jwtIssuer,
    aud: jwtAudience,
    sub: id,
    sid: sessionId,
    iat: issuedAt,
    exp: issuedAt + accessTokenLifetimeSeconds,
  })).toString('base64url');
  const unsigned = `${header}.${payload}`;
  const signature = crypto.createHmac('sha256', jwtSecret).update(unsigned).digest('base64url');
  return `${unsigned}.${signature}`;
}
function parseJwtJson(value: string): unknown {
  try { return JSON.parse(Buffer.from(value, 'base64url').toString('utf8')); }
  catch { return undefined; }
}
// Returns the user and session the token was issued for. Tokens without a `sid` (issued before sessions existed) are rejected.
function verifyAccessToken(token: string): { userId: string; sessionId: string } | undefined {
  if (token.length > 4096) return undefined;
  const segments = token.split('.');
  if (segments.length !== 3 || segments.some((segment) => !/^[A-Za-z0-9_-]+$/.test(segment))) return undefined;
  const header = parseJwtJson(segments[0]) as Record<string, unknown> | undefined;
  const claims = parseJwtJson(segments[1]) as Record<string, unknown> | undefined;
  if (!header || header.alg !== 'HS256' || header.typ !== 'JWT' || !claims) return undefined;
  const unsigned = `${segments[0]}.${segments[1]}`;
  const expected = crypto.createHmac('sha256', jwtSecret).update(unsigned).digest();
  const received = Buffer.from(segments[2], 'base64url');
  if (received.length !== expected.length || received.toString('base64url') !== segments[2] || !crypto.timingSafeEqual(received, expected)) return undefined;
  const now = Math.floor(Date.now() / 1000);
  if (claims.iss !== jwtIssuer || claims.aud !== jwtAudience
    || typeof claims.sub !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(claims.sub)
    || typeof claims.iat !== 'number' || !Number.isInteger(claims.iat)
    || typeof claims.exp !== 'number' || !Number.isInteger(claims.exp)
    || claims.iat > now + 60 || claims.exp <= now
    || typeof claims.sid !== 'string' || !/^[0-9a-f-]{36}$/.test(claims.sid)
    || claims.exp - claims.iat !== accessTokenLifetimeSeconds) return undefined;
  return { userId: claims.sub, sessionId: claims.sid };
}

// Refresh tokens are 256-bit random values. Only their SHA-256 hash is stored, so a DB leak does not expose usable tokens.
function newRefreshToken(): { raw: string; hash: string } {
  const raw = crypto.randomBytes(32).toString('base64url');
  return { raw, hash: hashRefreshToken(raw) };
}
function hashRefreshToken(raw: string): string {
  return crypto.createHash('sha256').update(raw).digest('hex');
}
// All session timestamps are UTC (the pool uses timezone 'Z'), so the JS clock and the DB agree.
function utcNow(): Date { return new Date(); }
// Creates a session and its first refresh token. Runs on the given connection so it can join a transaction.
async function openSession(db: { query: (sql: string, values?: unknown[]) => Promise<unknown> }, userId: string): Promise<{ sessionId: string; refreshToken: string }> {
  const sessionId = crypto.randomUUID();
  const now = utcNow();
  const hardCap = new Date(now.getTime() + sessionMaxAgeSeconds * 1000);
  const idle = new Date(Math.min(now.getTime() + refreshIdleTtlSeconds * 1000, hardCap.getTime()));
  await db.query('INSERT INTO auth_sessions (session_id, user_id, created_at, expires_at, idle_expires_at, last_used_at) VALUES (?, ?, ?, ?, ?, ?)', [sessionId, userId, now, hardCap, idle, now]);
  const token = newRefreshToken();
  await db.query('INSERT INTO auth_refresh_tokens (token_id, session_id, token_hash, issued_at) VALUES (?, ?, ?, ?)', [crypto.randomUUID(), sessionId, token.hash, now]);
  return { sessionId, refreshToken: token.raw };
}
async function authenticate(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const match = /^Bearer ([A-Za-z0-9._-]+)$/i.exec(req.header('authorization') ?? '');
    const claims = match ? verifyAccessToken(match[1]) : undefined;
    if (!claims) throw new AppError(401, 'UNAUTHORIZED', 'A valid bearer token is required');
    // One query checks the user and the session together, so revoking a session takes effect on the next request.
    const [rows] = await pool.query(
      `SELECT u.user_id AS userId, u.email, u.display_name AS displayName
       FROM users u JOIN auth_sessions s ON s.user_id = u.user_id
       WHERE u.user_id = ? AND u.is_active = TRUE AND s.session_id = ? AND s.revoked_at IS NULL
         AND s.expires_at > UTC_TIMESTAMP(3) AND s.idle_expires_at > UTC_TIMESTAMP(3)`,
      [claims.userId, claims.sessionId],
    );
    const user = (rows as Row[])[0];
    if (!user) throw new AppError(401, 'UNAUTHORIZED', 'A valid bearer token is required');
    res.locals.userId = claims.userId;
    res.locals.sessionId = claims.sessionId;
    res.locals.user = { userId: claims.userId, email: user.email, displayName: user.displayName };
    next();
  } catch (error) { next(error); }
}
function pokemonId(value: string): number {
  if (!/^[1-9]\d*$/.test(value)) throw new AppError(400, 'VALIDATION_ERROR', 'Request validation failed', [{ field: 'id', message: 'must be a positive integer' }]);
  return Number(value);
}
const validUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function isDuplicateEntry(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'ER_DUP_ENTRY';
}
function asPokemon(row: Row) { return { id: row.id, name: row.name, types: typeof row.types === 'string' ? JSON.parse(row.types) : row.types, spriteUrl: row.spriteUrl, price: row.price, stock: row.stock }; }
// One DTO for both kinds: `kind` says which of pokemonId/pokemonName or itemId/itemName is present.
function asPurchase(row: Row) {
  // checkoutId is present only for purchases made through POST /checkouts, so single purchases keep their original shape.
  const common = { ...(Number(row.discountAmount)?{discountAmount:Number(row.discountAmount),netAmount:Number(row.totalPrice)-Number(row.discountAmount)}:{}), quantity: Number(row.quantity), unitPrice: Number(row.unitPrice), totalPrice: Number(row.totalPrice), createdAt: new Date(row.createdAt).toISOString(), ...(row.checkoutId ? { checkoutId: String(row.checkoutId) } : {}) };
  return row.kind === 'POKEMON'
    ? { id: row.id, kind: row.kind, pokemonId: Number(row.pokemonId), pokemonName: row.pokemonName, ...common }
    : { id: row.id, kind: row.kind, itemId: Number(row.itemId), itemName: row.itemName, ...common };
}
const PURCHASE_SELECT = `SELECT p.id, p.kind, p.pokemon_source_id AS pokemonId, pr.name AS pokemonName, p.item_source_id AS itemId, ir.name AS itemName,
  p.quantity, p.unit_price AS unitPrice, p.total_price AS totalPrice, p.discount_amount AS discountAmount, p.created_at AS createdAt, p.checkout_id AS checkoutId
  FROM purchases p
  LEFT JOIN pokemon_reference pr ON pr.source_id = p.pokemon_source_id
  LEFT JOIN item_reference ir ON ir.source_id = p.item_source_id`;
// level: 0 = not verified, 1 = basic, 2 = full
type Kyc = { level: number; status: string; updatedAt: string };
// KYC is an internal HTTP service with its own data. Never call it inside a database transaction.
async function fetchKyc(userId: string): Promise<Kyc> {
  const controller = new AbortController(); const timer = setTimeout(() => controller.abort(), kycTimeoutMs);
  try {
    const response = await fetch(`${kycBaseUrl}/kyc/v1/users/${encodeURIComponent(userId)}`, { signal: controller.signal, headers: { Authorization: `Bearer ${kycApiKey}` } });
    if (response.status === 404) return { level: 0, status: 'ACTIVE', updatedAt: new Date().toISOString() };
    if (!response.ok) throw new Error(`kyc status ${response.status}`);
    const body = await response.json() as Row;
    if (![0, 1, 2].includes(body.level as number) || typeof body.status !== 'string') throw new Error('kyc invalid body');
    return { level: body.level as number, status: body.status, updatedAt: String(body.updatedAt ?? new Date().toISOString()) };
  } catch (error) {
    log({ severity: 'warn', message: 'KYC service call failed', reason: (error as Error).message });
    throw new AppError(503, 'DEPENDENCY_UNAVAILABLE', 'KYC service is temporarily unavailable');
  } finally { clearTimeout(timer); }
}
// Pre-fetches the caller's KYC level only when the listing needs one, so NONE-level products keep working while
// KYC is down (fail closed only above NONE). The failure is deferred so earlier checks (duplicate, 404, not-for-sale)
// keep their documented order; call the returned function at the KYC step inside the transaction.
async function prefetchKyc(listingSql: string, listingId: number, userId: string): Promise<() => Kyc | null> {
  const [rows] = await pool.query(listingSql, [listingId]);
  const required = Number((rows as Row[])[0]?.required ?? 0);
  // Every purchase looks the account up, because an account under review cannot buy anything. Level-0 listings
  // still fail open when KYC is down (nothing to enforce); listings above 0 fail closed. Errors are deferred so
  // earlier checks (duplicate, 404, not-for-sale) keep their documented order.
  try { const kyc = await fetchKyc(userId); return () => kyc; } catch (error) { return required === 0 ? () => null : () => { throw error; }; }
}
function assertKyc(kyc: Kyc | null, required: number, label: string) {
  if (kyc?.status === 'PENDING_REVIEW') throw new AppError(403, 'KYC_PENDING_REVIEW', 'Your identity verification is under review. Purchases are unavailable until it is approved.');
  if (required === 0) return;
  if (!kyc || kyc.status !== 'ACTIVE' || kyc.level < required) throw new AppError(403, 'KYC_LEVEL_REQUIRED', `This ${label} requires a higher verification level`, [{ required, current: kyc?.level ?? 0 }]);
}
async function submitKyc(userId: string, body: unknown): Promise<Kyc> {
  const controller = new AbortController(); const timer = setTimeout(() => controller.abort(), kycTimeoutMs);
  try {
    const response = await fetch(`${kycBaseUrl}/kyc/v1/users/${encodeURIComponent(userId)}/submissions`, { method: 'POST', signal: controller.signal, headers: { Authorization: `Bearer ${kycApiKey}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const payload = await response.json().catch(() => ({})) as Row;
    if (response.status === 400 && payload.error?.code === 'validation_error') throw new AppError(400, 'VALIDATION_ERROR', 'Request validation failed', Array.isArray(payload.error.details) ? payload.error.details : []);
    if (response.status === 409 && payload.error?.code === 'already_pending') throw new AppError(409, 'KYC_ALREADY_PENDING', 'A verification request is already under review');
    if (response.status === 409 && payload.error?.code === 'already_verified') throw new AppError(409, 'KYC_ALREADY_VERIFIED', 'This account is already verified');
    if (response.status !== 202 || ![0, 1, 2].includes(payload.level) || typeof payload.status !== 'string') throw new Error(`kyc submission ${response.status}`);
    return { level: payload.level as number, status: payload.status, updatedAt: String(payload.updatedAt ?? new Date().toISOString()) };
  } catch (error) {
    if (error instanceof AppError) throw error;
    log({ severity: 'warn', message: 'KYC submission failed', reason: (error as Error).message });
    throw new AppError(503, 'DEPENDENCY_UNAVAILABLE', 'KYC service is temporarily unavailable');
  } finally { clearTimeout(timer); }
}
function asTopUp(row: Row) { return { topUpId: row.top_up_id, amount: Number(row.amount_baht), status: row.status, providerPaymentId: row.provider_payment_id ?? null, createdAt: new Date(row.created_at).toISOString(), updatedAt: new Date(row.updated_at).toISOString() }; }

app.use((req, res, next) => {
  const id = requestId(req); res.locals.requestId = id; res.setHeader('X-Request-Id', id);
  const start = Date.now();
  res.on('finish', () => {
    observeRequest(req.method, req.route?.path, res.statusCode, (Date.now() - start) / 1000);
    if (req.route?.path !== '/metrics') log({ severity: 'info', requestId: id, method: req.method, route: req.route?.path ?? req.path, statusCode: res.statusCode, durationMs: Date.now() - start });
  });
  next();
});
app.use((req, res, next) => {
  const origin = req.header('origin');
  if (origin === 'http://localhost:8081' || origin === 'http://127.0.0.1:8081') {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-Request-Id');
    res.setHeader('Access-Control-Expose-Headers', 'X-Request-Id, Location');
  }
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});
app.use((req, _res, next) => {
  if (req.method === 'POST' && ['/pokemart/v1/auth/login', '/pokemart/v1/purchases', '/pokemart/v1/wallet/top-ups', '/pokemart/v1/kyc/submissions'].includes(req.path) && !req.is('application/json')) return next(new AppError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Content-Type must be application/json'));
  next();
});
app.use(express.json({ strict: false }));

app.get('/health', (_req, res) => res.json({ status: 'ok' }));
// Operational endpoint for Prometheus; intentionally not part of the OpenAPI contract.
app.get('/metrics', async (_req, res) => {
  res.set('Content-Type', registry.contentType);
  res.send(await registry.metrics());
});
app.get('/ready', async (_req, res) => {
  try {
    await pool.query('SELECT 1');
    const [rows] = await pool.query('SELECT COUNT(*) AS count FROM listings WHERE pokemon_source_id IS NOT NULL');
    const [userRows] = await pool.query('SELECT COUNT(*) AS count FROM users');
    if (Number((rows as Row[])[0].count) === 0 || Number((userRows as Row[])[0].count) === 0) {
      return res.status(503).json({ status: 'not_ready', checks: { mysql: 'uninitialized' } });
    }
    return res.json({ status: 'ready', checks: { mysql: 'ok' } });
  } catch { return res.status(503).json({ status: 'not_ready', checks: { mysql: 'unavailable' } }); }
});

app.post('/pokemart/v1/auth/login', async (req, res, next) => {
  try {
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)
      || Object.keys(req.body).some((field) => field !== 'email' && field !== 'password')) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Request validation failed', [{ field: 'body', message: 'must contain only email and password' }]);
    }
    const { email, password } = req.body as Record<string, unknown>;
    if (typeof email !== 'string' || Buffer.byteLength(email) > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())
      || typeof password !== 'string' || Buffer.byteLength(password) < 1 || Buffer.byteLength(password) > 128) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Request validation failed', [{ field: 'credentials', message: 'email and password must be valid' }]);
    }
    const normalizedEmail = email.trim().toLowerCase();
    const [rows] = await pool.query('SELECT user_id AS userId, email, display_name AS displayName, password_hash AS passwordHash, is_active AS isActive FROM users WHERE email=? LIMIT 1', [normalizedEmail]);
    const user = (rows as Row[])[0];
    const matches = await passwordMatches(password, typeof user?.passwordHash === 'string' ? user.passwordHash : demoPasswordHash);
    if (!user || !matches || !user.isActive) throw new AppError(401, 'INVALID_CREDENTIALS', 'Email or password is incorrect');
    const session = await openSession(pool, user.userId);
    res.json({
      accessToken: createAccessToken(user.userId, session.sessionId),
      refreshToken: session.refreshToken,
      tokenType: 'Bearer',
      expiresIn: accessTokenLifetimeSeconds,
      user: { userId: user.userId, email: user.email, displayName: user.displayName },
    });
  } catch (error) { next(error); }
});
app.get('/pokemart/v1/auth/me', authenticate, (req, res) => {
  res.json({ user: res.locals.user });
});

function refreshTokenBody(body: unknown): string | undefined {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return undefined;
  const value = (body as Record<string, unknown>).refreshToken;
  return typeof value === 'string' && value.length >= 20 && value.length <= 256 ? value : undefined;
}

// Rotates the refresh token. Failure cases all return the same 401 so the response does not reveal which check failed.
app.post('/pokemart/v1/auth/refresh', async (req, res, next) => {
  const invalid = () => new AppError(401, 'INVALID_REFRESH_TOKEN', 'The refresh token is not valid. Sign in again.');
  let reused = false;
  const connection = await pool.getConnection();
  try {
    const raw = refreshTokenBody(req.body);
    if (!raw) throw invalid();
    await connection.beginTransaction();
    const [rows] = await connection.query(
      `SELECT t.token_id AS tokenId, t.used_at AS usedAt, s.session_id AS sessionId, s.user_id AS userId,
              s.revoked_at AS revokedAt, s.expires_at AS expiresAt, s.idle_expires_at AS idleExpiresAt, u.is_active AS isActive
       FROM auth_refresh_tokens t
       JOIN auth_sessions s ON s.session_id = t.session_id
       JOIN users u ON u.user_id = s.user_id
       WHERE t.token_hash = ? FOR UPDATE`,
      [hashRefreshToken(raw)],
    );
    const row = (rows as Row[])[0];
    const now = utcNow();
    if (!row || row.revokedAt || !row.isActive || new Date(row.expiresAt) <= now || new Date(row.idleExpiresAt) <= now) {
      await connection.rollback();
      throw invalid();
    }
    if (row.usedAt) {
      const sinceUse = now.getTime() - new Date(row.usedAt).getTime();
      if (sinceUse <= refreshReuseGraceMs) {
        // A second tab racing the first: it already holds the successor cookie, so answer with an access token only.
        await connection.commit();
        return res.json({ accessToken: createAccessToken(row.userId, row.sessionId), refreshToken: null, tokenType: 'Bearer', expiresIn: accessTokenLifetimeSeconds });
      }
      // Outside the grace window the old token is being used again: treat it as theft and end the session.
      await connection.query("UPDATE auth_sessions SET revoked_at = ?, revoke_reason = 'ROTATION_REUSE' WHERE session_id = ? AND revoked_at IS NULL", [now, row.sessionId]);
      await connection.commit();
      reused = true;
      throw invalid();
    }
    const successor = newRefreshToken();
    await connection.query('UPDATE auth_refresh_tokens SET used_at = ? WHERE token_id = ?', [now, row.tokenId]);
    await connection.query('INSERT INTO auth_refresh_tokens (token_id, session_id, token_hash, issued_at) VALUES (?, ?, ?, ?)', [crypto.randomUUID(), row.sessionId, successor.hash, now]);
    const idle = new Date(Math.min(now.getTime() + refreshIdleTtlSeconds * 1000, new Date(row.expiresAt).getTime()));
    await connection.query('UPDATE auth_sessions SET last_used_at = ?, idle_expires_at = ? WHERE session_id = ?', [now, idle, row.sessionId]);
    await connection.commit();
    res.json({ accessToken: createAccessToken(row.userId, row.sessionId), refreshToken: successor.raw, tokenType: 'Bearer', expiresIn: accessTokenLifetimeSeconds });
  } catch (error) {
    if (!reused) await connection.rollback().catch(() => undefined);
    if (reused) log({ severity: 'warn', event: 'refresh_token_reuse_detected', requestId: requestId(req) });
    next(error);
  } finally {
    connection.release();
  }
});

// Always 204, even for unknown or already revoked tokens, so the endpoint cannot be used to probe tokens.
app.post('/pokemart/v1/auth/logout', async (req, res, next) => {
  try {
    const raw = refreshTokenBody(req.body);
    if (raw) {
      await pool.query(
        "UPDATE auth_sessions s JOIN auth_refresh_tokens t ON t.session_id = s.session_id SET s.revoked_at = UTC_TIMESTAMP(3), s.revoke_reason = 'LOGOUT' WHERE t.token_hash = ? AND s.revoked_at IS NULL",
        [hashRefreshToken(raw)],
      );
    }
    res.status(204).end();
  } catch (error) { next(error); }
});

app.post('/pokemart/v1/auth/logout-all', authenticate, async (_req, res, next) => {
  try {
    await pool.query("UPDATE auth_sessions SET revoked_at = UTC_TIMESTAMP(3), revoke_reason = 'USER_REVOKED_ALL' WHERE user_id = ? AND revoked_at IS NULL", [userId(res)]);
    res.status(204).end();
  } catch (error) { next(error); }
});
app.get('/pokemart/v1/account-info', authenticate, async (_req, res, next) => {
  try {
    const id = userId(res);
    const [walletRows] = await pool.query('SELECT user_id AS userId, balance FROM user_wallet WHERE user_id=?', [id]);
    const wallet = (walletRows as Row[])[0];
    if (!wallet) throw new AppError(404, 'USER_NOT_FOUND', 'User not found');
    // Bootstrap must survive a KYC outage: report kyc as null instead of failing sign-in.
    const kyc = await fetchKyc(id).catch(() => null);
    res.json({ user: res.locals.user, wallet: { userId: wallet.userId, balance: Number(wallet.balance) }, kyc });
  } catch (error) { next(error); }
});
app.get('/pokemart/v1/catalog/pokemon', async (req, res, next) => {
  try {
    const { limit, offset } = pageParams(req, ['q', 'type', 'inStock']);
    const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
    const type = typeof req.query.type === 'string' ? req.query.type.trim().toLowerCase() : '';
    const inStock = req.query.inStock === 'true';
    if (q.length > 80 || type.length > 32 || (req.query.inStock !== undefined && req.query.inStock !== 'true' && req.query.inStock !== 'false')) throw new AppError(400, 'VALIDATION_ERROR', 'Request validation failed', [{ field: 'catalog filters', message: 'are invalid' }]);
    const conditions = ['l.active=TRUE']; const values: unknown[] = [];
    if (q) { conditions.push('(LOWER(r.name) LIKE ? OR CAST(r.source_id AS CHAR) LIKE ?)'); values.push(`%${q}%`, `%${q}%`); }
    if (type) { conditions.push('JSON_CONTAINS(r.types, JSON_QUOTE(?))'); values.push(type); }
    if (inStock) conditions.push('l.stock > 0');
    const where = conditions.join(' AND ');
    const [countRows] = await pool.query(`SELECT COUNT(*) AS count FROM listings l JOIN pokemon_reference r ON r.source_id=l.pokemon_source_id WHERE ${where}`, values);
    const [rows] = await pool.query(`SELECT r.source_id AS id, r.name, r.types, r.sprite_url AS spriteUrl, l.price, l.stock FROM listings l JOIN pokemon_reference r ON r.source_id=l.pokemon_source_id WHERE ${where} ORDER BY r.source_id ASC LIMIT ? OFFSET ?`, [...values, limit, offset]);
    res.json({ count: Number((countRows as Row[])[0].count), limit, offset, results: (rows as Row[]).map(asPokemon) });
  } catch (error) { next(error); }
});
app.get('/pokemart/v1/catalog/pokemon/:id', async (req, res, next) => {
  try {
    const id = pokemonId(req.params.id);
    const [rows] = await pool.query(`SELECT r.source_id AS id, r.name, r.types, r.sprite_url AS spriteUrl, l.price, l.stock,l.required_kyc_level AS requiredKycLevel FROM listings l JOIN pokemon_reference r ON r.source_id=l.pokemon_source_id WHERE l.active=TRUE AND r.source_id=?`, [id]);
    if (!(rows as Row[]).length) throw new AppError(404, 'POKEMON_NOT_FOUND', 'Pokémon not found');
    const row=(rows as Row[])[0]; res.json({...asPokemon(row),requiredKycLevel:row.requiredKycLevel});
  } catch (error) { next(error); }
});
app.get('/pokemart/v1/catalog/items/:id', async (req,res)=>{
  const id = positiveInt(/^[1-9]\d*$/.test(req.params.id) ? Number(req.params.id) : 0, 'id');
  const [items]=await pool.query('SELECT r.source_id AS id,r.name,r.category,r.sprite_url AS spriteUrl,l.price,l.stock,l.required_kyc_level AS requiredKycLevel FROM listings l JOIN item_reference r ON r.source_id=l.item_source_id WHERE l.active=TRUE AND r.source_id=?',[id]);
  const item=(items as Row[])[0];
  if(!item)throw new AppError(404,'ITEM_NOT_FOUND','Item not found');
  res.json(item);
});
app.get('/pokemart/v1/catalog/items', async (req, res, next) => {
  try {
    const { limit, offset } = pageParams(req, ['q', 'category', 'inStock']);
    const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
    const category = typeof req.query.category === 'string' ? req.query.category.trim().toLowerCase() : '';
    const inStock = req.query.inStock === 'true';
    if (q.length > 80 || category.length > 128 || (req.query.inStock !== undefined && req.query.inStock !== 'true' && req.query.inStock !== 'false')) throw new AppError(400, 'VALIDATION_ERROR', 'Request validation failed', [{ field: 'catalog filters', message: 'are invalid' }]);
    const conditions = ['l.active=TRUE']; const values: unknown[] = [];
    if (q) { conditions.push('(LOWER(r.name) LIKE ? OR CAST(r.source_id AS CHAR) LIKE ?)'); values.push(`%${q}%`, `%${q}%`); }
    if (category) { conditions.push('r.category=?'); values.push(category); }
    if (inStock) conditions.push('l.stock > 0');
    const where = conditions.join(' AND ');
    const [countRows] = await pool.query(`SELECT COUNT(*) AS count FROM listings l JOIN item_reference r ON r.source_id=l.item_source_id WHERE ${where}`, values);
    const [rows] = await pool.query(`SELECT r.source_id AS id, r.name, r.category, r.sprite_url AS spriteUrl, l.price, l.stock, l.required_kyc_level AS requiredKycLevel FROM listings l JOIN item_reference r ON r.source_id=l.item_source_id WHERE ${where} ORDER BY r.source_id LIMIT ? OFFSET ?`, [...values, limit, offset]);
    res.json({ count: Number((countRows as Row[])[0].count), limit, offset, results: rows });
  } catch (error) { next(error); }
});
app.get('/pokemart/v1/catalog/item-categories', async (_req, res, next) => {
  try {
    const [rows] = await pool.query('SELECT DISTINCT r.category FROM listings l JOIN item_reference r ON r.source_id=l.item_source_id WHERE l.active=TRUE AND r.category IS NOT NULL ORDER BY r.category');
    res.json({ categories: (rows as Row[]).map((row) => row.category) });
  } catch (error) { next(error); }
});
app.get('/pokemart/v1/wallet', authenticate, async (req, res, next) => {
  try { const id = userId(res); const [rows] = await pool.query('SELECT user_id AS userId, balance FROM user_wallet WHERE user_id=?', [id]); if (!(rows as Row[]).length) throw new AppError(404, 'USER_NOT_FOUND', 'User not found'); res.json((rows as Row[])[0]); } catch (error) { next(error); }
});
app.get('/pokemart/v1/kyc/status', authenticate, async (_req, res, next) => {
  try {
    res.json(await fetchKyc(userId(res)));
  } catch (error) { next(error); }
});
app.post('/pokemart/v1/kyc/submissions', authenticate, async (req, res, next) => {
  try { res.status(202).json(await submitKyc(userId(res), req.body)); } catch (error) { next(error); }
});
app.get('/pokemart/v1/inventory', authenticate, async (req, res, next) => {
  try { const id = userId(res); const [rows] = await pool.query(`SELECT i.pokemon_source_id AS pokemonId, r.name, i.quantity FROM user_inventory i JOIN pokemon_reference r ON r.source_id=i.pokemon_source_id WHERE i.user_id=? ORDER BY i.pokemon_source_id`, [id]); const results = (rows as Row[]).map((row) => ({ ...row, quantity: Number(row.quantity) })); res.json({ count: results.length, results }); } catch (error) { next(error); }
});
app.get('/pokemart/v1/purchases', authenticate, async (req, res, next) => {
  try {
    const id = userId(res); const { limit, offset } = pageParams(req, ['kind']);
    const kind = req.query.kind;
    if (kind !== undefined && kind !== 'POKEMON' && kind !== 'ITEM') throw new AppError(400, 'VALIDATION_ERROR', 'Request validation failed', [{ field: 'kind', message: 'must be POKEMON or ITEM' }]);
    const filter = kind === undefined ? '' : ' AND p.kind=?'; const filterValues = kind === undefined ? [] : [kind];
    const [countRows] = await pool.query(`SELECT COUNT(*) AS count FROM purchases p WHERE p.user_id=?${filter}`, [id, ...filterValues]);
    const [rows] = await pool.query(`${PURCHASE_SELECT} WHERE p.user_id=?${filter} ORDER BY p.created_at DESC, p.id DESC LIMIT ? OFFSET ?`, [id, ...filterValues, limit, offset]);
    res.json({ count: Number((countRows as Row[])[0].count), limit, offset, results: (rows as Row[]).map(asPurchase) });
  } catch (error) { next(error); }
});
app.get('/pokemart/v1/purchases/:id', authenticate, async (req, res, next) => {
  try {
    const id = userId(res); const purchaseId = req.params.id;
    if (typeof purchaseId !== 'string' || !validUuid.test(purchaseId)) throw new AppError(400, 'VALIDATION_ERROR', 'Request validation failed', [{ field: 'id', message: 'must be a UUID' }]);
    const [rows] = await pool.query(`${PURCHASE_SELECT} WHERE p.user_id=? AND p.id=?`, [id, purchaseId]);
    if (!(rows as Row[]).length) throw new AppError(404, 'PURCHASE_NOT_FOUND', 'Purchase not found'); res.json(asPurchase((rows as Row[])[0]));
  } catch (error) { next(error); }
});
app.get('/pokemart/v1/purchases/:id/shipment', authenticate, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = userId(res);
    const purchaseId = req.params.id;
    if (typeof purchaseId !== 'string' || !validUuid.test(purchaseId)) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Request validation failed', [{ field: 'id', message: 'must be a UUID' }]);
    }
    const [purchaseRows] = await pool.query('SELECT id FROM purchases WHERE user_id=? AND id=?', [id, purchaseId]);
    if (!(purchaseRows as Row[]).length) {
      throw new AppError(404, 'PURCHASE_NOT_FOUND', 'Purchase not found');
    }
    const [shipmentRows] = await pool.query('SELECT * FROM shipments WHERE purchase_id=?', [purchaseId]);
    if (!(shipmentRows as Row[]).length) {
      // Legacy or missing shipment row fallback
      return res.json({
        purchaseId,
        orderStatus: 'ORDER_PLACED',
        processingStatus: 'PENDING',
        deliveryStatus: 'WAITING_FOR_SHIPMENT',
        trackingNumber: null,
        attemptCount: 0,
        lastError: null,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });
    }
    const s = (shipmentRows as Row[])[0];
    res.json({
      purchaseId: s.purchase_id,
      orderStatus: 'ORDER_PLACED',
      processingStatus: s.processing_status,
      deliveryStatus: s.delivery_status,
      trackingNumber: s.tracking_number ?? null,
      attemptCount: Number(s.attempt_count),
      lastError: s.last_error_message ?? null,
      createdAt: new Date(s.created_at).toISOString(),
      updatedAt: new Date(s.updated_at).toISOString(),
    });
  } catch (error) { next(error); }
});

// Pokémon and items are bought through the same flow. These fixed names are the only parts that differ
// (never user input, so interpolating them into SQL is safe).
const PRODUCTS = {
  pokemon: { column: 'pokemon_source_id', reference: 'pokemon_reference', notFound: ['POKEMON_NOT_FOUND', 'Pokémon not found'], notForSale: ['POKEMON_NOT_FOR_SALE', 'Pokémon is not for sale'], kycLabel: 'Pokémon' },
  item: { column: 'item_source_id', reference: 'item_reference', notFound: ['ITEM_NOT_FOUND', 'Item not found'], notForSale: ['ITEM_NOT_FOR_SALE', 'Item is not for sale'], kycLabel: 'item' },
} as const;

type PurchaseLine = { purchaseId: string; kind: 'pokemon' | 'item'; productId: number; quantity: number };
// Validates one purchase body. A checkout calls it per line and prefixes the reported field path.
function parsePurchaseLine(body: unknown, withId = true): PurchaseLine {
  const invalid = (field: string, message: string) => new AppError(400, 'VALIDATION_ERROR', 'Request validation failed', [{ field, message }]);
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw invalid('body', 'must be an object');
  const candidate = body as Row;
  if (Object.keys(candidate).some((field) => (!['purchaseId','quoteId','couponCode'].includes(field) || !withId) && field !== 'pokemonId' && field !== 'itemId' && field !== 'quantity')) throw invalid('body', 'contains unknown fields');
  if (withId && (typeof candidate.purchaseId !== 'string' || !validUuid.test(candidate.purchaseId))) throw invalid('purchaseId', 'must be a UUID');
  if (candidate.pokemonId !== undefined && candidate.itemId !== undefined) throw invalid('body', 'provide either pokemonId or itemId, not both');
  const kind = candidate.itemId !== undefined ? 'item' : 'pokemon';
  const productId = kind === 'item' ? positiveInt(candidate.itemId, 'itemId') : positiveInt(candidate.pokemonId, 'pokemonId');
  const quantity = positiveInt(candidate.quantity, 'quantity', 99);
  return { purchaseId: withId ? (candidate.purchaseId as string) : '', kind, productId, quantity };
}

async function createPurchase(userId: string, body: unknown): Promise<Row> {
  const { purchaseId, kind, productId, quantity } = parsePurchaseLine(body);
  const product = PRODUCTS[kind];
  const kycGate = await prefetchKyc(`SELECT required_kyc_level AS required FROM listings WHERE ${product.column}=?`, productId, userId); // before a pool connection is taken
  const connection = await pool.getConnection();
  try {
    await connection.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
    await connection.beginTransaction();
    const [listings] = await connection.query(`SELECT l.price, l.stock, l.active, l.required_kyc_level, r.name FROM listings l JOIN ${product.reference} r ON r.source_id=l.${product.column} WHERE l.${product.column}=? FOR UPDATE`, [productId]);
    const listing = (listings as Row[])[0];
    const [existingPurchases] = await connection.query('SELECT id FROM purchases WHERE id=?', [purchaseId]);
    if ((existingPurchases as Row[]).length) throw new AppError(409, 'PURCHASE_DUPLICATE', 'Purchase ID has already been processed');
    const [references] = await connection.query(`SELECT source_id FROM ${product.reference} WHERE source_id=?`, [productId]);
    if (!(references as Row[]).length) throw new AppError(404, product.notFound[0], product.notFound[1]);
    if (!listing || !listing.active) throw new AppError(409, product.notForSale[0], product.notForSale[1]);
    assertKyc(kycGate(), Number(listing.required_kyc_level ?? 0), product.kycLabel);
    if (Number(listing.stock) < quantity) throw new AppError(409, 'INSUFFICIENT_STOCK', 'Insufficient stock');
    const [wallets] = await connection.query('SELECT balance FROM user_wallet WHERE user_id=? FOR UPDATE', [userId]);
    const wallet = (wallets as Row[])[0]; const total = Number(listing.price) * quantity;
    const pricing=await price(connection,userId,[{kind,productId,quantity}],kycGate(),body as Row,{kind:'PURCHASE',id:purchaseId});
    if (!wallet || Number(wallet.balance) < pricing.summary.netTotal) throw new AppError(422, 'INSUFFICIENT_FUNDS', 'Insufficient funds');
    const createdAt = new Date();
    await connection.query(`INSERT INTO purchases (id,user_id,${product.column},quantity,unit_price,total_price,created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`, [purchaseId, userId, productId, quantity, listing.price, total, createdAt]);
    await connection.query('INSERT INTO shipments (purchase_id, processing_status, delivery_status, attempt_count, next_attempt_at, created_at, updated_at) VALUES (?, "PENDING", "WAITING_FOR_SHIPMENT", 0, ?, ?, ?)', [purchaseId, createdAt, createdAt, createdAt]);
    await connection.query(`UPDATE listings SET stock=stock-? WHERE ${product.column}=?`, [quantity, productId]);
    await recordSale(connection,userId,'PURCHASE',purchaseId,total,createdAt,pricing.summary.discountTotal);
    if(pricing.summary.discountTotal)await connection.execute('UPDATE purchases SET discount_amount=? WHERE id=?',[pricing.summary.discountTotal,purchaseId]);
    await connection.query(`INSERT INTO user_inventory (user_id,${product.column},quantity) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE quantity=quantity+VALUES(quantity)`, [userId, productId, quantity]);
    await appendOutboxEvent(connection, { type: 'order.placed', userId, referenceId: purchaseId, occurredAt: createdAt, data: { purchaseId, lineCount: 1, totalPrice: pricing.summary.netTotal } });
    const response = asPurchase({ discountAmount:pricing.summary.discountTotal,id: purchaseId, kind: kind === 'item' ? 'ITEM' : 'POKEMON', pokemonId: productId, pokemonName: listing.name, itemId: productId, itemName: listing.name, quantity, unitPrice: listing.price, totalPrice: total, createdAt });
    await connection.commit(); return response;
  } catch (error) {
    await connection.rollback();
    if (isDuplicateEntry(error)) throw new AppError(409, 'PURCHASE_DUPLICATE', 'Purchase ID has already been processed');
    throw error;
  } finally { connection.release(); }
}
app.post('/pokemart/v1/purchases', authenticate, async (req, res, next) => {
  try {
    const result = await createPurchase(userId(res), req.body);
    res.setHeader('Location', `/pokemart/v1/purchases/${result.id}`); res.status(201).json(result);
  } catch (error) { next(error); }
});
// A checkout buys a whole bag as one unit: every line is validated and written in ONE transaction, so it either
// all commits or nothing changes (stock, wallet, inventory, purchases, shipments). The client-generated checkoutId is
// the idempotency key AND the order id (Stripe-style):
//   - same id + same bag  -> the stored 201 body is replayed (header Idempotent-Replayed: true), nothing is written again;
//   - same id + another bag, or another user's id -> 409 CHECKOUT_ID_CONFLICT;
//   - two identical requests at once -> the second waits on the checkouts primary key, then replays the first's answer.
// The checkouts row is written inside the transaction, so a rejected checkout leaves no row and its id stays usable.
// Purchase ids of the lines are generated here; each line still has its own purchase and shipment row, tagged with checkout_id.
const MAX_CHECKOUT_LINES = 20;
type CheckoutResult = { replayed: boolean; body: Row };

function parseCheckout(body: unknown): { checkoutId: string; lines: PurchaseLine[] } {
  const invalid = (field: string, message: string) => new AppError(400, 'VALIDATION_ERROR', 'Request validation failed', [{ field, message }]);
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw invalid('body', 'must be an object');
  const candidate = body as Row;
  if (Object.keys(candidate).some((field) => !['checkoutId','lines','quoteId','couponCode'].includes(field))) throw invalid('body', 'contains unknown fields');
  if (typeof candidate.checkoutId !== 'string' || !validUuid.test(candidate.checkoutId)) throw invalid('checkoutId', 'must be a UUID');
  if (!Array.isArray(candidate.lines) || candidate.lines.length < 1 || candidate.lines.length > MAX_CHECKOUT_LINES) throw invalid('lines', `must be an array of 1 to ${MAX_CHECKOUT_LINES} lines`);
  const lines = candidate.lines.map((raw: unknown, index: number): PurchaseLine => {
    try { return parsePurchaseLine(raw, false); } catch (error) {
      if (error instanceof AppError && error.status === 400) throw new AppError(400, 'VALIDATION_ERROR', 'Request validation failed', (error.details as Row[]).map((d) => ({ ...d, field: `lines[${index}]${d.field === 'body' ? '' : `.${d.field}`}` })));
      throw error;
    }
  });
  const seen = new Set<string>();
  lines.forEach((line, index) => {
    const key = `${line.kind}:${line.productId}`;
    if (seen.has(key)) throw invalid(`lines[${index}]`, 'repeats a product from an earlier line; merge the quantities');
    seen.add(key);
  });
  return { checkoutId: candidate.checkoutId.toLowerCase(), lines };
}
// The same bag always hashes the same, whatever the order of its lines.
function checkoutHash(lines: PurchaseLine[]): string {
  const normalized = lines.map((line) => `${line.kind}:${line.productId}:${line.quantity}`).sort().join(',');
  return crypto.createHash('sha256').update(normalized).digest('hex');
}
const checkoutConflict = () => new AppError(409, 'CHECKOUT_ID_CONFLICT', 'Checkout ID was already used for a different order');
async function findStoredCheckout(checkoutId: string, userId: string, hash: string): Promise<CheckoutResult | null> {
  const [rows] = await pool.query('SELECT user_id, request_hash, response_json FROM checkouts WHERE id=?', [checkoutId]);
  const row = (rows as Row[])[0];
  if (!row) return null;
  if (row.user_id !== userId || row.request_hash !== hash) throw checkoutConflict();
  return { replayed: true, body: typeof row.response_json === 'string' ? JSON.parse(row.response_json) : row.response_json };
}

async function createCheckout(userId: string, body: unknown): Promise<CheckoutResult> {
  const { checkoutId, lines } = parseCheckout(body);
  const code=coupon(body as Row);
  const hash = code?crypto.createHash('sha256').update(checkoutHash(lines)+code).digest('hex'):checkoutHash(lines);
  const stored = await findStoredCheckout(checkoutId, userId, hash);
  if (stored) return stored;
  // KYC is an HTTP call: do it before a pool connection is taken. Fail closed only when some line needs a level.
  let highestRequired = 0;
  for (const kind of ['pokemon', 'item'] as const) {
    const ids = lines.filter((line) => line.kind === kind).map((line) => line.productId);
    if (!ids.length) continue;
    const [rows] = await pool.query(`SELECT COALESCE(MAX(required_kyc_level), 0) AS required FROM listings WHERE ${PRODUCTS[kind].column} IN (?)`, [ids]);
    highestRequired = Math.max(highestRequired, Number((rows as Row[])[0]?.required ?? 0));
  }
  let kycGate: () => Kyc | null;
  try { const kyc = await fetchKyc(userId); kycGate = () => kyc; } catch (error) { kycGate = highestRequired === 0 ? () => null : () => { throw error; }; }

  const connection = await pool.getConnection();
  let claimed = false;
  try {
    await connection.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
    await connection.beginTransaction();
    // Claim the id first. A second identical request blocks here until the first commits or rolls back.
    await connection.query('INSERT INTO checkouts (id, user_id, request_hash) VALUES (?, ?, ?)', [checkoutId, userId, hash]);
    claimed = true;
    // Lock listings in one global order (pokemon before item, then by id) so two bags can never deadlock.
    // Single purchases lock listing then wallet, and so does this, so the order is consistent everywhere.
    const listings = new Map<string, Row | undefined>();
    const lockOrder = [...lines].sort((a, b) => (a.kind === b.kind ? a.productId - b.productId : a.kind === 'pokemon' ? -1 : 1));
    for (const line of lockOrder) {
      const product = PRODUCTS[line.kind];
      const [rows] = await connection.query(`SELECT l.price, l.stock, l.active, l.required_kyc_level, r.name FROM listings l JOIN ${product.reference} r ON r.source_id=l.${product.column} WHERE l.${product.column}=? FOR UPDATE`, [line.productId]);
      listings.set(`${line.kind}:${line.productId}`, (rows as Row[])[0]);
    }
    const at = (line: PurchaseLine) => listings.get(`${line.kind}:${line.productId}`);
    const where = (index: number, line: PurchaseLine) => [{ field: `lines[${index}]`, message: `${line.kind}Id ${line.productId}` }];
    // Checks run one phase at a time over the WHOLE bag, so the documented priority (not found, not for sale, KYC, stock,
    // funds) holds for a bag as it does for one purchase, and the result never depends on the order of the lines.
    // Within a phase the first failing line in request order decides the error.
    for (const [index, line] of lines.entries()) {
      if (at(line)) continue;
      const product = PRODUCTS[line.kind];
      const [references] = await connection.query(`SELECT source_id FROM ${product.reference} WHERE source_id=?`, [line.productId]);
      if (!(references as Row[]).length) throw new AppError(404, product.notFound[0], product.notFound[1], where(index, line));
    }
    for (const [index, line] of lines.entries()) {
      if (!at(line)?.active) { const product = PRODUCTS[line.kind]; throw new AppError(409, product.notForSale[0], product.notForSale[1], where(index, line)); }
    }
    const kyc = kycGate();
    for (const line of lines) assertKyc(kyc, Number((at(line) as Row).required_kyc_level ?? 0), PRODUCTS[line.kind].kycLabel);
    for (const [index, line] of lines.entries()) {
      if (Number((at(line) as Row).stock) < line.quantity) throw new AppError(409, 'INSUFFICIENT_STOCK', 'Insufficient stock', where(index, line));
    }
    const total = lines.reduce((sum, line) => sum + Number((at(line) as Row).price) * line.quantity, 0);
    const [wallets] = await connection.query('SELECT balance FROM user_wallet WHERE user_id=? FOR UPDATE', [userId]);
    const wallet = (wallets as Row[])[0];
    const pricing=await price(connection,userId,lines,kyc,body as Row,{kind:'CHECKOUT',id:checkoutId});
    if (!wallet || Number(wallet.balance) < pricing.summary.netTotal) throw new AppError(422, 'INSUFFICIENT_FUNDS', 'Insufficient funds');

    const createdAt = new Date(); const purchases: Row[] = [];
    for (const line of lines) {
      const product = PRODUCTS[line.kind]; const listing = at(line) as Row;
      const purchaseId = crypto.randomUUID(); const lineTotal = Number(listing.price) * line.quantity;
      await connection.query(`INSERT INTO purchases (id,user_id,${product.column},quantity,unit_price,total_price,checkout_id,created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, [purchaseId, userId, line.productId, line.quantity, listing.price, lineTotal, checkoutId, createdAt]);
      await connection.query('INSERT INTO shipments (purchase_id, processing_status, delivery_status, attempt_count, next_attempt_at, created_at, updated_at) VALUES (?, "PENDING", "WAITING_FOR_SHIPMENT", 0, ?, ?, ?)', [purchaseId, createdAt, createdAt, createdAt]);
      await connection.query(`UPDATE listings SET stock=stock-? WHERE ${product.column}=?`, [line.quantity, line.productId]);
      await connection.query(`INSERT INTO user_inventory (user_id,${product.column},quantity) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE quantity=quantity+VALUES(quantity)`, [userId, line.productId, line.quantity]);
      const discountAmount=pricing.lines[purchases.length].discountAmount;
      if(discountAmount)await connection.execute('UPDATE purchases SET discount_amount=? WHERE id=?',[discountAmount,purchaseId]);
      purchases.push(asPurchase({ discountAmount,id: purchaseId, kind: line.kind === 'item' ? 'ITEM' : 'POKEMON', pokemonId: line.productId, pokemonName: listing.name, itemId: line.productId, itemName: listing.name, quantity: line.quantity, unitPrice: listing.price, totalPrice: lineTotal, createdAt, checkoutId }));
    }
    await recordSale(connection,userId,'CHECKOUT',checkoutId,total,createdAt,pricing.summary.discountTotal);
    const response = { checkoutId, purchases,...((body as Row).quoteId?{summary:pricing.summary}:{}) };
    await connection.query('UPDATE checkouts SET response_json=? WHERE id=?', [JSON.stringify(response), checkoutId]);
    await appendOutboxEvent(connection, { type: 'order.placed', userId, referenceId: checkoutId, occurredAt: createdAt, data: { checkoutId, lineCount: lines.length, totalPrice: pricing.summary.netTotal } });
    await connection.commit();
    return { replayed: false, body: response };
  } catch (error) {
    await connection.rollback();
    // Lost the race for the id: the other request has committed by now, so answer what it answered (or refuse a different bag).
    if (!claimed && isDuplicateEntry(error)) {
      const winner = await findStoredCheckout(checkoutId, userId, hash);
      if (winner) return winner;
    }
    throw error;
  } finally { connection.release(); }
}
app.post('/pokemart/v1/checkout-quotes',authenticate,async(req,res)=>{
  if(!req.body||Object.keys(req.body).some(k=>!['lines','couponCode'].includes(k)))throw new AppError(400,'VALIDATION_ERROR','Invalid quote');
  const {lines}=parseCheckout({...req.body,checkoutId:crypto.randomUUID()});
  const user=userId(res);
  const kyc=await fetchKyc(user).catch(()=>null);
  const {transaction}=await import('./commerce.js');
  res.json(await transaction(pool,db=>price(db,user,lines,kyc,req.body)));
});
app.get('/pokemart/v1/checkouts/:id',authenticate,async(req,res)=>{
  const [records]=await pool.query('SELECT response_json FROM checkouts WHERE id=? AND user_id=?',[req.params.id,userId(res)]);
  const stored=(records as Row[])[0]?.response_json;
  if(!stored)throw new AppError(404,'CHECKOUT_NOT_FOUND','Checkout not found');
  res.json(stored);
});
app.post('/pokemart/v1/checkouts', authenticate, async (req, res, next) => {
  try {
    const result = await createCheckout(userId(res), req.body);
    if (result.replayed) res.setHeader('Idempotent-Replayed', 'true');
    res.status(201).json(result.body);
  } catch (error) { next(error); }
});
app.get('/pokemart/v1/items/inventory', authenticate, async (req, res, next) => {
  try {
    const [rows] = await pool.query('SELECT i.item_source_id AS itemId, r.name, i.quantity FROM user_inventory i JOIN item_reference r ON r.source_id=i.item_source_id WHERE i.user_id=? ORDER BY i.item_source_id', [userId(res)]);
    const results = (rows as Row[]).map((row) => ({ ...row, quantity: Number(row.quantity) }));
    res.json({ count: results.length, results });
  } catch (error) { next(error); }
});

// Inbox (specs/13-notifications.md, section 9). Rows are written by notification-service; this API reads them, groups the
// shipment events of one checkout into one entry (same type and group_key), and sets read_at. Every query filters by the
// caller's user_id, so another user's id is simply "not found". Each row keeps its own event for audit.
const INBOX_GROUPS = 'SELECT MIN(id) AS id, type, COALESCE(group_key, id) AS gk, COUNT(*) AS itemCount, SUM(read_at IS NULL) AS unread, MAX(read_at) AS lastReadAt, MAX(created_at) AS createdAt, MAX(reference_id) AS referenceId, MIN(title) AS title, MIN(body) AS body FROM notifications WHERE user_id=? GROUP BY type, gk';
const GROUP_TEXT: Record<string, { title: string; body: (n: number) => string }> = {
  'shipment.label_created': { title: 'Shipping labels created', body: (n) => `${n} items in this order have labels` },
  'shipment.delivered': { title: 'Delivered', body: (n) => `${n} items in this order have arrived` },
  'shipment.failed': { title: 'Shipment failed', body: (n) => `${n} items in this order could not be shipped` },
};
function asInboxEntry(row: Row) {
  const count = Number(row.itemCount);
  const grouped = count > 1 && GROUP_TEXT[String(row.type)];
  const text = grouped ? { title: GROUP_TEXT[String(row.type)].title, body: GROUP_TEXT[String(row.type)].body(count) } : { title: String(row.title), body: String(row.body) };
  return {
    id: row.id,
    type: row.type,
    title: text.title,
    body: text.body,
    // A group points at its checkout; a single event points at its own purchase or checkout.
    referenceId: grouped ? row.gk : row.referenceId,
    itemCount: count,
    createdAt: new Date(row.createdAt).toISOString(),
    readAt: Number(row.unread) === 0 && row.lastReadAt ? new Date(row.lastReadAt).toISOString() : null,
  };
}
app.get('/pokemart/v1/notifications', authenticate, async (req, res, next) => {
  try {
    const id = userId(res); const { limit, offset } = pageParams(req);
    const [countRows] = await pool.query('SELECT COUNT(*) AS count, SUM(unread > 0) AS unreadGroups FROM (SELECT SUM(read_at IS NULL) AS unread FROM notifications WHERE user_id=? GROUP BY type, COALESCE(group_key, id)) g', [id]);
    const [rows] = await pool.query(`SELECT * FROM (${INBOX_GROUPS}) g ORDER BY createdAt DESC, id DESC LIMIT ? OFFSET ?`, [id, limit, offset]);
    const counts = (countRows as Row[])[0];
    res.json({ count: Number(counts.count), unreadCount: Number(counts.unreadGroups ?? 0), limit, offset, results: (rows as Row[]).map(asInboxEntry) });
  } catch (error) { next(error); }
});
app.post('/pokemart/v1/notifications/read-all', authenticate, async (_req, res, next) => {
  try { await pool.query('UPDATE notifications SET read_at=NOW(3) WHERE user_id=? AND read_at IS NULL', [userId(res)]); res.status(204).end(); } catch (error) { next(error); }
});
app.post('/pokemart/v1/notifications/:id/read', authenticate, async (req, res, next) => {
  try {
    const id = userId(res); const notificationId = req.params.id;
    if (typeof notificationId !== 'string' || !validUuid.test(notificationId)) throw new AppError(400, 'VALIDATION_ERROR', 'Request validation failed', [{ field: 'id', message: 'must be a UUID' }]);
    // The id may be any row of a group: mark every row of that group (same type and checkout) as read.
    const [rows] = await pool.query('SELECT type, COALESCE(group_key, id) AS gk FROM notifications WHERE id=? AND user_id=?', [notificationId, id]);
    const row = (rows as Row[])[0];
    if (!row) throw new AppError(404, 'NOTIFICATION_NOT_FOUND', 'Notification not found');
    await pool.query('UPDATE notifications SET read_at=COALESCE(read_at, NOW(3)) WHERE user_id=? AND type=? AND COALESCE(group_key, id)=?', [id, row.type, row.gk]);
    res.status(204).end();
  } catch (error) { next(error); }
});

app.get(['/pokemart/v1/wallet/transactions','/pokemart/v1/wallet/transactions/:id'], authenticate, async (req,res) => {
  res.json(await transactions(pool,userId(res),req.query,jwtSecret,req.params.id as string | undefined));
});
app.get('/pokemart/v1/wallet/top-ups/:id', authenticate, async (req, res, next) => {
  try {
    const topUpId = req.params.id;
    if (typeof topUpId !== 'string' || !validUuid.test(topUpId)) throw new AppError(400, 'VALIDATION_ERROR', 'Request validation failed', [{ field: 'id', message: 'must be a UUID' }]);
    const [rows] = await pool.query('SELECT * FROM top_ups WHERE top_up_id=? AND user_id=?', [topUpId, userId(res)]);
    if (!(rows as Row[]).length) throw new AppError(404, 'TOP_UP_NOT_FOUND', 'Top-up not found'); res.json(asTopUp((rows as Row[])[0]));
  } catch (error) { next(error); }
});
// Cards. The card number goes to the payment provider only; this API keeps the provider's id, brand, last4 and expiry, and
// only for cards the trainer chose to save. A one-time card is tokenized for one charge and not kept here.
function asPaymentMethod(row: Row) {
  return { id: row.id, brand: row.brand, last4: row.last4, expMonth: Number(row.exp_month), expYear: Number(row.exp_year), createdAt: new Date(row.created_at).toISOString() };
}
async function tokenizeCard(number: string, expMonth: number, expYear: number) {
  const controller = new AbortController(); const timer = setTimeout(() => controller.abort(), 3000);
  try {
    const response = await fetch(`${paymentBaseUrl}/v1/payment_methods`, { method: 'POST', signal: controller.signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ number, exp_month: expMonth, exp_year: expYear }) });
    const text = await response.text(); let data: any;
    try { data = text ? JSON.parse(text) : {}; } catch { throw new AppError(503, 'DEPENDENCY_UNAVAILABLE', 'Payment provider returned an invalid response'); }
    return { status: response.status, data };
  } finally { clearTimeout(timer); }
}
// Turns the provider's answer into the API error a trainer can act on. Returns the provider data for a listed card.
async function tokenizeOrThrow(number: string, expMonth: number, expYear: number) {
  const now = new Date();
  if (expYear < now.getUTCFullYear() || (expYear === now.getUTCFullYear() && expMonth < now.getUTCMonth() + 1)) throw new AppError(400, 'PAYMENT_METHOD_EXPIRED', 'This card has expired');
  let provider; try { provider = await tokenizeCard(number, expMonth, expYear); } catch { throw new AppError(503, 'DEPENDENCY_UNAVAILABLE', 'Payment provider is temporarily unavailable'); }
  if (provider.status === 400) throw new AppError(400, 'PAYMENT_METHOD_INVALID', 'This card number is not valid');
  if (provider.status === 402) throw new AppError(422, 'PAYMENT_METHOD_REJECTED', 'This card is not accepted. Use a card from the lab test list.');
  if (provider.status !== 201) throw new AppError(503, 'DEPENDENCY_UNAVAILABLE', 'Payment provider is temporarily unavailable');
  return provider.data as { id: string; brand: string; last4: string };
}
// Keeps a card for the trainer. The same card (brand, last4, expiry) is not saved twice; the existing row is returned.
async function savePaymentMethod(owner: string, provider: { id: string; brand: string; last4: string }, expMonth: number, expYear: number): Promise<{ row: Row; created: boolean }> {
  const [existing] = await pool.query('SELECT id, provider_method_id, brand, last4, exp_month, exp_year, created_at FROM payment_methods WHERE user_id=? AND brand=? AND last4=? AND exp_month=? AND exp_year=?', [owner, String(provider.brand), String(provider.last4), expMonth, expYear]);
  if ((existing as Row[])[0]) return { row: (existing as Row[])[0], created: false };
  const id = crypto.randomUUID();
  await pool.query('INSERT INTO payment_methods (id, user_id, provider_method_id, brand, last4, exp_month, exp_year) VALUES (?, ?, ?, ?, ?, ?, ?)', [id, owner, String(provider.id), String(provider.brand), String(provider.last4), expMonth, expYear]);
  const [rows] = await pool.query('SELECT id, provider_method_id, brand, last4, exp_month, exp_year, created_at FROM payment_methods WHERE id=?', [id]);
  return { row: (rows as Row[])[0], created: true };
}
app.get('/pokemart/v1/wallet/payment-methods', authenticate, async (_req, res, next) => {
  try {
    const [rows] = await pool.query('SELECT id, brand, last4, exp_month, exp_year, created_at FROM payment_methods WHERE user_id=? ORDER BY created_at DESC', [userId(res)]);
    const items = (rows as Row[]).map(asPaymentMethod);
    res.json({ count: items.length, items });
  } catch (error) { next(error); }
});
app.post('/pokemart/v1/wallet/payment-methods', authenticate, async (req, res, next) => {
  try {
    const body = req.body as Row;
    if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some((field) => !['cardNumber', 'expMonth', 'expYear'].includes(field)) || typeof body.cardNumber !== 'string' || !Number.isInteger(body.expMonth) || body.expMonth < 1 || body.expMonth > 12 || !Number.isInteger(body.expYear) || body.expYear < 2000) throw new AppError(400, 'VALIDATION_ERROR', 'Request validation failed', [{ field: 'body', message: 'expects cardNumber, expMonth (1-12) and expYear' }]);
    const provider = await tokenizeOrThrow(body.cardNumber, body.expMonth, body.expYear);
    const { row, created } = await savePaymentMethod(userId(res), provider, body.expMonth, body.expYear);
    res.status(created ? 201 : 200).json(asPaymentMethod(row));
  } catch (error) { next(error); }
});
app.delete('/pokemart/v1/wallet/payment-methods/:id', authenticate, async (req, res, next) => {
  try {
    const id = req.params.id;
    if (typeof id !== 'string' || !validUuid.test(id)) throw new AppError(400, 'VALIDATION_ERROR', 'Request validation failed', [{ field: 'id', message: 'must be a UUID' }]);
    const [result] = await pool.query('DELETE FROM payment_methods WHERE id=? AND user_id=?', [id, userId(res)]);
    if ((result as { affectedRows: number }).affectedRows === 0) throw new AppError(404, 'PAYMENT_METHOD_NOT_FOUND', 'Payment method not found');
    res.status(204).end();
  } catch (error) { next(error); }
});

app.post('/pokemart/v1/wallet/top-ups', authenticate, async (req, res, next) => {
  try {
    const body = req.body as Row;
    const card = body?.card as Row | undefined;
    const cardOk = card === undefined || (typeof card === 'object' && card !== null && !Array.isArray(card) && Object.keys(card).every((field) => ['cardNumber', 'expMonth', 'expYear', 'save'].includes(field)) && typeof card.cardNumber === 'string' && Number.isInteger(card.expMonth) && (card.expMonth as number) >= 1 && (card.expMonth as number) <= 12 && Number.isInteger(card.expYear) && (card.expYear as number) >= 2000 && typeof card.save === 'boolean');
    if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some((field) => !['topUpId', 'amount', 'paymentMethodId', 'card'].includes(field)) || typeof body.topUpId !== 'string' || !validUuid.test(body.topUpId) || !Number.isInteger(body.amount) || body.amount < 1 || body.amount > 10000 || (body.paymentMethodId !== undefined && (typeof body.paymentMethodId !== 'string' || !validUuid.test(body.paymentMethodId))) || !cardOk || (body.paymentMethodId !== undefined && card !== undefined)) throw new AppError(400, 'VALIDATION_ERROR', 'Request validation failed', [{ field: 'body', message: 'topUpId, amount (1-10000), and either a paymentMethodId or a card (not both) are required' }]);
    const owner = userId(res);

    let savedRowId: string | null = null;
    let providerMethodId: string;
    if (card) {
      // A new card: tokenized before anything is written. Kept only when the trainer asked to save it.
      const provider = await tokenizeOrThrow(card.cardNumber as string, card.expMonth as number, card.expYear as number);
      if (card.save) {
        const { row } = await savePaymentMethod(owner, provider, card.expMonth as number, card.expYear as number);
        savedRowId = row.id as string;
        providerMethodId = String(row.provider_method_id);
      } else {
        providerMethodId = String(provider.id);
      }
    } else {
      // Without an explicit method the newest saved card pays. A trainer with no card and no new card cannot top up.
      const [methodRows] = body.paymentMethodId === undefined
        ? await pool.query('SELECT id, provider_method_id FROM payment_methods WHERE user_id=? ORDER BY created_at DESC LIMIT 1', [owner])
        : await pool.query('SELECT id, provider_method_id FROM payment_methods WHERE id=? AND user_id=?', [body.paymentMethodId, owner]);
      const method = (methodRows as Row[])[0];
      if (!method) {
        if (body.paymentMethodId === undefined) throw new AppError(409, 'PAYMENT_METHOD_REQUIRED', 'Add a payment method before topping up');
        throw new AppError(404, 'PAYMENT_METHOD_NOT_FOUND', 'Payment method not found');
      }
      savedRowId = method.id as string;
      providerMethodId = String(method.provider_method_id);
    }

    try { await pool.query('INSERT INTO top_ups (top_up_id,user_id,amount_baht,status,payment_method_id) VALUES (?, ?, ?, "PENDING", ?)', [body.topUpId, owner, body.amount, savedRowId]); } catch (error) { if (isDuplicateEntry(error)) throw new AppError(409, 'TOP_UP_DUPLICATE', 'Top-up ID has already been processed'); throw error; }
    let provider; try { provider = await callPayment(paymentBaseUrl, body.topUpId, body.amount, providerMethodId); } catch { await finalizeTopUp(pool, body.topUpId, 'UNKNOWN', undefined, 'provider_timeout'); throw new AppError(503, 'DEPENDENCY_UNAVAILABLE', 'Payment provider is temporarily unavailable'); }
    if (provider.status === 200 && provider.data.status === 'succeeded') { const row = await finalizeTopUp(pool, body.topUpId, 'COMPLETED', provider.data.id); res.setHeader('Location', `/pokemart/v1/wallet/top-ups/${body.topUpId}`); return res.status(201).json(asTopUp(row)); }
    if (provider.status === 402) { const row = await finalizeTopUp(pool, body.topUpId, 'FAILED', undefined, String(provider.data?.error?.code ?? 'card_declined')); return res.status(402).json({ error: { code: 'PAYMENT_FAILED', message: 'Payment was declined', requestId: res.locals.requestId, details: [] }, topUp: asTopUp(row) }); }
    await finalizeTopUp(pool, body.topUpId, 'UNKNOWN', provider.data?.id, 'provider_unavailable'); throw new AppError(503, 'DEPENDENCY_UNAVAILABLE', 'Payment provider is temporarily unavailable');
  } catch (error) { next(error); }
});

app.use('/pokemart/v1', commerceRoutes(pool, authenticate));

app.use((error: any, req: Request, res: Response, _next: NextFunction) => {
  const appError = error instanceof AppError ? error : error?.type === 'entity.parse.failed' ? new AppError(400, 'INVALID_JSON', 'Malformed JSON request body') : new AppError(500, 'INTERNAL_ERROR', 'An unexpected error occurred');
  if (!(error instanceof AppError) && error?.type !== 'entity.parse.failed') log({ severity: 'error', requestId: res.locals.requestId, message: error?.message });
  if (appError.code === 'UNAUTHORIZED') res.setHeader('WWW-Authenticate', 'Bearer');
  res.status(appError.status).json(errorBody(appError, res.locals.requestId ?? requestId(req)));
});

app.listen(port, () => log({ severity: 'info', message: `Listening on ${port}` }));
