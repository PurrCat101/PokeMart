import crypto from 'node:crypto';
import { testConfig } from '../../index';
import { MySQLConnection } from '../../support/models/MySQL/MySQLConnection';

// Internal API calls need a bearer token whose `sid` names a live session (specs/14-auth-sessions.md, section 4.2).
// The helper creates that session in MySQL for the given user, then signs a token for it with the lab JWT secret.
// It never bypasses the API's checks: the token must match a row the API can read.
let db: MySQLConnection | undefined;
function database(): MySQLConnection {
  db ??= new MySQLConnection();
  return db;
}

export async function internalHeaders(userId: string, requestId = 'tc-pokeapi-request'): Promise<Record<string, string>> {
  const sessionId = crypto.randomUUID();
  const now = new Date();
  const hardCap = new Date(now.getTime() + 8 * 60 * 60 * 1000);
  const idle = new Date(now.getTime() + 30 * 60 * 1000);
  await database().query(
    'INSERT INTO auth_sessions (session_id, user_id, created_at, expires_at, idle_expires_at, last_used_at) VALUES (?, ?, UTC_TIMESTAMP(3), ?, ?, UTC_TIMESTAMP(3))',
    [sessionId, userId, hardCap, idle],
  );

  const issuedAt = Math.floor(now.getTime() / 1000);
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify({
    iss: 'pokemart-api',
    aud: 'pokemart-bff',
    sub: userId,
    sid: sessionId,
    iat: issuedAt,
    exp: issuedAt + 15 * 60,
  })).toString('base64url');
  const unsigned = `${header}.${payload}`;
  const signature = crypto.createHmac('sha256', testConfig.auth.jwtSecret).update(unsigned).digest('base64url');
  return { Authorization: `Bearer ${unsigned}.${signature}`, 'X-User-Id': userId, 'X-Request-Id': requestId };
}
