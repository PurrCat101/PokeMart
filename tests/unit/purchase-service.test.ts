import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Pool } from 'mysql2/promise';
import { createPurchaseService } from '../../apps/pokemart-api/src/purchase-service';

// A stand-in for MySQL: no connection is opened. It answers by statement and records who ran what.
function fakeDatabase(options: { balance?: number; failOn?: RegExp; failWith?: Error } = {}) {
  const inTransaction: string[] = [];
  const outside: string[] = [];
  const answer = (sql: string) => {
    if (options.failOn?.test(sql)) throw options.failWith ?? new Error('write failed');
    if (/COALESCE\(MAX/.test(sql)) return [[{ required: 0 }]];
    if (/FROM listings l JOIN/.test(sql))
      return [[{ price: 300, stock: 5, active: 1, required_kyc_level: 0, name: 'bulbasaur' }]];
    if (/SELECT source_id FROM/.test(sql)) return [[{ source_id: 1 }]];
    if (/SELECT balance,ledger_seq/.test(sql)) return [[{ balance: options.balance ?? 1000, ledger_seq: 1 }]];
    if (/SELECT balance FROM user_wallet/.test(sql)) return [[{ balance: options.balance ?? 1000 }]];
    if (/FROM listings l LEFT JOIN/.test(sql)) return [[{ price: 300, active: 1, stock: 5, types: [] }]];
    return [[]];
  };
  let commits = 0;
  let rollbacks = 0;
  let released = 0;
  const run = async (sql: string) => {
    inTransaction.push(sql);
    return answer(sql);
  };
  const connection = {
    query: run,
    execute: run,
    beginTransaction: async () => void inTransaction.push('BEGIN'),
    commit: async () => void commits++,
    rollback: async () => void rollbacks++,
    release: () => void released++,
  };
  const pool = {
    query: async (sql: string) => {
      outside.push(sql);
      return answer(sql);
    },
    getConnection: async () => connection,
  } as unknown as Pool;
  return { pool, inTransaction, outside, counts: () => ({ commits, rollbacks, released }) };
}

const activeKyc = async () => ({ level: 1, status: 'ACTIVE', updatedAt: new Date().toISOString() });
const purchase = () => ({ purchaseId: crypto.randomUUID(), pokemonId: 1, quantity: 2 });
const writes = (statements: string[]) => statements.filter((sql) => /^\s*(INSERT|UPDATE|DELETE)/i.test(sql));

test('a purchase writes only on its transaction connection and commits once', async () => {
  const db = fakeDatabase();
  const service = createPurchaseService({ pool: db.pool, fetchKyc: activeKyc });
  const result = await service.createPurchase('user', purchase());
  assert.equal(result.totalPrice, 600);
  assert.deepEqual(writes(db.outside), []);
  assert.equal(writes(db.inTransaction).filter((sql) => /stock=stock-/.test(sql)).length, 1);
  assert.deepEqual(db.counts(), { commits: 1, rollbacks: 0, released: 1 });
});

test('a failure after the money moved rolls the whole purchase back', async () => {
  const db = fakeDatabase({ failOn: /INSERT INTO outbox_events/ });
  const service = createPurchaseService({ pool: db.pool, fetchKyc: activeKyc });
  await assert.rejects(service.createPurchase('user', purchase()), /write failed/);
  assert.deepEqual(db.counts(), { commits: 0, rollbacks: 1, released: 1 });
});

test('a duplicate key from a racing request is reported as a duplicate purchase', async () => {
  const db = fakeDatabase({
    failOn: /INSERT INTO purchases/,
    failWith: Object.assign(new Error('dup'), { code: 'ER_DUP_ENTRY' }),
  });
  const service = createPurchaseService({ pool: db.pool, fetchKyc: activeKyc });
  await assert.rejects(service.createPurchase('user', purchase()), { code: 'PURCHASE_DUPLICATE' });
  assert.equal(db.counts().rollbacks, 1);
});

test('the wallet may be spent to exactly zero but not below', async () => {
  const exact = fakeDatabase({ balance: 600 });
  await createPurchaseService({ pool: exact.pool, fetchKyc: activeKyc }).createPurchase('user', purchase());
  assert.equal(exact.counts().commits, 1);

  const short = fakeDatabase({ balance: 599 });
  await assert.rejects(
    createPurchaseService({ pool: short.pool, fetchKyc: activeKyc }).createPurchase('user', purchase()),
    { code: 'INSUFFICIENT_FUNDS' },
  );
  assert.deepEqual(writes(short.inTransaction), []);
});
