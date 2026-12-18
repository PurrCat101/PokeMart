import { randomUUID } from 'node:crypto';
import mysql from 'mysql2/promise';
import { test, expect } from '../../support/fixtures/apiFixtures';
import { testConfig } from '../../index';
import { kycUsers } from '../../support/data/kycUsers';
import { openBag, closeBag, newCheckoutId } from '../../support/utils/checkoutBag';
import { period, qualify, localDay } from '../../../apps/pokemart-api/src/membership';
import { rows, transaction } from '../../../apps/pokemart-api/src/commerce';
import { registerDelivery } from '../../../apps/pokemart-api/src/receipts';

test('Bangkok half-year, annual reset and direct promotion require all thresholds', () => {
  expect(localDay(period(new Date('2026-06-30T16:59:59Z')).start)).toBe('2026-01-01');
  expect(localDay(period(new Date('2026-06-30T17:00:00Z')).start)).toBe('2026-07-01');
  expect(period(new Date('2026-12-31T17:00:00Z')).year).toBe(2027);
  expect(qualify(20000, 15, 200)).toBe('GOLD');
  expect(qualify(20000, 14, 200)).toBe('SILVER');
  expect(qualify(20000, 4, 200)).toBe('BRONZE');
});

for (const scenario of ['accept', 'expire', 'FULL_REFUND', 'PARTIAL_REFUND', 'DENIED']) {
  test('receipt and loyalty • ' + scenario, async ({ bffRequest: api, testEnvironment }) => {
    const bag = await openBag(testEnvironment);
    const pool = mysql.createPool(testConfig.mysql);
    const checkoutId = newCheckoutId(bag);
    const admin = kycUsers['none-item'];
    let granted = false;
    const headers = (v = 1) => ({ 'If-Match': String(v), 'Idempotency-Key': randomUUID() });
    try {
      const before = await (await api.get('/api/membership')).json();
      expect(before.progress).toBeDefined();
      const order = await (
        await api.post('/api/checkouts', { data: { checkoutId, lines: [{ pokemonId: bag.ids[0], quantity: 1 }] } })
      ).json();
      const id = order.purchases[0].purchaseId;
      const path = '/api/purchases/' + id;
      const refused = scenario === 'FULL_REFUND';
      const status = refused ? 'REFUSED' : 'DELIVERED';
      await transaction(pool, async (db) => {
        await db.execute('UPDATE shipments SET delivery_status=? WHERE purchase_id=?', [status, id]);
        await registerDelivery(db, id, status);
      });
      const receipt = async () => (await api.get(path + '/receipt')).json();
      const initial = await receipt();
      expect(initial.state).toBe(refused ? 'UNDER_REVIEW' : 'AWAITING_CONFIRMATION');
      const price = bag.prices[0];
      let refundAmount = 0;
      if (scenario === 'accept') {
        expect((await api.post(path + '/accept', { headers: headers(2), data: {} })).status()).toBe(412);
        const options = { headers: headers(), data: {} };
        for (const res of await Promise.all([api.post(path + '/accept', options), api.post(path + '/accept', options)]))
          expect(await res.json()).toEqual({ state: 'ACCEPTED' });
      } else if (scenario === 'expire') {
        await pool.execute('UPDATE purchase_receipts SET confirm_by=NOW()-INTERVAL 1 MINUTE WHERE purchase_id=?', [id]);
        await api.get('/api/membership');
        expect((await receipt()).state).toBe('AUTO_ACCEPTED');
      } else {
        const claimId =
          initial.claimId ??
          (
            await (
              await api.post(path + '/claims', {
                headers: headers(),
                data: { reasonCode: 'DAMAGED', quantity: 1, description: 'Broken' },
              })
            ).json()
          ).claimId;
        expect(claimId).toBeTruthy();
        const url = '/api/admin/claims/' + claimId;
        expect((await api.get(url)).status()).toBe(403);
        const login = await (
          await api.post('/api/auth/login', { data: { email: admin.email, password: testConfig.auth.password } })
        ).json();
        await pool.execute("INSERT INTO admin_roles VALUES (?,'ADMIN')", [admin.userId]);
        granted = true;
        const auth = { Authorization: 'Bearer ' + login.accessToken };
        expect((await api.post(url + '/review', { headers: { ...auth, ...headers() }, data: {} })).status()).toBe(200);
        // The admin decides the amount: the customer is credited exactly that, no more and no less.
        refundAmount = refused ? price : scenario === 'PARTIAL_REFUND' ? Math.max(1, Math.floor(price / 2)) : 0;
        const walletBalance = async () => Number((await (await api.get('/api/wallet')).json()).wallet.balance);
        const balanceBefore = await walletBalance();
        // An amount the rules do not allow is refused and moves no money.
        const wrongAmount = scenario === 'FULL_REFUND' ? price + 1 : scenario === 'PARTIAL_REFUND' ? price : 1;
        const rejected = await api.post(url + '/decision', {
          headers: { ...auth, ...headers(2) },
          data: {
            decision: scenario,
            refundAmount: wrongAmount,
            customerReason: 'Wrong amount',
            returnedQty: +refused,
            missingQty: 0,
            restockQty: +refused,
            returnStatus: refused ? 'RECEIVED' : 'NOT_REQUIRED',
          },
        });
        expect(rejected.status()).toBe(422);
        expect((await rejected.json()).error?.code ?? (await rejected.json()).code).toBe('INVALID_CLAIM_DECISION');
        expect(await walletBalance()).toBe(balanceBefore);
        const data = {
          decision: scenario,
          refundAmount,
          customerReason: 'Checked',
          returnedQty: +refused,
          missingQty: 0,
          restockQty: +refused,
          returnStatus: refused ? 'RECEIVED' : 'NOT_REQUIRED',
        };
        const options = { headers: { ...auth, ...headers(2) }, data };
        const results = await Promise.all([api.post(url + '/decision', options), api.post(url + '/decision', options)]);
        for (const result of results) expect(await result.json()).toMatchObject({ status: 'RESOLVED', refundAmount });
        expect(await rows(pool, 'SELECT * FROM wallet_refunds WHERE claim_id=?', [claimId])).toHaveLength(
          refundAmount ? 1 : 0,
        );
        // The customer's wallet moves by exactly the approved amount, once, even though the decision was sent twice.
        expect(await walletBalance()).toBe(balanceBefore + refundAmount);
        const ledger = await (await api.get('/api/wallet/transactions?kind=REFUND&limit=5')).json();
        const { refundId } = await results[0].json();
        if (refundAmount) {
          const entries = ledger.items.filter((item: { referenceId: string }) => item.referenceId === refundId);
          expect(entries).toHaveLength(1);
          expect(entries[0]).toMatchObject({ kind: 'REFUND', delta: refundAmount, balanceAfter: balanceBefore + refundAmount });
        } else {
          expect(refundId ?? null).toBeNull();
        }
      }
      expect(Number((await receipt()).qualifyingTotal)).toBe(price - refundAmount);
      const after = await (await api.get('/api/membership')).json();
      expect(after.progress.orderCount).toBe(before.progress.orderCount + Number(price > refundAmount));
      expect(after.progress.netSpend).toBe(before.progress.netSpend + price - refundAmount);
    } finally {
      if (granted) await pool.execute('DELETE FROM admin_roles WHERE user_id=?', [admin.userId]);
      await pool.execute(
        'UPDATE loyalty_accounts a JOIN membership_qualifications q ON q.user_id=a.user_id SET a.year_net_spend=a.year_net_spend-q.qualifying_total WHERE q.source_id=? AND a.calendar_year=YEAR(q.completed_at+INTERVAL 7 HOUR)',
        [checkoutId],
      );
      await pool.execute('DELETE FROM membership_qualifications WHERE source_id=?', [checkoutId]);
      await pool.end();
      await closeBag(bag);
    }
  });
}
