import type { NextFunction, Request, Response } from 'express';
import { AppError } from '../ledger.js';
import { pool } from '../db.js';
import { findSessionUser } from './session.js';
import { verifyAccessToken } from './token.js';

export async function authenticate(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const match = /^Bearer ([A-Za-z0-9._-]+)$/i.exec(req.header('authorization') ?? '');
    const claims = match ? verifyAccessToken(match[1]) : undefined;
    if (!claims) throw new AppError(401, 'UNAUTHORIZED', 'A valid bearer token is required');
    const user = await findSessionUser(pool, claims.userId, claims.sessionId);
    if (!user) throw new AppError(401, 'UNAUTHORIZED', 'A valid bearer token is required');
    res.locals.userId = claims.userId;
    res.locals.sessionId = claims.sessionId;
    res.locals.user = { userId: claims.userId, email: user.email, displayName: user.displayName };
    next();
  } catch (error) {
    next(error);
  }
}
