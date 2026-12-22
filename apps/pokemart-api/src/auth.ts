import crypto from 'node:crypto';
import { Express, NextFunction, Request, Response } from 'express';
import { AppError } from './ledger.js';
import { requestId, Row, pool, log, userId } from './http-support.js';
export const jwtSecret = process.env.AUTH_JWT_SECRET ?? '';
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
if (!Number.isInteger(refreshReuseGraceMs) || refreshReuseGraceMs < 0)
  throw new Error('REFRESH_REUSE_GRACE_MS must be a non-negative integer');
const demoPasswordHash =
  'scrypt$16384$8$1$B4ogYl9H5OdXpeDMU2nqIw$78Yct8q9I6o2YRWXLjT98fVCqz_sojm0bF-4fXq_sh5_xkXcvQx-7ErS3FFsKgdC7zGF7IuItadWHOM09h1HTA';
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
  if (
    parts.length !== 6 ||
    parts[0] !== 'scrypt' ||
    parts[1] !== '16384' ||
    parts[2] !== '8' ||
    parts[3] !== '1'
  )
    return undefined;
  const salt = Buffer.from(parts[4], 'base64url');
  const digest = Buffer.from(parts[5], 'base64url');
  if (
    salt.length !== 16 ||
    digest.length !== 64 ||
    salt.toString('base64url') !== parts[4] ||
    digest.toString('base64url') !== parts[5]
  )
    return undefined;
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
  const payload = Buffer.from(
    JSON.stringify({
      iss: jwtIssuer,
      aud: jwtAudience,
      sub: id,
      sid: sessionId,
      iat: issuedAt,
      exp: issuedAt + accessTokenLifetimeSeconds,
    }),
  ).toString('base64url');
  const unsigned = `${header}.${payload}`;
  const signature = crypto.createHmac('sha256', jwtSecret).update(unsigned).digest('base64url');
  return `${unsigned}.${signature}`;
}
function parseJwtJson(value: string): unknown {
  try {
    return JSON.parse(Buffer.from(value, 'base64url').toString('utf8'));
  } catch {
    return undefined;
  }
}
// Returns the user and session the token was issued for. Tokens without a `sid` (issued before sessions existed) are rejected.
function verifyAccessToken(token: string): { userId: string; sessionId: string } | undefined {
  if (token.length > 4096) return undefined;
  const segments = token.split('.');
  if (segments.length !== 3 || segments.some((segment) => !/^[A-Za-z0-9_-]+$/.test(segment)))
    return undefined;
  const header = parseJwtJson(segments[0]) as Record<string, unknown> | undefined;
  const claims = parseJwtJson(segments[1]) as Record<string, unknown> | undefined;
  if (!header || header.alg !== 'HS256' || header.typ !== 'JWT' || !claims) return undefined;
  const unsigned = `${segments[0]}.${segments[1]}`;
  const expected = crypto.createHmac('sha256', jwtSecret).update(unsigned).digest();
  const received = Buffer.from(segments[2], 'base64url');
  if (
    received.length !== expected.length ||
    received.toString('base64url') !== segments[2] ||
    !crypto.timingSafeEqual(received, expected)
  )
    return undefined;
  const now = Math.floor(Date.now() / 1000);
  if (
    claims.iss !== jwtIssuer ||
    claims.aud !== jwtAudience ||
    typeof claims.sub !== 'string' ||
    !/^[A-Za-z0-9_-]{1,64}$/.test(claims.sub) ||
    typeof claims.iat !== 'number' ||
    !Number.isInteger(claims.iat) ||
    typeof claims.exp !== 'number' ||
    !Number.isInteger(claims.exp) ||
    claims.iat > now + 60 ||
    claims.exp <= now ||
    typeof claims.sid !== 'string' ||
    !/^[0-9a-f-]{36}$/.test(claims.sid) ||
    claims.exp - claims.iat !== accessTokenLifetimeSeconds
  )
    return undefined;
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
function utcNow(): Date {
  return new Date();
}
// Creates a session and its first refresh token. Runs on the given connection so it can join a transaction.
async function openSession(
  db: { query: (sql: string, values?: unknown[]) => Promise<unknown> },
  userId: string,
): Promise<{ sessionId: string; refreshToken: string }> {
  const sessionId = crypto.randomUUID();
  const now = utcNow();
  const hardCap = new Date(now.getTime() + sessionMaxAgeSeconds * 1000);
  const idle = new Date(Math.min(now.getTime() + refreshIdleTtlSeconds * 1000, hardCap.getTime()));
  await db.query(
    'INSERT INTO auth_sessions (session_id, user_id, created_at, expires_at, idle_expires_at, last_used_at) VALUES (?, ?, ?, ?, ?, ?)',
    [sessionId, userId, now, hardCap, idle, now],
  );
  const token = newRefreshToken();
  await db.query(
    'INSERT INTO auth_refresh_tokens (token_id, session_id, token_hash, issued_at) VALUES (?, ?, ?, ?)',
    [crypto.randomUUID(), sessionId, token.hash, now],
  );
  return { sessionId, refreshToken: token.raw };
}
export async function authenticate(req: Request, res: Response, next: NextFunction): Promise<void> {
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
  } catch (error) {
    next(error);
  }
}
export function registerAuthRoutes(app: Express) {
  app.post('/pokemart/v1/auth/login', async (req, res, next) => {
    try {
      if (
        !req.body ||
        typeof req.body !== 'object' ||
        Array.isArray(req.body) ||
        Object.keys(req.body).some((field) => field !== 'email' && field !== 'password')
      ) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Request validation failed', [
          { field: 'body', message: 'must contain only email and password' },
        ]);
      }
      const { email, password } = req.body as Record<string, unknown>;
      if (
        typeof email !== 'string' ||
        Buffer.byteLength(email) > 254 ||
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) ||
        typeof password !== 'string' ||
        Buffer.byteLength(password) < 1 ||
        Buffer.byteLength(password) > 128
      ) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Request validation failed', [
          { field: 'credentials', message: 'email and password must be valid' },
        ]);
      }
      const normalizedEmail = email.trim().toLowerCase();
      const [rows] = await pool.query(
        'SELECT user_id AS userId, email, display_name AS displayName, password_hash AS passwordHash, is_active AS isActive FROM users WHERE email=? LIMIT 1',
        [normalizedEmail],
      );
      const user = (rows as Row[])[0];
      const matches = await passwordMatches(
        password,
        typeof user?.passwordHash === 'string' ? user.passwordHash : demoPasswordHash,
      );
      if (!user || !matches || !user.isActive)
        throw new AppError(401, 'INVALID_CREDENTIALS', 'Email or password is incorrect');
      const session = await openSession(pool, user.userId);
      res.json({
        accessToken: createAccessToken(user.userId, session.sessionId),
        refreshToken: session.refreshToken,
        tokenType: 'Bearer',
        expiresIn: accessTokenLifetimeSeconds,
        user: { userId: user.userId, email: user.email, displayName: user.displayName },
      });
    } catch (error) {
      next(error);
    }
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
    const invalid = () =>
      new AppError(401, 'INVALID_REFRESH_TOKEN', 'The refresh token is not valid. Sign in again.');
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
      if (
        !row ||
        row.revokedAt ||
        !row.isActive ||
        new Date(row.expiresAt) <= now ||
        new Date(row.idleExpiresAt) <= now
      ) {
        await connection.rollback();
        throw invalid();
      }
      if (row.usedAt) {
        const sinceUse = now.getTime() - new Date(row.usedAt).getTime();
        if (sinceUse <= refreshReuseGraceMs) {
          // A second tab racing the first: it already holds the successor cookie, so answer with an access token only.
          await connection.commit();
          return res.json({
            accessToken: createAccessToken(row.userId, row.sessionId),
            refreshToken: null,
            tokenType: 'Bearer',
            expiresIn: accessTokenLifetimeSeconds,
          });
        }
        // Outside the grace window the old token is being used again: treat it as theft and end the session.
        await connection.query(
          "UPDATE auth_sessions SET revoked_at = ?, revoke_reason = 'ROTATION_REUSE' WHERE session_id = ? AND revoked_at IS NULL",
          [now, row.sessionId],
        );
        await connection.commit();
        reused = true;
        throw invalid();
      }
      const successor = newRefreshToken();
      await connection.query('UPDATE auth_refresh_tokens SET used_at = ? WHERE token_id = ?', [
        now,
        row.tokenId,
      ]);
      await connection.query(
        'INSERT INTO auth_refresh_tokens (token_id, session_id, token_hash, issued_at) VALUES (?, ?, ?, ?)',
        [crypto.randomUUID(), row.sessionId, successor.hash, now],
      );
      const idle = new Date(
        Math.min(now.getTime() + refreshIdleTtlSeconds * 1000, new Date(row.expiresAt).getTime()),
      );
      await connection.query(
        'UPDATE auth_sessions SET last_used_at = ?, idle_expires_at = ? WHERE session_id = ?',
        [now, idle, row.sessionId],
      );
      await connection.commit();
      res.json({
        accessToken: createAccessToken(row.userId, row.sessionId),
        refreshToken: successor.raw,
        tokenType: 'Bearer',
        expiresIn: accessTokenLifetimeSeconds,
      });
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
    } catch (error) {
      next(error);
    }
  });

  app.post('/pokemart/v1/auth/logout-all', authenticate, async (_req, res, next) => {
    try {
      await pool.query(
        "UPDATE auth_sessions SET revoked_at = UTC_TIMESTAMP(3), revoke_reason = 'USER_REVOKED_ALL' WHERE user_id = ? AND revoked_at IS NULL",
        [userId(res)],
      );
      res.status(204).end();
    } catch (error) {
      next(error);
    }
  });
}
