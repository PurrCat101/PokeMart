import { test, expect } from '@playwright/test';
import type { RowDataPacket } from 'mysql2/promise';
import { PaymentRecoveryWorker } from '../../../apps/pokemart-api/src/payment-recovery-worker';
import { paymentData, paymentSandbox } from '../../support/data/paymentFactory';
import { testConfig } from '../../index';

const control = 'http://127.0.0.1:18474/proxies';

for (const [index, type] of ['latency', 'reset_peer'].entries()) {
  test(`payment lookup recovers after downstream ${type}`, async ({ request }) => {
    const data = paymentData(4200 + index);
    const port = 18475 + index;
    const name = 'payment-' + data.id;
    const endpoint = control + '/' + name;
    await expect.poll(async () => (await request.get(control).catch(() => null))?.status()).toBe(200);
    const charge = await request.post(testConfig.paymentMockBaseUrl + '/v1/payment_intents', {
      headers: { 'Idempotency-Key': data.id },
      data: { amount: data.amount * 100, currency: 'thb', confirm: true },
    });
    expect(charge.ok()).toBeTruthy();
    const created = await request.post(control, {
      data: { name, listen: '0.0.0.0:' + port, upstream: 'payment-mock:4004' },
    });
    expect(created.ok(), await created.text()).toBeTruthy();
    try {
      const db = await paymentSandbox(data);
      try {
        const base = 'http://127.0.0.1:' + port;
        const worker = new PaymentRecoveryWorker(db, base);
        const lookup = base + '/v1/payment_intents/pi_' + data.id.replaceAll('-', '');
        expect((await request.get(lookup)).ok()).toBeTruthy();
        const toxic = await request.post(endpoint + '/toxics', {
          data: { name: 'fault', type, stream: 'downstream', toxicity: 1,
            attributes: type === 'latency' ? { latency: 4500 } : { timeout: 0 } },
        });
        expect(toxic.ok(), await toxic.text()).toBeTruthy();
        const state = async () => {
          const [rows] = await db.execute<RowDataPacket[]>(
            `SELECT status, balance, attempt_count, (SELECT COUNT(*) FROM outbox_events WHERE reference_id=?) AS events
             FROM top_ups JOIN user_wallet USING(user_id) WHERE top_up_id=?`, [data.id, data.id]);
          return rows[0];
        };
        const started = Date.now();
        await worker.recoverDue(data.id);
        if (type === 'latency') expect(Date.now() - started).toBeGreaterThanOrEqual(2800);
        expect(await state()).toMatchObject({ status: 'UNKNOWN', balance: data.balance, attempt_count: 1, events: 0 });
        expect((await request.delete(endpoint + '/toxics/fault')).ok()).toBeTruthy();
        await db.execute('UPDATE top_ups SET next_attempt_at=NOW(3) WHERE top_up_id=?', [data.id]);
        await worker.recoverDue(data.id);
        await worker.recoverDue(data.id);
        expect(await state()).toMatchObject({ status: 'COMPLETED', balance: data.balance + data.amount, events: 1 });
      } finally {
        await db.end();
      }
    } finally {
      expect((await request.delete(endpoint)).ok()).toBeTruthy();
    }
  });
}
