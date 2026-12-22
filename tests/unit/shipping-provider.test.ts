import { test } from 'node:test';
import assert from 'node:assert/strict';
import { requestLabel } from '../../apps/pokemart-api/src/shipping-provider';

const item = { kind: 'ITEM', productId: 23, productName: 'test', userName: null, quantity: 2 } as const;
const send = () => requestLabel('http://shipping.invalid', 1000, 'order-1', item);

test('a retry sends the same purchase and product identity', async (t) => {
  const calls: unknown[] = [];
  t.mock.method(globalThis, 'fetch', async (_url: string, options: RequestInit) => {
    calls.push(JSON.parse(String(options.body)));
    if (calls.length === 1) return new Response('busy', { status: 429, headers: { 'Retry-After': '3' } });
    return Response.json({ providerShipmentId: 'shipment', trackingNumber: 'track' }, { status: 202 });
  });
  assert.deepEqual(await send(), {
    ok: false,
    status: 429,
    code: 'HTTP_429',
    message: 'HTTP 429: busy',
    retryAfterMs: 3000,
  });
  assert.deepEqual(await send(), { ok: true, providerShipmentId: 'shipment', trackingNumber: 'track' });
  assert.deepEqual(calls[0], calls[1]);
  assert.deepEqual(calls[0], {
    purchaseId: 'order-1',
    recipient: { name: 'Lab Trainer', address: '1 Test Street' },
    items: [{ itemId: 23, itemName: 'test', quantity: 2 }],
  });
});

test('an incomplete label cannot be marked as created', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({ providerShipmentId: 'shipment' }, { status: 202 }));
  assert.equal((await send()).ok, false);
});

test('timeout covers reading the response body as well as headers', async (t) => {
  t.mock.method(globalThis, 'fetch', async (_url: string, options: RequestInit) => ({
    status: 202,
    json: () =>
      new Promise((_, reject) => options.signal?.addEventListener('abort', () => reject(new Error('aborted')))),
  }));
  const result = await requestLabel('http://shipping.invalid', 20, 'order-1', item);
  assert.deepEqual(result, { ok: false, code: 'TIMEOUT', message: 'Provider request timed out' });
});
