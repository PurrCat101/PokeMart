import { test, expect } from '../../../support/fixtures/apiFixtures';
import { body, closeBag, newCheckoutId, openBag, state } from '../../../support/utils/checkoutBag';
import { internalHeaders } from '../support';

test('Concurrent replay above the connection limit commits one bag', async ({ request, testEnvironment }) => {
  test.setTimeout(45000);
  const bag = await openBag(testEnvironment);
  try {
    const data = body(bag, newCheckoutId(bag));
    const headers = await internalHeaders(bag.userId);
    const results = await Promise.all(
      Array.from({ length: 24 }, () => request.post('/pokemart/v1/checkouts', { data, headers, timeout: 15000 })),
    );
    expect(results.map((r) => r.status())).toEqual(Array(24).fill(201));
    expect(results.filter((r) => r.headers()['idempotent-replayed'] === 'true')).toHaveLength(23);
    const after = await state(bag);
    expect(after.checkouts).toBe(1);
    expect(after.purchases).toBe(2);
  } finally {
    await closeBag(bag);
  }
});

test('saving a card concurrently creates one method', async ({ request, testEnvironment }) => {
  const headers = await internalHeaders(testEnvironment.userId);
  const url = '/pokemart/v1/wallet/payment-methods';
  const data = { cardNumber: '4242424242424242', expMonth: 11, expYear: 2098 };
  const before = await request.get(url, { headers });
  expect(before.status()).toBe(200);
  const existing = (await before.json()).items.find(
    (x: { last4: string; expMonth: number; expYear: number }) =>
      x.last4 === '4242' && x.expMonth === 11 && x.expYear === 2098,
  );
  const results = await Promise.all(Array.from({ length: 6 }, () => request.post(url, { headers, data })));
  const rows = await Promise.all(results.map((r) => r.json()));
  try {
    expect(results.map((r) => r.status()).sort()).toEqual(
      existing ? Array(6).fill(200) : [200, 200, 200, 200, 200, 201],
    );
    expect(new Set(rows.map((r) => r.id)).size).toBe(1);
  } finally {
    for (const id of new Set(rows.map((r) => r.id)))
      if (id && id !== existing?.id) await request.delete(url + '/' + id, { headers });
  }
});
