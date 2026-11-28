import crypto from 'node:crypto';
import { expect, test } from '../../support/fixtures/apiFixtures';
import { body, closeBag, newCheckoutId, openBag, state } from '../../support/utils/checkoutBag';
import { expectPublicError } from '../../support/utils/expectPublicError';

// POST /api/checkouts through the PUBLIC BFF against the real service and MySQL (the direct service cases are
// INT-CHECKOUT-* in PokeAPI/checkouts). These prove what only the BFF adds: the public DTO, the public error envelope,
// request validation at the edge, the auth check, and that Idempotent-Replayed survives the relay.

test('BFF-CHECKOUT-001 a two-line bag commits together and the BFF returns the public DTO', async ({ bffRequest, testEnvironment }) => {
  const bag = await openBag(testEnvironment);
  try {
    const checkoutId = newCheckoutId(bag);
    const before = await state(bag);
    const response = await bffRequest.post('/api/checkouts', { data: body(bag, checkoutId) });
    expect(response.status()).toBe(201);
    expect(response.headers()['content-type']).toContain('application/json');
    expect(response.headers()['x-request-id']).toBeTruthy();
    expect(response.headers()['idempotent-replayed']).toBeUndefined();
    const result = await response.json();
    expect(Object.keys(result).sort()).toEqual(['checkoutId', 'purchases']);
    expect(result.checkoutId).toBe(checkoutId);
    expect(result.purchases).toHaveLength(2);
    result.purchases.forEach((purchase: Record<string, unknown>, index: number) => {
      // Public shape: purchaseId/pokemon/pricing, never the internal id/pokemonId/unitPrice names.
      expect(purchase).toMatchObject({
        kind: 'POKEMON',
        pokemon: { id: bag.ids[index] },
        quantity: 1,
        pricing: { unitPrice: bag.prices[index], totalPrice: bag.prices[index] },
        checkoutId,
      });
      expect(purchase.purchaseId).toMatch(/^[0-9a-f-]{36}$/);
      expect(purchase).not.toHaveProperty('id');
      expect(purchase).not.toHaveProperty('unitPrice');
    });
    const after = await state(bag);
    expect(after.balance).toBe(before.balance - bag.prices[0] - bag.prices[1]);
    expect(after.stock).toEqual(before.stock.map((value) => value - 1));
    expect(after.purchases).toBe(2);
    expect(after.checkouts).toBe(1);

    // Each line is readable through the normal history endpoint and carries the order id.
    const detail = await bffRequest.get(`/api/purchases/${result.purchases[0].purchaseId}`);
    expect(detail.status()).toBe(200);
    expect((await detail.json()).checkoutId).toBe(checkoutId);
  } finally {
    await closeBag(bag);
  }
});

test('BFF-CHECKOUT-002 a retry replays the stored answer and the BFF keeps the Idempotent-Replayed header', async ({ bffRequest, testEnvironment }) => {
  const bag = await openBag(testEnvironment);
  try {
    const checkoutId = newCheckoutId(bag);
    const first = await bffRequest.post('/api/checkouts', { data: body(bag, checkoutId) });
    expect(first.status()).toBe(201);
    const firstBody = await first.json();
    const afterFirst = await state(bag);

    const retry = await bffRequest.post('/api/checkouts', { data: body(bag, checkoutId) });
    expect(retry.status()).toBe(201);
    expect(retry.headers()['idempotent-replayed']).toBe('true');
    expect(await retry.json()).toEqual(firstBody);
    expect(await state(bag)).toEqual(afterFirst); // nothing charged twice
  } finally {
    await closeBag(bag);
  }
});

test('BFF-CHECKOUT-003 the same checkoutId with a different bag is a public 409 CHECKOUT_ID_CONFLICT', async ({ bffRequest, testEnvironment }) => {
  const bag = await openBag(testEnvironment);
  try {
    const checkoutId = newCheckoutId(bag);
    expect((await bffRequest.post('/api/checkouts', { data: body(bag, checkoutId) })).status()).toBe(201);
    const afterFirst = await state(bag);
    const response = await bffRequest.post('/api/checkouts', { data: body(bag, checkoutId, [2, 1]), headers: { 'X-Request-Id': 'bff-checkout-003' } });
    await expectPublicError(response, { status: 409, code: 'CHECKOUT_ID_CONFLICT', message: 'Checkout ID was already used for a different order', requestId: 'bff-checkout-003', details: [], retryable: false });
    expect(await state(bag)).toEqual(afterFirst);
  } finally {
    await closeBag(bag);
  }
});

test('BFF-CHECKOUT-004 a failing second line rolls the whole bag back through the BFF too', async ({ bffRequest, testEnvironment }) => {
  const bag = await openBag(testEnvironment);
  try {
    const checkoutId = newCheckoutId(bag);
    await bag.database.query('UPDATE listings SET stock=0 WHERE pokemon_source_id=?', [bag.ids[1]]);
    const before = await state(bag);
    const response = await bffRequest.post('/api/checkouts', { data: body(bag, checkoutId), headers: { 'X-Request-Id': 'bff-checkout-004' } });
    await expectPublicError(response, { status: 409, code: 'INSUFFICIENT_STOCK', message: 'Insufficient stock', requestId: 'bff-checkout-004', details: [{ field: 'lines[1]', message: `pokemonId ${bag.ids[1]}` }] });
    expect(await state(bag)).toEqual(before);
    expect(before.checkouts).toBe(0);
  } finally {
    await closeBag(bag);
  }
});

test('BFF-CHECKOUT-005 the BFF rejects a request without a valid token with 401 before the service is called', async ({ request, testEnvironment }) => {
  const bag = await openBag(testEnvironment);
  try {
    const checkoutId = newCheckoutId(bag);
    const before = await state(bag);
    const anonymous = await request.post('/api/checkouts', { data: body(bag, checkoutId) });
    expect(anonymous.status()).toBe(401);
    expect((await anonymous.json()).error.code).toBe('UNAUTHORIZED');
    const forged = await request.post('/api/checkouts', { data: body(bag, checkoutId), headers: { Authorization: 'Bearer not-a-real-token' } });
    expect(forged.status()).toBe(401);
    expect(await state(bag)).toEqual(before);
  } finally {
    await closeBag(bag);
  }
});

test('BFF-CHECKOUT-006 malformed requests are rejected at the BFF with the public error envelope', async ({ bffRequest, testEnvironment }) => {
  const bag = await openBag(testEnvironment);
  try {
    const before = await state(bag);
    const id = crypto.randomUUID();
    const valid = body(bag, id);
    const cases: Array<{ name: string; data: unknown; field: string }> = [
      { name: 'no checkoutId', data: { lines: valid.lines }, field: 'checkoutId' },
      { name: 'checkoutId not a UUID', data: { ...valid, checkoutId: 'not-a-uuid' }, field: 'checkoutId' },
      { name: 'no lines', data: { checkoutId: id, lines: [] }, field: 'lines' },
      { name: '21 lines', data: { checkoutId: id, lines: Array.from({ length: 21 }, (_, i) => ({ pokemonId: i + 1, quantity: 1 })) }, field: 'lines' },
      { name: 'unknown field', data: { ...valid, extra: true }, field: 'body' },
    ];
    for (const item of cases) {
      const response = await bffRequest.post('/api/checkouts', { data: item.data });
      expect(response.status(), item.name).toBe(400);
      const error = (await response.json()).error;
      expect(error.code, item.name).toBe('VALIDATION_ERROR');
      expect(error.retryable, item.name).toBe(false);
      expect(error.details[0].field, item.name).toBe(item.field);
    }
    const notJson = await bffRequest.post('/api/checkouts', { data: 'plain text', headers: { 'Content-Type': 'text/plain' } });
    expect(notJson.status()).toBe(415);
    expect((await notJson.json()).error.code).toBe('UNSUPPORTED_MEDIA_TYPE');
    const brokenJson = await bffRequest.post('/api/checkouts', { data: Buffer.from('{"checkoutId":'), headers: { 'Content-Type': 'application/json' } });
    expect(brokenJson.status()).toBe(400);
    expect((await brokenJson.json()).error.code).toBe('INVALID_JSON');
    expect(await state(bag)).toEqual(before);
  } finally {
    await closeBag(bag);
  }
});
