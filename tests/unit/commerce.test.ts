import { parseCheckout, checkoutHash } from '../../apps/pokemart-api/src/checkout-contract';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { issueCard, resolveCard } from '../../apps/payment-mock/src/card-tokens';
import { allocate, coupon } from '../../apps/pokemart-api/src/pricing';
import { PurchaseAttempts } from '../../apps/web/src/lib/purchase-attempts';
import type { CartItem } from '../../apps/web/src/types/api';

test('a reload preserves the original order and coupon only for its owner', () => {
  const data = new Map<string, string>();
  const storage = {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => data.set(k, v),
    removeItem: (k: string) => data.delete(k),
  };
  const cart = [
    { kind: 'item', item: { id: 1 }, quantity: 2 },
    { kind: 'pokemon', item: { pokemon: { id: 1 } }, quantity: 1 },
  ] as CartItem[];
  const first = new PurchaseAttempts(storage).begin('A', cart, { quoteId: 'q1', couponCode: 'SAVE' });
  const reload = new PurchaseAttempts(storage);
  assert.equal(reload.pending('B', cart), null);
  assert.equal(reload.pending('A', cart.slice(1)), null);
  assert.deepEqual(reload.begin('A', [...cart].reverse(), { quoteId: 'q2', couponCode: 'NEW' }), {
    ...first,
    isRetry: true,
  });
  reload.settle('A', cart, first.checkoutId);
  assert.notEqual(reload.begin('A', cart).checkoutId, first.checkoutId);
});
test('mock card resolution requires only the token and stable fixture configuration', () => {
  const card = issueCard('4242424242424242')!;
  const again = issueCard('4242424242424242')!;
  assert.notEqual(card.id, again.id);
  assert.equal(card.fingerprint, again.fingerprint);
  assert.equal(resolveCard(card.id)?.decline, false);
  assert.equal(resolveCard(issueCard('4000000000000002')!.id)?.decline, true);
  assert.equal(resolveCard(card.id + '0'), undefined);
  assert.equal(issueCard('0000'), undefined);
});
test('coupon normalization and validation', () => {
  assert.equal(coupon({ couponCode: 'save-10' }), 'SAVE-10');
  assert.equal(coupon({}), '');
  assert.throws(() => coupon({ couponCode: '!' }));
});
test('discount rounding uses product identity to break ties', () => {
  const lines = [2, 1].map((productId) => ({ kind: 'item' as const, productId, quantity: 1 }));
  assert.deepEqual(allocate(lines, [5, 5], 3), [1, 2]);
  assert.deepEqual(allocate(lines.reverse(), [5, 5], 3), [2, 1]);
});

test('checkout identity is independent of order and rejects duplicate lines', () => {
  const lines = [
    { itemId: 1, quantity: 1 },
    { pokemonId: 1, quantity: 2 },
  ];
  const checkoutId = crypto.randomUUID();
  const parsed = parseCheckout({ checkoutId, lines });
  assert.equal(checkoutHash(parsed.lines), checkoutHash([...parsed.lines].reverse()));
  assert.throws(() => parseCheckout({ checkoutId, lines: [lines[0], lines[0]] }));
});
