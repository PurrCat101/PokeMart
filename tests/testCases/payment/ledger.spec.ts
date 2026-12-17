import { randomUUID } from 'node:crypto';
import { test, expect } from '../../support/fixtures/apiFixtures';
import { openBag, closeBag, newCheckoutId } from '../../support/utils/checkoutBag';

const path = '/api/wallet/transactions';

test('multi-line replay debits once and ledger cursor is bound to filters', async ({ bffRequest, testEnvironment }) => {
  const bag = await openBag(testEnvironment);
  try {
    const checkoutId = newCheckoutId(bag);
    const data = { checkoutId, lines: bag.ids.map(pokemonId => ({ pokemonId, quantity: 1 })) };
    const purchase = () => bffRequest.post('/api/checkouts', { data });
    expect((await purchase()).status()).toBe(201);
    expect((await purchase()).headers()['idempotent-replayed']).toBe('true');
    const total = bag.prices[0] + bag.prices[1];
    const first = await (await bffRequest.get(path + '?limit=1')).json();
    const entry = first.items[0];
    expect(entry).toMatchObject({ kind: 'CHECKOUT', referenceId: checkoutId, delta: -total, balanceAfter: testEnvironment.walletBalance-total });
    expect(await (await bffRequest.get(path + '/' + entry.entryId)).json()).toEqual(entry);
    const next = await (await bffRequest.get(path + '?limit=1&cursor=' + first.nextCursor)).json();
    expect(next.items[0].referenceId).not.toBe(checkoutId);
    expect((await bffRequest.get(path + '?kind=TOP_UP&cursor=' + first.nextCursor)).status()).toBe(400);
    expect((await bffRequest.get(path + '/' + randomUUID())).status()).toBe(404);
    expect((await bffRequest.get(path + '?limit=101')).status()).toBe(400);
  } finally { await closeBag(bag); }
});
