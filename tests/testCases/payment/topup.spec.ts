import { randomUUID } from 'node:crypto';
import mysql, { RowDataPacket } from 'mysql2/promise';
import { expect, test as base } from '../../support/fixtures/apiFixtures';
import { testConfig } from '../../index';
import { PaymentRecoveryWorker } from '../../../apps/pokemart-api/src/payment-recovery-worker';
import { finalizeTopUp } from '../../../apps/pokemart-api/src/payments';

const path = '/api/wallet/top-ups';
const provider = testConfig.paymentMockBaseUrl;
const { userId, walletBalance } = testConfig.environments.real;
const card = { cardNumber: '4242424242424242', expMonth: 12, expYear: new Date().getFullYear() + 2, save: false };
type TopUp = {
  id: string;
  db: mysql.Pool;
  intentUrl: () => string;
  verify: (status: 'COMPLETED' | 'FAILED' | 'UNKNOWN' | 'PENDING') => Promise<void>;
};

// One fresh top-up id and database pool per test. Afterwards the top-up row is removed and the wallet put back.
const test = base.extend<{ topUp: TopUp }>({
  topUp: async ({}, use) => {
    const id = randomUUID();
    const db = mysql.createPool(testConfig.mysql);
    const intentUrl = () => provider + '/v1/payment_intents/pi_' + id.replaceAll('-', '');
    const verify: TopUp['verify'] = async (status) => {
      const [payments] = await db.execute<RowDataPacket[]>('SELECT status FROM top_ups WHERE top_up_id=?', [id]);
      expect(payments).toEqual([{ status }]);
      const [rows] = await db.execute<RowDataPacket[]>('SELECT balance FROM user_wallet WHERE user_id=?', [userId]);
      expect(Number(rows[0].balance)).toBe(walletBalance + (status === 'COMPLETED' ? 50 : 0));
      const [entries] = await db.execute<RowDataPacket[]>("SELECT delta, balance_after FROM wallet_entries WHERE kind='TOP_UP' AND reference_id=?", [id]);
      expect(entries).toEqual(status === 'COMPLETED' ? [{ delta: 50, balance_after: walletBalance + 50 }] : []);
      const [events] = await db.execute<RowDataPacket[]>('SELECT type FROM outbox_events WHERE reference_id=?', [id]);
      const terminal = status === 'COMPLETED' || status === 'FAILED';
      expect(events).toEqual(terminal ? [{ type: 'topup.' + status.toLowerCase() }] : []);
    };
    try {
      await use({ id, db, intentUrl, verify });
    } finally {
      try {
        await db.execute('DELETE FROM top_ups WHERE top_up_id=?', [id]);
        await db.execute('UPDATE user_wallet SET balance=? WHERE user_id=?', [walletBalance, userId]);
      } finally {
        await db.end();
      }
    }
  },
});

for (const declined of [false, true]) {
  test(declined ? 'declined lab card leaves balance unchanged' : 'successful top-up credits the exact amount', async ({ bffRequest, request, topUp: { id, intentUrl, verify } }) => {
    const source = declined ? { ...card, cardNumber: '4000000000000002' } : card;
    const response = await bffRequest.post(path, { data: { topUpId: id, amount: 50, card: source } });
    expect(response.status()).toBe(declined ? 402 : 201);
    const intent = await request.get(intentUrl());
    expect(intent.headers()['x-lab-charge-count']).toBe(declined ? '0' : '1');
    expect(await intent.json()).toMatchObject({ amount: 5000, currency: 'thb', status: declined ? 'canceled' : 'succeeded' });
    await verify(declined ? 'FAILED' : 'COMPLETED');
  });
}

test('concurrent duplicate credits once and emits once', async ({ bffRequest, request, topUp: { id, intentUrl, verify } }) => {
  const send = () => bffRequest.post(path, { data: { topUpId: id, amount: 50, card } });
  const responses = await Promise.all([send(), send()]);
  expect(responses.map(r => r.status()).sort()).toEqual([201, 409]);
  expect(await responses.find(r => r.status() === 409)!.json()).toMatchObject({ error: { code: 'TOP_UP_DUPLICATE' } });
  expect((await send()).status()).toBe(409);
  expect((await request.get(intentUrl())).headers()['x-lab-charge-count']).toBe('1');
  await verify('COMPLETED');
});

test('invalid amount creates no top-up', async ({ bffRequest, topUp: { id } }) => {
  const response = await bffRequest.post(path, { data: { topUpId: id, amount: 0, card } });
  expect(response.status()).toBe(400);
  expect((await bffRequest.get(path + '/' + id)).status()).toBe(404);
});

for (const fault of ['decline', 'http_500', 'timeout_before_charge', 'charged_response_lost']) {
  test(fault, async ({ request, bffRequest, topUp: { id, db, intentUrl, verify } }) => {
    const setup = await request.put(provider + '/__test/faults', { data: { topUpId: id, fault } });
    expect(setup.ok()).toBeTruthy();
    const response = await bffRequest.post(path, { data: { topUpId: id, amount: 50, card } });
    expect(response.status()).toBe(fault === 'decline' ? 402 : 503);
    if (fault !== 'decline') {
      await verify('UNKNOWN');
      expect((await (await bffRequest.get(path + '/' + id)).json()).status).toBe('UNKNOWN');
      const intent = await request.get(intentUrl());
      if (fault === 'charged_response_lost') {
        expect(intent.headers()['x-lab-charge-count']).toBe('1');
        expect((await intent.json()).status).toBe('succeeded');
      } else {
        expect(intent.status()).toBe(404);
      }
      await db.execute('UPDATE top_ups SET next_attempt_at=NOW(3) WHERE top_up_id=?', [id]);
    }
    const recover = () => new PaymentRecoveryWorker(db, provider).recoverDue(id);
    const [retry] = await Promise.all([
      bffRequest.post(path, { data: { topUpId: id, amount: 50, card } }),
      recover(), recover(),
    ]);
    expect(retry.status()).toBe(409);
    await recover();
    const expected = fault === 'charged_response_lost' ? 'COMPLETED' : 'FAILED';
    expect((await (await bffRequest.get(path + '/' + id)).json()).status).toBe(expected);
    if (expected === 'COMPLETED') expect((await request.get(intentUrl())).headers()['x-lab-charge-count']).toBe('1');
    await verify(expected);
  });
}

test('skip live and leased payments, recover stale PENDING once', async ({ request, topUp: { id, db, intentUrl, verify } }) => {
  const send = () => request.post(provider + '/v1/payment_intents', {
    headers: { 'Idempotency-Key': id }, data: { amount: 5000, currency: 'thb', confirm: true, metadata: { topUpId: id } },
  });
  const charge = await send();
  expect(charge.ok()).toBeTruthy();
  expect(await (await send()).json()).toEqual(await charge.json());
  expect((await request.get(intentUrl())).headers()['x-lab-charge-count']).toBe('1');
  await db.execute('INSERT INTO top_ups (top_up_id,user_id,amount_baht) VALUES (?,?,50)', [id, userId]);
  const worker = new PaymentRecoveryWorker(db, provider);
  await worker.recoverDue(id);
  await verify('PENDING');
  await db.execute('UPDATE top_ups SET created_at=NOW()-INTERVAL 2 MINUTE, claimed_until=NOW()+INTERVAL 1 MINUTE WHERE top_up_id=?', [id]);
  await worker.recoverDue(id);
  await verify('PENDING');
  await db.execute('UPDATE top_ups SET claimed_until=NULL WHERE top_up_id=?', [id]);
  await Promise.all([worker.recoverDue(id), new PaymentRecoveryWorker(db, provider).recoverDue(id)]);
  await verify('COMPLETED');
  await Promise.all([finalizeTopUp(db, id, 'COMPLETED'), finalizeTopUp(db, id, 'FAILED')]);
  await verify('COMPLETED');
});
