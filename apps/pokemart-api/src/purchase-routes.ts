import crypto from 'node:crypto';
import { Express, NextFunction, Request, Response } from 'express';
import { AppError } from './ledger.js';
import { price } from './pricing.js';
import { validUuid, parseCheckout } from './checkout-contract.js';
import { Row, pool, pageParams, userId } from './http-support.js';
import { authenticate } from './auth.js';
import { fetchKyc } from './kyc.js';
import { asPurchase, PURCHASE_SELECT, createPurchase, createCheckout } from './purchase-service.js';
export function registerPurchaseRoutes(app: Express) {
  app.get('/pokemart/v1/purchases', authenticate, async (req, res, next) => {
    try {
      const id = userId(res);
      const { limit, offset } = pageParams(req, ['kind']);
      const kind = req.query.kind;
      if (kind !== undefined && kind !== 'POKEMON' && kind !== 'ITEM')
        throw new AppError(400, 'VALIDATION_ERROR', 'Request validation failed', [
          { field: 'kind', message: 'must be POKEMON or ITEM' },
        ]);
      const filter = kind === undefined ? '' : ' AND p.kind=?';
      const filterValues = kind === undefined ? [] : [kind];
      const [countRows] = await pool.query(
        `SELECT COUNT(*) AS count FROM purchases p WHERE p.user_id=?${filter}`,
        [id, ...filterValues],
      );
      const [rows] = await pool.query(
        `${PURCHASE_SELECT} WHERE p.user_id=?${filter} ORDER BY p.created_at DESC, p.id DESC LIMIT ? OFFSET ?`,
        [id, ...filterValues, limit, offset],
      );
      res.json({
        count: Number((countRows as Row[])[0].count),
        limit,
        offset,
        results: (rows as Row[]).map(asPurchase),
      });
    } catch (error) {
      next(error);
    }
  });
  app.get('/pokemart/v1/purchases/:id', authenticate, async (req, res, next) => {
    try {
      const id = userId(res);
      const purchaseId = req.params.id;
      if (typeof purchaseId !== 'string' || !validUuid.test(purchaseId))
        throw new AppError(400, 'VALIDATION_ERROR', 'Request validation failed', [
          { field: 'id', message: 'must be a UUID' },
        ]);
      const [rows] = await pool.query(`${PURCHASE_SELECT} WHERE p.user_id=? AND p.id=?`, [id, purchaseId]);
      if (!(rows as Row[]).length) throw new AppError(404, 'PURCHASE_NOT_FOUND', 'Purchase not found');
      res.json(asPurchase((rows as Row[])[0]));
    } catch (error) {
      next(error);
    }
  });
  app.get(
    '/pokemart/v1/purchases/:id/shipment',
    authenticate,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const id = userId(res);
        const purchaseId = req.params.id;
        if (typeof purchaseId !== 'string' || !validUuid.test(purchaseId)) {
          throw new AppError(400, 'VALIDATION_ERROR', 'Request validation failed', [
            { field: 'id', message: 'must be a UUID' },
          ]);
        }
        const [purchaseRows] = await pool.query('SELECT id FROM purchases WHERE user_id=? AND id=?', [
          id,
          purchaseId,
        ]);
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
      } catch (error) {
        next(error);
      }
    },
  );

  app.post('/pokemart/v1/purchases', authenticate, async (req, res, next) => {
    try {
      const result = await createPurchase(userId(res), req.body);
      res.setHeader('Location', `/pokemart/v1/purchases/${result.id}`);
      res.status(201).json(result);
    } catch (error) {
      next(error);
    }
  });
  app.post('/pokemart/v1/checkout-quotes', authenticate, async (req, res) => {
    if (!req.body || Object.keys(req.body).some((k) => !['lines', 'couponCode'].includes(k)))
      throw new AppError(400, 'VALIDATION_ERROR', 'Invalid quote');
    const { lines } = parseCheckout({ ...req.body, checkoutId: crypto.randomUUID() });
    const user = userId(res);
    const kyc = await fetchKyc(user).catch(() => null);
    const { transaction } = await import('./commerce.js');
    res.json(await transaction(pool, (db) => price(db, user, lines, kyc, req.body)));
  });
  app.get('/pokemart/v1/checkouts/:id', authenticate, async (req, res) => {
    const [records] = await pool.query('SELECT response_json FROM checkouts WHERE id=? AND user_id=?', [
      req.params.id,
      userId(res),
    ]);
    const stored = (records as Row[])[0]?.response_json;
    if (!stored) throw new AppError(404, 'CHECKOUT_NOT_FOUND', 'Checkout not found');
    res.json(stored);
  });
  app.post('/pokemart/v1/checkouts', authenticate, async (req, res, next) => {
    try {
      const result = await createCheckout(userId(res), req.body);
      if (result.replayed) res.setHeader('Idempotent-Replayed', 'true');
      res.status(201).json(result.body);
    } catch (error) {
      next(error);
    }
  });
}
