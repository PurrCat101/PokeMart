import { Express } from 'express';
import { AppError, transactions } from './ledger.js';
import type { RowDataPacket } from 'mysql2/promise';
import { pool } from './db.js';
import { userId } from './http-support.js';
import { jwtSecret, authenticate } from './auth/index.js';
import { fetchKyc, submitKyc } from './kyc.js';
type WalletRow = RowDataPacket & { userId: string; balance: number };
export function registerAccountRoutes(app: Express) {
  app.get('/pokemart/v1/account-info', authenticate, async (_req, res, next) => {
    try {
      const id = userId(res);
      const [walletRows] = await pool.query<WalletRow[]>(
        'SELECT user_id AS userId, balance FROM user_wallet WHERE user_id=?',
        [id],
      );
      const wallet = walletRows.at(0);
      if (!wallet) throw new AppError(404, 'USER_NOT_FOUND', 'User not found');
      // Bootstrap must survive a KYC outage: report kyc as null instead of failing sign-in.
      const kyc = await fetchKyc(id).catch(() => null);
      res.json({
        user: res.locals.user,
        wallet: { userId: wallet.userId, balance: Number(wallet.balance) },
        kyc,
      });
    } catch (error) {
      next(error);
    }
  });
  app.get('/pokemart/v1/wallet', authenticate, async (req, res, next) => {
    try {
      const id = userId(res);
      const [rows] = await pool.query<WalletRow[]>(
        'SELECT user_id AS userId, balance FROM user_wallet WHERE user_id=?',
        [id],
      );
      if (!rows.length) throw new AppError(404, 'USER_NOT_FOUND', 'User not found');
      res.json(rows[0]);
    } catch (error) {
      next(error);
    }
  });
  app.get('/pokemart/v1/kyc/status', authenticate, async (_req, res, next) => {
    try {
      res.json(await fetchKyc(userId(res)));
    } catch (error) {
      next(error);
    }
  });
  app.post('/pokemart/v1/kyc/submissions', authenticate, async (req, res, next) => {
    try {
      res.status(202).json(await submitKyc(userId(res), req.body));
    } catch (error) {
      next(error);
    }
  });
  app.get(
    ['/pokemart/v1/wallet/transactions', '/pokemart/v1/wallet/transactions/:id'],
    authenticate,
    async (req, res) => {
      res.json(
        await transactions(pool, userId(res), req.query, jwtSecret, req.params.id as string | undefined),
      );
    },
  );
}
