import type { Express, RequestHandler, Response } from 'express';
import type { Pool, ResultSetHeader } from 'mysql2/promise';
import crypto from 'node:crypto';
import { AppError } from './ledger.js';
import { callPayment, finalizeTopUp } from './payments.js';
import { parseCardToken, type CardToken, type PaymentMethodRow, type TopUpRow } from './wallet-types.js';
type Body = Record<string, unknown>;
export function registerWalletRoutes(
  app: Express,
  pool: Pool,
  authenticate: RequestHandler,
  userId: (res: Response) => string,
  validUuid: RegExp,
  isDuplicateEntry: (err: unknown) => boolean,
  paymentBaseUrl: string,
) {
  function asTopUp(row: TopUpRow) {
    return {
      topUpId: row.top_up_id,
      amount: Number(row.amount_baht),
      status: row.status,
      providerPaymentId: row.provider_payment_id ?? null,
      createdAt: new Date(row.created_at).toISOString(),
      updatedAt: new Date(row.updated_at).toISOString(),
    };
  }
  app.get('/pokemart/v1/wallet/top-ups/:id', authenticate, async (req, res, next) => {
    try {
      const topUpId = req.params.id;
      if (typeof topUpId !== 'string' || !validUuid.test(topUpId))
        throw new AppError(400, 'VALIDATION_ERROR', 'Request validation failed', [
          { field: 'id', message: 'must be a UUID' },
        ]);
      const [rows] = await pool.query<TopUpRow[]>('SELECT * FROM top_ups WHERE top_up_id=? AND user_id=?', [
        topUpId,
        userId(res),
      ]);
      if (!rows.length) throw new AppError(404, 'TOP_UP_NOT_FOUND', 'Top-up not found');
      res.json(asTopUp(rows[0]));
    } catch (error) {
      next(error);
    }
  });
  // Cards. The card number goes to the payment provider only; this API keeps the provider's id, brand, last4 and expiry, and
  // only for cards the trainer chose to save. A one-time card is tokenized for one charge and not kept here.
  function asPaymentMethod(row: PaymentMethodRow) {
    return {
      id: row.id,
      brand: row.brand,
      last4: row.last4,
      expMonth: Number(row.exp_month),
      expYear: Number(row.exp_year),
      createdAt: new Date(row.created_at).toISOString(),
    };
  }
  async function tokenizeCard(number: string, expMonth: number, expYear: number) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3000);
    try {
      const response = await fetch(`${paymentBaseUrl}/v1/payment_methods`, {
        method: 'POST',
        signal: controller.signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ number, exp_month: expMonth, exp_year: expYear }),
      });
      const text = await response.text();
      let data: unknown;
      try {
        data = text ? JSON.parse(text) : {};
      } catch {
        throw new AppError(503, 'DEPENDENCY_UNAVAILABLE', 'Payment provider returned an invalid response');
      }
      return { status: response.status, data };
    } finally {
      clearTimeout(timer);
    }
  }
  // Turns the provider's answer into the API error a trainer can act on. Returns the provider data for a listed card.
  async function tokenizeOrThrow(number: string, expMonth: number, expYear: number) {
    const now = new Date();
    if (
      expYear < now.getUTCFullYear() ||
      (expYear === now.getUTCFullYear() && expMonth < now.getUTCMonth() + 1)
    )
      throw new AppError(400, 'PAYMENT_METHOD_EXPIRED', 'This card has expired');
    let provider;
    try {
      provider = await tokenizeCard(number, expMonth, expYear);
    } catch {
      throw new AppError(503, 'DEPENDENCY_UNAVAILABLE', 'Payment provider is temporarily unavailable');
    }
    if (provider.status === 400)
      throw new AppError(400, 'PAYMENT_METHOD_INVALID', 'This card number is not valid');
    if (provider.status === 402)
      throw new AppError(
        422,
        'PAYMENT_METHOD_REJECTED',
        'This card is not accepted. Use a card from the lab test list.',
      );
    if (provider.status !== 201)
      throw new AppError(503, 'DEPENDENCY_UNAVAILABLE', 'Payment provider is temporarily unavailable');
    const token = parseCardToken(provider.data);
    if (!token) throw new AppError(503, 'DEPENDENCY_UNAVAILABLE', 'Invalid card token');
    return token;
  }
  async function savePaymentMethod(owner: string, provider: CardToken, expMonth: number, expYear: number) {
    const id = crypto.randomUUID();
    const key = [owner, provider.fingerprint, expMonth, expYear];
    await pool.query(
      'INSERT INTO payment_methods (id,user_id,provider_fingerprint,exp_month,exp_year,provider_method_id,brand,last4) VALUES (?,?,?,?,?,?,?,?) ON DUPLICATE KEY UPDATE provider_method_id=?',
      [id, ...key, provider.id, provider.brand, provider.last4, provider.id],
    );
    const [rows] = await pool.query<PaymentMethodRow[]>(
      'SELECT * FROM payment_methods WHERE user_id=? AND provider_fingerprint=? AND exp_month=? AND exp_year=?',
      key,
    );
    const row = rows.at(0);
    if (!row) throw new AppError(404, 'PAYMENT_METHOD_NOT_FOUND', 'Payment method not found');
    return { row, created: row.id === id };
  }
  app.get('/pokemart/v1/wallet/payment-methods', authenticate, async (_req, res, next) => {
    try {
      const [rows] = await pool.query<PaymentMethodRow[]>(
        'SELECT id, brand, last4, exp_month, exp_year, created_at FROM payment_methods WHERE user_id=? ORDER BY created_at DESC',
        [userId(res)],
      );
      const items = rows.map(asPaymentMethod);
      res.json({ count: items.length, items });
    } catch (error) {
      next(error);
    }
  });
  app.post('/pokemart/v1/wallet/payment-methods', authenticate, async (req, res, next) => {
    try {
      const body = req.body as Body;
      if (
        !body ||
        typeof body !== 'object' ||
        Array.isArray(body) ||
        Object.keys(body).some((field) => !['cardNumber', 'expMonth', 'expYear'].includes(field)) ||
        typeof body.cardNumber !== 'string' ||
        !Number.isInteger(body.expMonth) ||
        (body.expMonth as number) < 1 ||
        (body.expMonth as number) > 12 ||
        !Number.isInteger(body.expYear) ||
        (body.expYear as number) < 2000
      )
        throw new AppError(400, 'VALIDATION_ERROR', 'Request validation failed', [
          { field: 'body', message: 'expects cardNumber, expMonth (1-12) and expYear' },
        ]);
      const { cardNumber, expMonth, expYear } = body as {
        cardNumber: string;
        expMonth: number;
        expYear: number;
      };
      const provider = await tokenizeOrThrow(cardNumber, expMonth, expYear);
      const { row, created } = await savePaymentMethod(userId(res), provider, expMonth, expYear);
      res.status(created ? 201 : 200).json(asPaymentMethod(row));
    } catch (error) {
      next(error);
    }
  });
  app.delete('/pokemart/v1/wallet/payment-methods/:id', authenticate, async (req, res, next) => {
    try {
      const id = req.params.id;
      if (typeof id !== 'string' || !validUuid.test(id))
        throw new AppError(400, 'VALIDATION_ERROR', 'Request validation failed', [
          { field: 'id', message: 'must be a UUID' },
        ]);
      const [result] = await pool.query('DELETE FROM payment_methods WHERE id=? AND user_id=?', [
        id,
        userId(res),
      ]);
      if ((result as ResultSetHeader).affectedRows === 0)
        throw new AppError(404, 'PAYMENT_METHOD_NOT_FOUND', 'Payment method not found');
      res.status(204).end();
    } catch (error) {
      next(error);
    }
  });

  app.post('/pokemart/v1/wallet/top-ups', authenticate, async (req, res, next) => {
    try {
      const body = req.body as Body;
      const card = body?.card as Body | undefined;
      const cardOk =
        card === undefined ||
        (typeof card === 'object' &&
          card !== null &&
          !Array.isArray(card) &&
          Object.keys(card).every((field) => ['cardNumber', 'expMonth', 'expYear', 'save'].includes(field)) &&
          typeof card.cardNumber === 'string' &&
          Number.isInteger(card.expMonth) &&
          (card.expMonth as number) >= 1 &&
          (card.expMonth as number) <= 12 &&
          Number.isInteger(card.expYear) &&
          (card.expYear as number) >= 2000 &&
          typeof card.save === 'boolean');
      if (
        !body ||
        typeof body !== 'object' ||
        Array.isArray(body) ||
        Object.keys(body).some(
          (field) => !['topUpId', 'amount', 'paymentMethodId', 'card'].includes(field),
        ) ||
        typeof body.topUpId !== 'string' ||
        !validUuid.test(body.topUpId) ||
        !Number.isInteger(body.amount) ||
        (body.amount as number) < 1 ||
        (body.amount as number) > 10000 ||
        (body.paymentMethodId !== undefined &&
          (typeof body.paymentMethodId !== 'string' || !validUuid.test(body.paymentMethodId))) ||
        !cardOk ||
        (body.paymentMethodId !== undefined && card !== undefined)
      )
        throw new AppError(400, 'VALIDATION_ERROR', 'Request validation failed', [
          {
            field: 'body',
            message:
              'topUpId, amount (1-10000), and either a paymentMethodId or a card (not both) are required',
          },
        ]);
      const owner = userId(res);
      const topUpId = body.topUpId;
      const amount = body.amount as number;

      let savedRowId: string | null = null;
      let providerMethodId: string;
      if (card) {
        // A new card: tokenized before anything is written. Kept only when the trainer asked to save it.
        const provider = await tokenizeOrThrow(
          card.cardNumber as string,
          card.expMonth as number,
          card.expYear as number,
        );
        if (card.save) {
          const { row } = await savePaymentMethod(
            owner,
            provider,
            card.expMonth as number,
            card.expYear as number,
          );
          savedRowId = row.id;
          providerMethodId = String(row.provider_method_id);
        } else {
          providerMethodId = String(provider.id);
        }
      } else {
        // Without an explicit method the newest saved card pays. A trainer with no card and no new card cannot top up.
        const [methodRows] =
          body.paymentMethodId === undefined
            ? await pool.query<PaymentMethodRow[]>(
                'SELECT id, provider_method_id FROM payment_methods WHERE user_id=? ORDER BY created_at DESC LIMIT 1',
                [owner],
              )
            : await pool.query<PaymentMethodRow[]>(
                'SELECT id, provider_method_id FROM payment_methods WHERE id=? AND user_id=?',
                [body.paymentMethodId, owner],
              );
        const method = methodRows.at(0);
        if (!method) {
          if (body.paymentMethodId === undefined)
            throw new AppError(409, 'PAYMENT_METHOD_REQUIRED', 'Add a payment method before topping up');
          throw new AppError(404, 'PAYMENT_METHOD_NOT_FOUND', 'Payment method not found');
        }
        savedRowId = method.id;
        providerMethodId = String(method.provider_method_id);
      }

      try {
        await pool.query(
          'INSERT INTO top_ups (top_up_id,user_id,amount_baht,status,payment_method_id) VALUES (?, ?, ?, "PENDING", ?)',
          [topUpId, owner, amount, savedRowId],
        );
      } catch (error) {
        if (isDuplicateEntry(error))
          throw new AppError(409, 'TOP_UP_DUPLICATE', 'Top-up ID has already been processed');
        throw error;
      }
      let provider;
      try {
        provider = await callPayment(paymentBaseUrl, topUpId, amount, providerMethodId);
      } catch {
        await finalizeTopUp(pool, topUpId, 'UNKNOWN', undefined, 'provider_timeout');
        throw new AppError(503, 'DEPENDENCY_UNAVAILABLE', 'Payment provider is temporarily unavailable');
      }
      if (provider.status === 200 && provider.data.status === 'succeeded') {
        const row = await finalizeTopUp(pool, topUpId, 'COMPLETED', provider.data.id);
        res.setHeader('Location', `/pokemart/v1/wallet/top-ups/${topUpId}`);
        return res.status(201).json(asTopUp(row));
      }
      if (provider.status === 400 && provider.data.errorCode === 'resource_missing') {
        await finalizeTopUp(pool, topUpId, 'FAILED', undefined, 'resource_missing');
        throw new AppError(404, 'PAYMENT_METHOD_NOT_FOUND', 'Please save this card again before topping up');
      }
      if (provider.status === 402) {
        const row = await finalizeTopUp(
          pool,
          topUpId,
          'FAILED',
          undefined,
          provider.data.errorCode ?? 'card_declined',
        );
        return res.status(402).json({
          error: {
            code: 'PAYMENT_FAILED',
            message: 'Payment was declined',
            requestId: res.locals.requestId,
            details: [],
          },
          topUp: asTopUp(row),
        });
      }
      await finalizeTopUp(pool, topUpId, 'UNKNOWN', provider.data.id, 'provider_unavailable');
      throw new AppError(503, 'DEPENDENCY_UNAVAILABLE', 'Payment provider is temporarily unavailable');
    } catch (error) {
      next(error);
    }
  });
}
