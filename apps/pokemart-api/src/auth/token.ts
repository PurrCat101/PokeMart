import crypto from 'node:crypto';
import { accessTokenLifetimeSeconds, jwtSecret } from './config.js';
const jwtIssuer = 'pokemart-api';
const jwtAudience = 'pokemart-bff';
export function createAccessToken(id: string, sessionId: string): string {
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
export function verifyAccessToken(token: string): { userId: string; sessionId: string } | undefined {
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
export function newRefreshToken(): { raw: string; hash: string } {
  const raw = crypto.randomBytes(32).toString('base64url');
  return { raw, hash: hashRefreshToken(raw) };
}
export function hashRefreshToken(raw: string): string {
  return crypto.createHash('sha256').update(raw).digest('hex');
}
