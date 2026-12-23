import { test } from 'node:test';
import assert from 'node:assert/strict';
import { price, type Campaign } from '../../apps/pokemart-api/src/pricing';
import { expiry } from '../../apps/pokemart-api/src/campaigns';
import type { DB } from '../../apps/pokemart-api/src/commerce';

const campaign = (changes: Partial<Campaign> = {}): Campaign => ({
  name: 'unit',
  mode: 'AUTO',
  startsAt: '2020-01-01T00:00:00Z',
  endsAt: '2099-01-01T00:00:00Z',
  kind: 'PERCENT',
  value: 1000,
  minimum: 0,
  priority: 0,
  include: ['all'],
  exclude: [],
  ...changes,
});

/** Prices one line of 333 against a single campaign that has already been used `used` times, `personal` by this user. */
async function discountFor(changes: Partial<Campaign>, used = 0, personal = 0) {
  const db = {
    query: async (sql: string) => {
      if (/FROM promotions/.test(sql)) return [[{ id: 1, version: 1, config: campaign(changes) }]];
      if (/FROM listings/.test(sql)) return [[{ price: 333, active: 1, stock: 9, types: [] }]];
      if (/FROM promotion_uses/.test(sql)) return [[{ n: used, personal }]];
      return [[]];
    },
    execute: async () => [[]],
  } as unknown as DB;
  const result = await price(db, 'user', [{ kind: 'item', productId: 1, quantity: 1 }], null, {});
  return result.summary.discountTotal;
}

test('percentage discounts round down and respect the minimum spend and the cap', async () => {
  assert.equal(await discountFor({}), 33);
  assert.equal(await discountFor({ minimum: 333 }), 33);
  assert.equal(await discountFor({ minimum: 334 }), 0);
  assert.equal(await discountFor({ cap: 20 }), 20);
  assert.equal(await discountFor({ kind: 'FIXED', value: 1000 }), 333);
});

test('a used-up total or personal quota gives no discount', async () => {
  assert.equal(await discountFor({ quota: 5 }, 4), 33);
  assert.equal(await discountFor({ quota: 5 }, 5), 0);
  assert.equal(await discountFor({ perUser: 1 }, 7, 0), 33);
  assert.equal(await discountFor({ perUser: 1 }, 7, 1), 0);
});

test('an expired or not yet started campaign gives no discount', async () => {
  assert.equal(await discountFor({ endsAt: '2021-01-01T00:00:00Z' }), 0);
  assert.equal(await discountFor({ startsAt: '2098-01-01T00:00:00Z' }), 0);
});

test('a coupon expires at the earliest of its validity, month end and campaign end', () => {
  const issued = new Date('2026-01-30T00:00:00Z');
  const at = (changes: Partial<Campaign>) => expiry(campaign(changes), issued).toISOString();
  assert.equal(at({ validityDays: 1 }), '2026-01-31T00:00:00.000Z');
  // Month end is midnight in Bangkok, 17:00 UTC the day before.
  assert.equal(at({ validityDays: 30, monthEnd: true }), '2026-01-31T17:00:00.000Z');
  assert.equal(at({ validityDays: 30, endsAt: '2026-01-30T12:00:00Z' }), '2026-01-30T12:00:00.000Z');
});
