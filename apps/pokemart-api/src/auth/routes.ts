import type { Express } from 'express';
import { AppError } from '../ledger.js';
import { pool } from '../db.js';
import { log } from '../logger.js';
import { requestId, userId } from '../http-support.js';
import { authenticate } from './authenticate.js';
import { accessTokenLifetimeSeconds } from './config.js';
import { passwordMatches } from './password.js';
import {
  Rotation,
  findCredentials,
  openSession,
  revokeAllSessions,
  revokeByRefreshToken,
  rotateRefreshToken,
} from './session.js';
import { createAccessToken } from './token.js';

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
      const user = await findCredentials(pool, email.trim().toLowerCase());
      const matches = await passwordMatches(password, user?.passwordHash ?? undefined);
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
    try {
      const raw = refreshTokenBody(req.body);
      const rotation: Rotation = raw ? await rotateRefreshToken(pool, raw) : { status: 'invalid' };
      if (rotation.status === 'reused')
        log({ severity: 'warn', event: 'refresh_token_reuse_detected', requestId: requestId(req) });
      if (rotation.status !== 'rotated')
        throw new AppError(401, 'INVALID_REFRESH_TOKEN', 'The refresh token is not valid. Sign in again.');
      res.json({
        accessToken: createAccessToken(rotation.userId, rotation.sessionId),
        refreshToken: rotation.refreshToken,
        tokenType: 'Bearer',
        expiresIn: accessTokenLifetimeSeconds,
      });
    } catch (error) {
      next(error);
    }
  });

  // Always 204, even for unknown or already revoked tokens, so the endpoint cannot be used to probe tokens.
  app.post('/pokemart/v1/auth/logout', async (req, res, next) => {
    try {
      const raw = refreshTokenBody(req.body);
      if (raw) {
        await revokeByRefreshToken(pool, raw);
      }
      res.status(204).end();
    } catch (error) {
      next(error);
    }
  });

  app.post('/pokemart/v1/auth/logout-all', authenticate, async (_req, res, next) => {
    try {
      await revokeAllSessions(pool, userId(res));
      res.status(204).end();
    } catch (error) {
      next(error);
    }
  });
}
