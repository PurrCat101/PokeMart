import crypto from 'node:crypto';
import type { Pool, RowDataPacket } from 'mysql2/promise';
import type { Queryable } from '../db.js';
import { refreshIdleTtlSeconds, refreshReuseGraceMs, sessionMaxAgeSeconds } from './config.js';
import { hashRefreshToken, newRefreshToken } from './token.js';

export type AuthUser = { userId: string; email: string; displayName: string };
type CredentialRow = RowDataPacket & AuthUser & { passwordHash: string | null; isActive: number };
type RefreshRow = RowDataPacket & {
  tokenId: string;
  usedAt: Date | null;
  sessionId: string;
  userId: string;
  revokedAt: Date | null;
  expiresAt: Date;
  idleExpiresAt: Date;
  isActive: number;
};

// All session timestamps are UTC (the pool uses timezone 'Z'), so the JS clock and the DB agree.
export async function findCredentials(db: Queryable, email: string) {
  const [rows] = await db.query<CredentialRow[]>(
    'SELECT user_id AS userId, email, display_name AS displayName, password_hash AS passwordHash, is_active AS isActive FROM users WHERE email=? LIMIT 1',
    [email],
  );
  return rows.at(0);
}

// One query checks the user and the session together, so revoking a session takes effect on the next request.
export async function findSessionUser(db: Queryable, userId: string, sessionId: string) {
  const [rows] = await db.query<(RowDataPacket & AuthUser)[]>(
    `SELECT u.user_id AS userId, u.email, u.display_name AS displayName
     FROM users u JOIN auth_sessions s ON s.user_id = u.user_id
     WHERE u.user_id = ? AND u.is_active = TRUE AND s.session_id = ? AND s.revoked_at IS NULL
       AND s.expires_at > UTC_TIMESTAMP(3) AND s.idle_expires_at > UTC_TIMESTAMP(3)`,
    [userId, sessionId],
  );
  return rows.at(0);
}

// Creates a session and its first refresh token. Runs on the given connection so it can join a transaction.
export async function openSession(
  db: Queryable,
  userId: string,
): Promise<{ sessionId: string; refreshToken: string }> {
  const sessionId = crypto.randomUUID();
  const now = new Date();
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
export type Rotation =
  | { status: 'rotated'; userId: string; sessionId: string; refreshToken: string | null }
  | { status: 'invalid' }
  | { status: 'reused' };

/** Exchanges a refresh token inside one transaction. A null refreshToken means the successor was already issued. */
export async function rotateRefreshToken(pool: Pool, raw: string): Promise<Rotation> {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [rows] = await connection.query<RefreshRow[]>(
      `SELECT t.token_id AS tokenId, t.used_at AS usedAt, s.session_id AS sessionId, s.user_id AS userId,
            s.revoked_at AS revokedAt, s.expires_at AS expiresAt, s.idle_expires_at AS idleExpiresAt, u.is_active AS isActive
       FROM auth_refresh_tokens t
       JOIN auth_sessions s ON s.session_id = t.session_id
       JOIN users u ON u.user_id = s.user_id
       WHERE t.token_hash = ? FOR UPDATE`,
      [hashRefreshToken(raw)],
    );
    const row = rows.at(0);
    const now = new Date();
    if (
      !row ||
      row.revokedAt ||
      !row.isActive ||
      new Date(row.expiresAt) <= now ||
      new Date(row.idleExpiresAt) <= now
    ) {
      await connection.rollback();
      return { status: 'invalid' };
    }
    const { userId, sessionId } = row;
    if (row.usedAt) {
      if (now.getTime() - new Date(row.usedAt).getTime() <= refreshReuseGraceMs) {
        // A second tab racing the first: it already holds the successor cookie, so answer with an access token only.
        await connection.commit();
        return { status: 'rotated', userId, sessionId, refreshToken: null };
      }
      // Outside the grace window the old token is being used again: treat it as theft and end the session.
      await connection.query(
        "UPDATE auth_sessions SET revoked_at = ?, revoke_reason = 'ROTATION_REUSE' WHERE session_id = ? AND revoked_at IS NULL",
        [now, sessionId],
      );
      await connection.commit();
      return { status: 'reused' };
    }
    const successor = newRefreshToken();
    await connection.query('UPDATE auth_refresh_tokens SET used_at = ? WHERE token_id = ?', [
      now,
      row.tokenId,
    ]);
    await connection.query(
      'INSERT INTO auth_refresh_tokens (token_id, session_id, token_hash, issued_at) VALUES (?, ?, ?, ?)',
      [crypto.randomUUID(), sessionId, successor.hash, now],
    );
    const idle = new Date(
      Math.min(now.getTime() + refreshIdleTtlSeconds * 1000, new Date(row.expiresAt).getTime()),
    );
    await connection.query(
      'UPDATE auth_sessions SET last_used_at = ?, idle_expires_at = ? WHERE session_id = ?',
      [now, idle, sessionId],
    );
    await connection.commit();
    return { status: 'rotated', userId, sessionId, refreshToken: successor.raw };
  } catch (error) {
    await connection.rollback().catch(() => undefined);
    throw error;
  } finally {
    connection.release();
  }
}

export async function revokeByRefreshToken(db: Queryable, raw: string) {
  await db.query(
    "UPDATE auth_sessions s JOIN auth_refresh_tokens t ON t.session_id = s.session_id SET s.revoked_at = UTC_TIMESTAMP(3), s.revoke_reason = 'LOGOUT' WHERE t.token_hash = ? AND s.revoked_at IS NULL",
    [hashRefreshToken(raw)],
  );
}

export async function revokeAllSessions(db: Queryable, userId: string) {
  await db.query(
    "UPDATE auth_sessions SET revoked_at = UTC_TIMESTAMP(3), revoke_reason = 'USER_REVOKED_ALL' WHERE user_id = ? AND revoked_at IS NULL",
    [userId],
  );
}
