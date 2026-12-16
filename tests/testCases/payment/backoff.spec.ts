import { test, expect } from '@playwright/test';
import type { RowDataPacket } from 'mysql2/promise';
import { paymentData, paymentSandbox } from '../../support/data/paymentFactory';
import { PaymentRecoveryWorker } from '../../../apps/pokemart-api/src/payment-recovery-worker';

test('network failures back off and stop at ten attempts', async () => {
  const data = paymentData(4100);
  const isolated = await paymentSandbox(data);
  try {
    const worker = new PaymentRecoveryWorker(isolated, 'http://127.0.0.1:1');
    for (let attempt = 1; attempt <= 11; attempt++) {
      await isolated.execute('UPDATE top_ups SET next_attempt_at=NOW(3) WHERE top_up_id=?', [data.id]);
      await worker.sweep();
      const [rows] = await isolated.query<RowDataPacket[]>(
        'SELECT status, attempt_count, claimed_until, TIMESTAMPDIFF(SECOND,NOW(3),next_attempt_at) AS delay FROM top_ups');
      expect(rows[0]).toMatchObject({ status: 'UNKNOWN', attempt_count: Math.min(10, attempt), claimed_until: null });
      if (attempt <= 10) {
        const delay = Math.min(3600, 60 * 2 ** (attempt - 1));
        expect(rows[0].delay).toBeGreaterThanOrEqual(delay - 3);
        expect(rows[0].delay).toBeLessThanOrEqual(delay);
        await worker.sweep();
        const [after] = await isolated.query<RowDataPacket[]>('SELECT attempt_count FROM top_ups');
        expect(after[0].attempt_count).toBe(attempt);
      } else {
        expect(rows[0].delay).toBeLessThanOrEqual(0);
      }
    }
  } finally {
    await isolated.end();
  }
});
