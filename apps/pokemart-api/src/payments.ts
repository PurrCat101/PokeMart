import { postEntry } from './ledger.js';
import type { Pool } from 'mysql2/promise';
import { parsePaymentIntent, type TopUpRow } from './wallet-types.js';
import { appendOutboxEvent } from './outbox.js';

export async function callPayment(
  paymentBaseUrl: string,
  topUpId: string,
  amount: number,
  providerMethodId: string,
) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3000);
  try {
    const response = await fetch(`${paymentBaseUrl}/v1/payment_intents`, {
      method: 'POST',
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': topUpId },
      body: JSON.stringify({
        amount: amount * 100,
        currency: 'thb',
        confirm: true,
        payment_method: providerMethodId,
        metadata: { topUpId },
      }),
    });
    const text = await response.text();
    let data: unknown = {};
    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      throw new Error('Invalid payment response');
    }
    return { status: response.status, data: parsePaymentIntent(data) };
  } finally {
    clearTimeout(timer);
  }
}

export async function finalizeTopUp(
  pool: Pool,
  topUpId: string,
  status: 'COMPLETED' | 'FAILED' | 'UNKNOWN',
  providerPaymentId?: string,
  errorCode?: string,
) {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [rows] = await connection.query<TopUpRow[]>('SELECT * FROM top_ups WHERE top_up_id=? FOR UPDATE', [
      topUpId,
    ]);
    const topUp = rows.at(0);
    if (!topUp) throw new Error('Top-up not found');
    if (topUp.status === 'COMPLETED' || topUp.status === 'FAILED') {
      await connection.commit();
      return topUp;
    }
    // Give an in-flight charge time to settle before the first provider lookup.
    await connection.query(
      `UPDATE top_ups SET status=?, claimed_until=NULL, provider_payment_id=COALESCE(?, provider_payment_id),
       last_error_code=?, next_attempt_at=IF(?='UNKNOWN', NOW(3) + INTERVAL 5 SECOND, next_attempt_at),
       updated_at=NOW(3) WHERE top_up_id=?`,
      [status, providerPaymentId ?? null, errorCode ?? null, status, topUpId],
    );
    if (status === 'COMPLETED')
      await postEntry(connection, topUp.user_id, 'TOP_UP', topUpId, Number(topUp.amount_baht));
    if (status === 'COMPLETED')
      await appendOutboxEvent(connection, {
        type: 'topup.completed',
        userId: topUp.user_id,
        referenceId: topUpId,
        occurredAt: new Date(),
        data: { topUpId, amountBaht: Number(topUp.amount_baht) },
      });
    if (status === 'FAILED')
      await appendOutboxEvent(connection, {
        type: 'topup.failed',
        userId: topUp.user_id,
        referenceId: topUpId,
        occurredAt: new Date(),
        data: { topUpId, reason: errorCode ?? 'unknown' },
      });
    const [updated] = await connection.query<TopUpRow[]>('SELECT * FROM top_ups WHERE top_up_id=?', [
      topUpId,
    ]);
    await connection.commit();
    return updated[0];
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}
