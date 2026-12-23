import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Pool } from 'mysql2/promise';
import { finalizeTopUp } from '../../apps/pokemart-api/src/payments';
import { parseCardToken, parsePaymentIntent } from '../../apps/pokemart-api/src/wallet-types';
import { ApiError } from '../../apps/web/src/lib/http-client';
import { isUncertainCheckout, isUncertainTopUp } from '../../apps/web/src/lib/payment-outcome';

function topUpDatabase(status: string) {
  const writes: string[] = [];
  const row = { top_up_id: 'id', user_id: 'user', amount_baht: 100, status };
  const connection = {
    query: async (sql: string) => {
      if (/^\s*(UPDATE|INSERT)/.test(sql)) writes.push(sql);
      return [[row]];
    },
    execute: async (sql: string) => {
      writes.push(sql);
      return [[{ balance: 0, ledger_seq: 1 }]];
    },
    beginTransaction: async () => {},
    commit: async () => {},
    rollback: async () => {},
    release: () => {},
  };
  return { pool: { getConnection: async () => connection } as unknown as Pool, writes };
}

test('a finished top-up is never changed or credited again', async () => {
  for (const status of ['COMPLETED', 'FAILED']) {
    const db = topUpDatabase(status);
    assert.equal((await finalizeTopUp(db.pool, 'id', 'COMPLETED')).status, status);
    assert.deepEqual(db.writes, []);
  }
});

test('an unknown outcome credits nothing and announces nothing', async () => {
  const db = topUpDatabase('PENDING');
  await finalizeTopUp(db.pool, 'id', 'UNKNOWN');
  assert.equal(db.writes.length, 1);
  assert.match(db.writes[0], /UPDATE top_ups/);
});

test('provider answers of the wrong shape are dropped', () => {
  assert.deepEqual(parsePaymentIntent({ id: 1, status: ['succeeded'], error: 'x' }), {
    id: undefined,
    status: undefined,
    errorCode: undefined,
  });
  assert.equal(parsePaymentIntent(null).status, undefined);
  assert.equal(parseCardToken({ id: 'a', brand: 'b', last4: '1', fingerprint: '' }), undefined);
});

test('only a clear rejection frees the reference for a new payment', () => {
  const failed = (status: number, code: string) => new ApiError(status, code, code, undefined, [], false);
  for (const uncertain of [failed(503, 'DEPENDENCY_UNAVAILABLE'), new TypeError('lost')]) {
    assert.equal(isUncertainTopUp(uncertain), true);
    assert.equal(isUncertainCheckout(uncertain), true);
  }
  assert.equal(isUncertainTopUp(failed(409, 'TOP_UP_DUPLICATE')), true);
  assert.equal(isUncertainCheckout(failed(401, 'UNAUTHORIZED')), true);
  assert.equal(isUncertainTopUp(failed(402, 'PAYMENT_FAILED')), false);
  assert.equal(isUncertainCheckout(failed(409, 'INSUFFICIENT_STOCK')), false);
});
