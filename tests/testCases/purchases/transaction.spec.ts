import mysql, { type Pool, type PoolConnection, type RowDataPacket } from 'mysql2/promise';
import { createPurchaseService } from '../../../apps/pokemart-api/src/purchase-service';
import { testConfig } from '../../index';
import { expect, test } from '../../support/fixtures/apiFixtures';
import { MySQLConnection } from '../../support/models/MySQL/MySQLConnection';
import { restorePurchaseState, snapshotPurchaseState } from '../../support/utils/purchaseState';

// More than the API's pool of 10, so most requests have to wait for a connection.
const SENDS = 25;

async function priceOf(database: MySQLConnection, pokemonId: number): Promise<number> {
  const [rows] = await database.query<RowDataPacket[]>('SELECT price FROM listings WHERE pokemon_source_id=?', [
    pokemonId,
  ]);
  return Number(rows[0].price);
}

test('PUR-TX-001 one checkout sent more times than the pool limit charges and takes stock once', async ({
  bffRequest,
  testEnvironment,
}) => {
  const database = new MySQLConnection();
  const { userId, pokemonId } = testEnvironment;
  const checkoutId = testEnvironment.purchaseId();
  const snapshot = await snapshotPurchaseState(database, userId, pokemonId);
  try {
    const price = await priceOf(database, pokemonId);
    const responses = await Promise.all(
      Array.from({ length: SENDS }, () =>
        bffRequest.post('/api/checkouts', { data: { checkoutId, lines: [{ pokemonId, quantity: 1 }] } }),
      ),
    );
    expect(responses.map((response) => response.status())).toEqual(Array(SENDS).fill(201));
    expect(responses.filter((response) => response.headers()['idempotent-replayed'] !== 'true')).toHaveLength(1);
    const after = await snapshotPurchaseState(database, userId, pokemonId);
    expect(after.walletBalance).toBe(snapshot.walletBalance - price);
    expect(after.stock).toBe(snapshot.stock - 1);
  } finally {
    await restorePurchaseState(database, userId, pokemonId, snapshot);
    await database.close();
  }
});

test('PUR-TX-002 a failure on the last write rolls back money, stock and inventory', async ({ testEnvironment }) => {
  const database = new MySQLConnection();
  const pool = mysql.createPool({ ...testConfig.mysql, timezone: 'Z', connectionLimit: 1 });
  const { userId, pokemonId } = testEnvironment;
  const purchaseId = testEnvironment.purchaseId();
  // The real database, except that the outbox insert at the end of the transaction fails.
  const failingPool = {
    query: pool.query.bind(pool),
    getConnection: async () => {
      const connection = await pool.getConnection();
      return new Proxy(connection, {
        get(target, property) {
          if (property === 'query')
            return (sql: string, values?: unknown[]) =>
              sql.startsWith('INSERT INTO outbox_events')
                ? Promise.reject(new Error('injected failure'))
                : target.query(sql, values);
          const value = Reflect.get(target, property);
          return typeof value === 'function' ? value.bind(target) : value;
        },
      }) as PoolConnection;
    },
  } as unknown as Pool;
  const snapshot = await snapshotPurchaseState(database, userId, pokemonId);
  try {
    const service = createPurchaseService({
      pool: failingPool,
      fetchKyc: async () => ({ level: 2, status: 'ACTIVE', updatedAt: new Date().toISOString() }),
    });
    await expect(service.createPurchase(userId, { purchaseId, pokemonId, quantity: 1 })).rejects.toThrow(
      'injected failure',
    );
    expect(await snapshotPurchaseState(database, userId, pokemonId)).toEqual(snapshot);
    const [rows] = await database.query<RowDataPacket[]>('SELECT id FROM purchases WHERE id=?', [purchaseId]);
    expect(rows).toHaveLength(0);
  } finally {
    await restorePurchaseState(database, userId, pokemonId, snapshot);
    await pool.end();
    await database.close();
  }
});
