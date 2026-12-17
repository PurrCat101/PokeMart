import { randomUUID } from 'node:crypto';
import mysql from 'mysql2/promise';
import { expect, test } from '../../support/fixtures/apiFixtures';
import { testConfig } from '../../index';
import { kycUsers } from '../../support/data/kycUsers';
import { openBag, newCheckoutId, closeBag } from '../../support/utils/checkoutBag';
import { cutoffs, expiry } from '../../../apps/pokemart-api/src/campaigns';
import { allocate, type Campaign } from '../../../apps/pokemart-api/src/pricing';
import { rows } from '../../../apps/pokemart-api/src/commerce';

test('monthly allocation follows Bangkok cutoffs and validity is exclusive', () => {
  const c = {
    startsAt: '2026-12-01T00:06+07:00',
    endsAt: '2027-03-01T00:05+07:00',
    schedule: 'MONTHLY',
    monthEnd: true,
  } as Campaign;
  const dates = cutoffs(c, Date.parse('2027-04-01'));
  expect(dates.map((d) => d.toISOString())).toEqual(['2026-12-31T17:05:00.000Z', '2027-01-31T17:05:00.000Z']);
  expect(expiry(c, dates[1]).toISOString()).toBe('2027-02-28T17:00:00.000Z');
  expect(expiry({ ...c, validityDays: 1 }, dates[1]).toISOString()).toBe('2027-02-01T17:05:00.000Z');
});
test('largest remainder allocation is stable across bag order', () => {
  const lines = [2, 1].map((productId) => ({ kind: 'item' as const, productId, quantity: 1 }));
  expect(allocate(lines, [4, 4], 3)).toEqual([1, 2]);
  expect(allocate(lines.reverse(), [4, 4], 3)).toEqual([2, 1]);
});
for (const mode of ['CODE', 'AUTO', 'TIER']) {
  test(
    'campaign ' + mode + ' checks roles, quote validity, discounts and quota',
    async ({ bffRequest: api, testEnvironment }) => {
      const pool = mysql.createPool(testConfig.mysql);
      const bag = await openBag(testEnvironment);
      const admin = kycUsers['none-item'];
      const path = '/api/admin/promotions';
      const login = await (
        await api.post('/api/auth/login', { data: { email: admin.email, password: testConfig.auth.password } })
      ).json();
      const headers = (version = 1) => ({
        Authorization: 'Bearer ' + login.accessToken,
        'Idempotency-Key': randomUUID(),
        'If-Match': String(version),
      });
      let granted = false,
        id = '';
      try {
        await pool.execute("INSERT INTO admin_roles VALUES (?,'MARKETING')", [admin.userId]);
        granted = true;
        expect((await api.get('/api/admin/claims', { headers: headers() })).status()).toBe(403);
        const code = 'LAB' + randomUUID().slice(0, 8).toUpperCase();
        const data = {
          name: code,
          mode,
          ...(mode === 'CODE' ? { code } : {}),
          grants: [1, 1, 1],
          kind: 'FIXED',
          value: 3,
          priority: 1,
          minimum: 0,
          quota: 1,
          include: ['pokemon:' + bag.ids[0]],
          exclude: [],
          startsAt: new Date(Date.now() - 60000).toISOString(),
          endsAt: new Date(Date.now() + 600000).toISOString(),
        };
        expect((await api.post(path, { headers: headers(), data: { ...data, quota: 0 } })).status()).toBe(400);
        const draft = await (await api.post(path, { headers: headers(), data })).json();
        expect(draft).toMatchObject({ state: 'DRAFT' });
        id = draft.id;
        const move = (action: string, v: number) =>
          api.post(path + '/' + id + '/' + action, { headers: headers(v), data: {} });
        expect((await move('publish', 1)).ok()).toBeTruthy();
        let couponCode = mode === 'CODE' ? code : undefined;
        if (mode === 'TIER') {
          const coupons = async () =>
            (await (await api.get('/api/me/coupons')).json()).items.filter((c: { name: string }) => c.name === code);
          const preview = await (await api.get(path + '/' + id + '/preview', { headers: headers() })).json();
          expect(preview.budget).toBe(3);
          const [a, b] = await Promise.all([coupons(), coupons()]);
          expect(a).toEqual(b);
          couponCode = a[0].code;
          const runs = await (await api.get('/api/admin/coupon-runs', { headers: headers() })).json();
          const run = runs.items.find((r: { name: string }) => r.name === code);
          expect(run).toMatchObject({ status: 'COMPLETED', issued: preview.coupons });
          expect(
            (await api.post('/api/admin/coupon-runs/' + run.id + '/retry', { headers: headers(), data: {} })).status(),
          ).toBe(409);
          expect(await coupons()).toHaveLength(1);
        }
        const lines = bag.ids.map((pokemonId) => ({ pokemonId, quantity: 1 }));
        const quote = async () => (await api.post('/api/checkout-quotes', { data: { lines, couponCode } })).json();
        const q = await quote();
        const subtotal = bag.prices[0] + bag.prices[1];
        expect(q).toMatchObject({ summary: { subtotal, discountTotal: 3, netTotal: subtotal - 3 } });
        const checkoutId = newCheckoutId(bag);
        const buy = (quoteId: string) =>
          api.post('/api/checkouts', { data: { checkoutId, lines, couponCode, quoteId } });
        expect((await move('pause', 2)).ok()).toBeTruthy();
        expect((await buy(q.quoteId)).status()).toBe(409);
        expect((await move('resume', 3)).ok()).toBeTruthy();
        const fresh = await quote();
        const result = await (await buy(fresh.quoteId)).json();
        expect(result).toMatchObject({ summary: { netTotal: subtotal - 3 } });
        expect(result.purchases[0].pricing.netAmount).toBe(bag.prices[0] - 3);
        expect(await (await buy(fresh.quoteId)).json()).toEqual(result);
        expect(await (await api.get('/api/checkouts/' + checkoutId)).json()).toEqual(result);
        expect(await rows(pool, 'SELECT * FROM promotion_uses WHERE promotion_id=?', [id])).toHaveLength(1);
        const next = await quote();
        if (mode === 'AUTO') expect(next.summary.discountTotal).toBe(0);
        else expect(next.error.code).toBe('COUPON_UNAVAILABLE');
      } finally {
        if (granted) await pool.execute('DELETE FROM admin_roles WHERE user_id=?', [admin.userId]);
        await pool.execute('DELETE FROM promotions WHERE id=?', [id]);
        await pool.execute('DELETE FROM coupon_grants WHERE promotion_id=?', [id]);
        await pool.execute('DELETE FROM promotion_uses WHERE promotion_id=?', [id]);
        await pool.end();
        await closeBag(bag);
      }
    },
  );
}
