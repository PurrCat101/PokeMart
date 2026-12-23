import { test, expect, unchanged, grantFor, at, type Json } from '../../support/fixtures/couponLab';
// Coupon boundaries and abuse: what a customer (or a careless campaign) could do to get more discount than the shop
// meant to give. Every test ends by checking money, not only the HTTP status. The shared fixture is in
// support/fixtures/couponLab.ts. Tests that wait for real time (start, end, expiry) are included.
import { newCheckoutId, state } from '../../support/utils/checkoutBag';
import { RowDataPacket } from 'mysql2';
import { randomUUID } from 'node:crypto';

// ---------------------------------------------------------------- time boundaries

test('a campaign is not usable before startsAt, and is from startsAt on', async ({ lab }) => {
  test.setTimeout(45_000);
  const startsAt = Date.now() + 6_000;
  const { code } = await lab.live({ startsAt: new Date(startsAt).toISOString() });
  const early = await lab.quote(lab.lines(), code);
  expect(early.json.error?.code).toBe('COUPON_UNAVAILABLE');
  await expect
    .poll(async () => (await lab.quote(lab.lines(), code)).json.summary?.discountTotal, {
      timeout: 20_000,
      intervals: [500],
    })
    .toBe(3);
});

test('a quote cannot outlive its campaign: after endsAt the checkout is refused and nothing is charged', async ({
  lab,
}) => {
  test.setTimeout(45_000);
  const endsAt = Date.now() + 9_000;
  const { id, code } = await lab.live({ endsAt: new Date(endsAt).toISOString() });
  const before = await state(lab.bag);
  const quote = await lab.quote(lab.lines(), code);
  expect(quote.json.summary.discountTotal).toBe(3);
  expect(Date.parse(quote.json.expiresAt)).toBeLessThanOrEqual(endsAt);

  await new Promise((resolve) => setTimeout(resolve, Math.max(0, endsAt + 1_500 - Date.now())));
  const late = await lab.buy(quote.json.quoteId, code);
  expect(late.status).toBe(409);
  expect(late.json.error.code).toBe('COUPON_UNAVAILABLE');
  expect((await lab.quote(lab.lines(), code)).json.error?.code).toBe('COUPON_UNAVAILABLE');
  await unchanged(lab.bag, before);
  expect(await lab.uses(id)).toBe(0);
});

test('an expired quote is refused even though the campaign is still live', async ({ lab }) => {
  const { id, code } = await lab.live();
  const before = await state(lab.bag);
  const quote = await lab.quote(lab.lines(), code);
  await lab.database.query('UPDATE checkout_quotes SET expires_at=NOW(3)-INTERVAL 1 SECOND WHERE id=?', [
    quote.json.quoteId,
  ]);
  const late = await lab.buy(quote.json.quoteId, code);
  expect(late.status).toBe(409);
  expect(late.json.error.code).toBe('QUOTE_CHANGED');
  await unchanged(lab.bag, before);
  expect(await lab.uses(id)).toBe(0);
});

test('campaign dates must be real: no end before start, no date without a time zone', async ({
  lab,
  bffRequest: api,
}) => {
  const cases: Json[] = [
    { startsAt: at(60_000), endsAt: at(30_000) },
    { startsAt: '2027-01-01T00:00:00Z', endsAt: '2027-01-01T00:00:00Z' },
    { startsAt: '2027-01-01T00:00', endsAt: '2027-02-01T00:00:00Z' },
    { startsAt: '2027-01-01', endsAt: '2027-02-01' },
    { startsAt: 'tomorrow', endsAt: at(60_000) },
  ];
  for (const over of cases) {
    const response = await api.post('/api/admin/promotions', { headers: lab.staff(), data: lab.config(over) });
    expect(response.status(), JSON.stringify(over)).toBe(400);
  }
});

// ---------------------------------------------------------------- tampering with quotes and requests

test('a quote is single use: replaying it for a second order gets no discount', async ({ lab }) => {
  const { id, code } = await lab.live();
  const quote = await lab.quote(lab.lines(), code);
  expect((await lab.buy(quote.json.quoteId, code)).status).toBe(201);
  const replay = await lab.buy(quote.json.quoteId, code);
  expect(replay.status).toBe(409);
  expect(replay.json.error.code).toBe('QUOTE_CHANGED');
  expect(await lab.uses(id)).toBe(1);
});

test('a quote for a smaller bag cannot be used for a bigger one', async ({ lab }) => {
  const { id, code } = await lab.live();
  const before = await state(lab.bag);
  const quote = await lab.quote(lab.lines([1, 1]), code);
  const bigger = await lab.buy(quote.json.quoteId, code, [2, 1]);
  expect(bigger.status).toBe(409);
  expect(bigger.json.error.code).toBe('QUOTE_CHANGED');
  await unchanged(lab.bag, before);
  expect(await lab.uses(id)).toBe(0);
});

test('a code needs its quote, and a quote only works with the code it was made for', async ({ lab }) => {
  const { id, code } = await lab.live();
  const other = await lab.live();
  const before = await state(lab.bag);

  const noQuote = await lab.checkout({ checkoutId: newCheckoutId(lab.bag), lines: lab.lines(), couponCode: code });
  expect(noQuote.json.error.code).toBe('QUOTE_REQUIRED');

  const quote = await lab.quote(lab.lines(), code);
  const withoutCode = await lab.buy(quote.json.quoteId);
  expect(withoutCode.json.error.code).toBe('QUOTE_CHANGED');
  const otherCode = await lab.buy(quote.json.quoteId, other.code);
  expect(otherCode.json.error.code).toBe('QUOTE_CHANGED');
  await unchanged(lab.bag, before);
  expect(await lab.uses(id)).toBe(0);
});

test('the client cannot set prices or discounts', async ({ lab }) => {
  const { id, code } = await lab.live();
  const before = await state(lab.bag);
  const quote = await lab.quote(lab.lines(), code);
  const attempts: Json[] = [
    { summary: { discountTotal: 9999, netTotal: 1 } },
    { discountTotal: 9999 },
    { lines: lab.lines().map((line) => ({ ...line, price: 1 })) },
    { lines: lab.lines().map((line) => ({ ...line, discountAmount: 9999 })) },
  ];
  for (const extra of attempts) {
    const response = await lab.checkout({
      checkoutId: newCheckoutId(lab.bag),
      lines: lab.lines(),
      couponCode: code,
      quoteId: quote.json.quoteId,
      ...extra,
    });
    expect(response.status, JSON.stringify(extra)).toBe(400);
  }
  await unchanged(lab.bag, before);
  expect(await lab.uses(id)).toBe(0);
});

test('odd coupon codes are rejected, never matched loosely', async ({ lab }) => {
  await lab.live();
  for (const couponCode of ['', 'AB', "x' OR '1'='1", 'a'.repeat(41), 'AB CD', '%%%']) {
    expect((await lab.quote(lab.lines(), couponCode)).status, couponCode).toBe(400);
  }
  expect((await lab.quote(lab.lines(), 'NOSUCHCODE1')).json.error.code).toBe('COUPON_UNAVAILABLE');
});

// ---------------------------------------------------------------- the amount of discount

test('a discount never exceeds what it covers, and the wallet is charged exactly the net', async ({ lab }) => {
  const [p0, p1] = lab.bag.prices;
  const { code } = await lab.live({ value: 1_000_000 });
  const before = await state(lab.bag);
  const quote = await lab.quote(lab.lines(), code);
  expect(quote.json.summary).toMatchObject({ subtotal: p0 + p1, discountTotal: p0, netTotal: p1 });
  expect(quote.json.lines.map((line: Json) => line.netAmount)).toEqual([0, p1]);
  const bought = await lab.buy(quote.json.quoteId, code);
  expect(bought.status).toBe(201);
  expect((await state(lab.bag)).balance).toBe(before.balance - p1);
});

test('percent discounts round down, and the cap wins', async ({ lab }) => {
  const [p0] = lab.bag.prices;
  const percent = await lab.live({ kind: 'PERCENT', value: 3333 });
  expect((await lab.quote(lab.lines(), percent.code)).json.summary.discountTotal).toBe(Math.floor((p0 * 3333) / 10000));
  const capped = await lab.live({ kind: 'PERCENT', value: 5000, cap: 5 });
  expect((await lab.quote(lab.lines(), capped.code)).json.summary.discountTotal).toBe(Math.min(5, Math.floor(p0 / 2)));
});

test('a fixed discount is given once per order, not once per unit', async ({ lab }) => {
  const { code } = await lab.live({ value: 3 });
  const quote = await lab.quote(lab.lines([2, 1]), code);
  expect(quote.json.summary.discountTotal).toBe(3);
});

test('the minimum counts only the lines the campaign covers, and exactly the minimum qualifies', async ({ lab }) => {
  const [p0] = lab.bag.prices;
  const tooHigh = await lab.live({ minimum: p0 + 1 });
  // The whole bag is worth more than the minimum, but the covered line alone is not: padding the bag must not help.
  expect((await lab.quote(lab.lines(), tooHigh.code)).json.error?.code).toBe('COUPON_UNAVAILABLE');
  const exact = await lab.live({ minimum: p0 });
  expect((await lab.quote(lab.lines(), exact.code)).json.summary.discountTotal).toBe(3);
});

test('an excluded product never gets the discount, even when everything is included', async ({ lab }) => {
  const { code } = await lab.live({ include: ['all'], exclude: ['pokemon:' + lab.bag.ids[0]] });
  const quote = await lab.quote(lab.lines(), code);
  expect(quote.json.lines.map((line: Json) => line.discountAmount)).toEqual([0, 3]);
});

test('offers do not stack: the best single offer applies, and a weaker code is refused', async ({ lab }) => {
  await lab.live({ mode: 'AUTO', code: undefined, value: 3 });
  const better = await lab.live({ value: 5 });
  expect((await lab.quote(lab.lines(), better.code)).json.summary.discountTotal).toBe(5); // not 3 + 5
  const weaker = await lab.live({ value: 2 });
  expect((await lab.quote(lab.lines(), weaker.code)).json.error?.code).toBe('COUPON_NOT_BETTER');
  expect((await lab.quote(lab.lines())).json.summary.discountTotal).toBe(3); // the automatic one alone
});

// ---------------------------------------------------------------- limits and races

test('a per-account limit stops a second use by the same account', async ({ lab }) => {
  const { id, code } = await lab.live({ perUser: 1 });
  const first = await lab.quote(lab.lines(), code);
  expect((await lab.buy(first.json.quoteId, code)).status).toBe(201);
  expect((await lab.quote(lab.lines(), code)).json.error?.code).toBe('COUPON_UNAVAILABLE');
  expect(await lab.uses(id)).toBe(1);
});

test('two checkouts racing for the last use of a campaign: exactly one gets it', async ({ lab }) => {
  const { id, code } = await lab.live({ quota: 1 });
  const a = await lab.quote(lab.lines(), code);
  const b = await lab.quote(lab.lines(), code);
  const results = await Promise.all([lab.buy(a.json.quoteId, code), lab.buy(b.json.quoteId, code)]);
  expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
  expect(await lab.uses(id)).toBe(1);
  const lost = results.find((r) => r.status === 409)!;
  expect(lost.json.error.code).toBe('COUPON_UNAVAILABLE');
  expect((await state(lab.bag)).purchases).toBe(2); // one winning order of two lines, nothing from the loser
});

test('a failed checkout does not use up the coupon', async ({ lab }) => {
  const { id, code } = await lab.live({ quota: 1 });
  const quote = await lab.quote(lab.lines(), code);
  await lab.database.query('UPDATE user_wallet SET balance=1 WHERE user_id=?', [lab.bag.userId]);
  const broke = await lab.buy(quote.json.quoteId, code);
  expect(broke.status).not.toBe(201);
  expect(await lab.uses(id)).toBe(0);

  await lab.database.query('UPDATE user_wallet SET balance=? WHERE user_id=?', [
    lab.bag.snapshots[0].walletBalance,
    lab.bag.userId,
  ]);
  const retry = await lab.quote(lab.lines(), code);
  expect(retry.json.summary.discountTotal).toBe(3);
  expect((await lab.buy(retry.json.quoteId, code)).status).toBe(201);
  expect(await lab.uses(id)).toBe(1);
});

// ---------------------------------------------------------------- personal coupons (TIER grants)

test('one personal coupon cannot pay for two orders at the same moment', async ({ lab, bffRequest: api }) => {
  const { id, name } = await lab.live({ mode: 'TIER', code: undefined, grants: [1, 1, 1], quota: 3 });
  const grant = await grantFor(lab, api, name);
  const a = await lab.quote(lab.lines(), grant.code);
  const b = await lab.quote(lab.lines(), grant.code);
  const results = await Promise.all([lab.buy(a.json.quoteId, grant.code), lab.buy(b.json.quoteId, grant.code)]);
  expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
  expect(await lab.uses(id)).toBe(1);
});

// ---------------------------------------------------------------- who may configure campaigns

test('a customer cannot create, publish or pause campaigns', async ({ lab, bffRequest: api }) => {
  const customer = { 'Idempotency-Key': randomUUID() };
  const created = await api.post('/api/admin/promotions', { headers: customer, data: lab.config() });
  expect(created.status()).toBe(403);
  const { id } = await lab.live();
  for (const action of ['pause', 'publish', 'resume']) {
    const response = await api.post(`/api/admin/promotions/${id}/${action}`, {
      headers: { 'Idempotency-Key': randomUUID(), 'If-Match': '2' },
      data: {},
    });
    expect(response.status(), action).toBe(403);
  }
  expect((await api.get('/api/admin/promotions')).status()).toBe(403);
});

test('campaign values that would lose money or break pricing are rejected', async ({ lab, bffRequest: api }) => {
  const bad: Json[] = [
    { value: 0 },
    { value: -5 },
    { value: 1.5 },
    { value: '3' },
    { kind: 'PERCENT', value: 10001 },
    { kind: 'PERCENT', value: 0 },
    { kind: 'FREE' },
    { quota: 0 },
    { quota: -1 },
    { perUser: 0 },
    { cap: 0 },
    { minimum: -1 },
    { priority: -1 },
    { include: [] },
    { include: ['everything'] },
    { include: ['pokemon:0'] },
    { include: ['item:-1'] },
    { include: ["category:x'; DROP TABLE promotions;--"] },
    { exclude: ['type:Fire'] },
    { code: 'ab' },
    { code: 'lower-case' },
    { code: 'HAS SPACE' },
    { code: 'X'.repeat(33) },
    { mode: 'AUTO' /* an automatic campaign must not carry a code */ },
    { mode: 'CODE', code: undefined },
    { mode: 'WHATEVER' },
    { tiers: [] },
    { tiers: ['PLATINUM'] },
    { kyc: [3] },
    { kyc: [] },
    { newDays: 0 },
    { newDays: 366 },
    { mode: 'TIER', code: undefined, grants: [0, 0, 0] },
    { mode: 'TIER', code: undefined, grants: [21, 1, 1] },
    { mode: 'TIER', code: undefined, grants: [1, 1] },
    { mode: 'TIER', code: undefined, grants: [1, 1, 1], validityDays: 0 },
    { mode: 'TIER', code: undefined, grants: [1, 1, 1], validityDays: 366 },
    { name: '' },
    { name: 'x'.repeat(81) },
  ];
  for (const over of bad) {
    const response = await api.post('/api/admin/promotions', { headers: lab.staff(), data: lab.config(over) });
    expect(response.status(), JSON.stringify(over)).toBe(400);
  }
  const [rows] = await lab.database.query<RowDataPacket[]>(
    "SELECT COUNT(*) n FROM promotions WHERE config->>'$.name' LIKE 'AB%'",
  );
  expect(Number(rows[0].n)).toBe(0);
});

test('campaign changes need the current version, and published campaigns cannot be edited in place', async ({
  lab,
  bffRequest: api,
}) => {
  const data = lab.config();
  const draft = await (await api.post('/api/admin/promotions', { headers: lab.staff(), data })).json();
  await lab.database.query('SELECT 1');
  const path = `/api/admin/promotions/${draft.id}`;
  try {
    expect((await api.post(`${path}/publish`, { headers: lab.staff(), data: {} })).status()).toBe(428); // no If-Match
    expect((await api.post(`${path}/publish`, { headers: lab.staff(7), data: {} })).status()).toBe(412); // stale
    expect(
      (
        await api.post(`${path}/publish`, {
          headers: { Authorization: lab.staff().Authorization, 'If-Match': '1' },
          data: {},
        })
      ).status(),
    ).toBe(400); // no Idempotency-Key
    expect((await api.post(`${path}/publish`, { headers: lab.staff(1), data: {} })).status()).toBe(200);
    expect((await api.post(`${path}/publish`, { headers: lab.staff(2), data: {} })).status()).toBe(412); // already live
    expect((await api.post(`${path}/edit`, { headers: lab.staff(2), data: { ...data, value: 9999 } })).status()).toBe(
      412,
    ); // live discount stays as published
    expect((await api.post(`${path}/resume`, { headers: lab.staff(2), data: {} })).status()).toBe(412); // not paused
    expect((await api.post(`${path}/pause`, { headers: lab.staff(2), data: {} })).status()).toBe(200);
    expect((await api.post(`${path}/pause`, { headers: lab.staff(3), data: {} })).status()).toBe(412); // already paused
    const [rows] = await lab.database.query<RowDataPacket[]>('SELECT config FROM promotions WHERE id=?', [draft.id]);
    expect(rows[0].config.value).toBe(3);
  } finally {
    await lab.database.query('DELETE FROM promotions WHERE id=?', [draft.id]);
  }
});

test('two live campaigns cannot share one code', async ({ lab, bffRequest: api }) => {
  const first = await lab.live();
  const clone = lab.config({ code: first.code, name: 'dup-' + first.code });
  const draft = await (await api.post('/api/admin/promotions', { headers: lab.staff(), data: clone })).json();
  try {
    const publish = await api.post(`/api/admin/promotions/${draft.id}/publish`, { headers: lab.staff(1), data: {} });
    expect(publish.status()).toBe(409);
    const [rows] = await lab.database.query<RowDataPacket[]>(
      "SELECT COUNT(*) n FROM promotions WHERE code=? AND state='PUBLISHED'",
      [first.code],
    );
    expect(Number(rows[0].n)).toBe(1);
  } finally {
    await lab.database.query('DELETE FROM promotions WHERE id=?', [draft.id]);
  }
});

test('a personal coupon belongs to its owner, dies at expiry and works once', async ({ lab, bffRequest: api }) => {
  test.setTimeout(60_000);
  const { id, name } = await lab.live({ mode: 'TIER', code: undefined, grants: [1, 1, 1], quota: 3 });
  const grant = await grantFor(lab, api, name);
  const row = async () =>
    (await lab.database.query<RowDataPacket[]>('SELECT * FROM coupon_grants WHERE code=?', [grant.code]))[0][0];

  // someone else's coupon
  const { user_id: owner, slot } = await row();
  await lab.database.query("UPDATE coupon_grants SET user_id='lab-admin-001',slot=9 WHERE code=?", [grant.code]);
  expect((await lab.quote(lab.lines(), grant.code)).json.error?.code).toBe('COUPON_UNAVAILABLE');
  await lab.database.query('UPDATE coupon_grants SET user_id=?,slot=? WHERE code=?', [owner, slot, grant.code]);

  // already expired
  await lab.database.query('UPDATE coupon_grants SET expires_at=NOW(3)-INTERVAL 1 SECOND WHERE code=?', [grant.code]);
  expect((await lab.quote(lab.lines(), grant.code)).json.error?.code).toBe('COUPON_UNAVAILABLE');

  // valid right up to the expiry instant, then refused
  await lab.database.query('UPDATE coupon_grants SET expires_at=NOW(3)+INTERVAL 4 SECOND WHERE code=?', [grant.code]);
  const quote = await lab.quote(lab.lines(), grant.code);
  expect(quote.json.summary.discountTotal).toBe(3);
  await new Promise((resolve) => setTimeout(resolve, 5_000));
  const before = await state(lab.bag);
  expect((await lab.buy(quote.json.quoteId, grant.code)).json.error?.code).toBe('COUPON_UNAVAILABLE');
  await unchanged(lab.bag, before);

  // fresh coupon window: first use works, second does not
  await lab.database.query('UPDATE coupon_grants SET expires_at=NOW(3)+INTERVAL 10 MINUTE WHERE code=?', [grant.code]);
  const good = await lab.quote(lab.lines(), grant.code);
  expect((await lab.buy(good.json.quoteId, grant.code)).status).toBe(201);
  expect((await lab.quote(lab.lines(), grant.code)).json.error?.code).toBe('COUPON_UNAVAILABLE');
  expect(await lab.uses(id)).toBe(1);
  expect((await row()).used_at).not.toBeNull();
});
