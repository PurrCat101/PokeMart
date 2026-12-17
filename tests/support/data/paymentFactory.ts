import { randomUUID } from 'node:crypto';
import { Faker, en } from '@faker-js/faker';
import mysql from 'mysql2/promise';
import { testConfig } from '../../index';

// Replay amounts with the same seed, but always allocate new IDs for concurrent runs.
export function paymentData(seed: number) {
  const faker = new Faker({ locale: [en] });
  faker.seed(seed);
  return {
    id: randomUUID(),
    userId: 'qa-' + randomUUID(),
    amount: faker.number.int({ min: 1, max: 10000 }),
    balance: faker.number.int({ min: 0, max: 100000 }),
  };
}

// A MySQL temporary table shadows the original only on its owning connection.
// The worker and assertions must share this single-connection pool.
export async function paymentSandbox(data: ReturnType<typeof paymentData>) {
  const db = mysql.createPool({ ...testConfig.mysql, connectionLimit: 1 });
  try {
    for (const table of ['top_ups', 'user_wallet', 'wallet_entries', 'outbox_events']) {
      await db.query(`CREATE TEMPORARY TABLE template_${table} LIKE ${table}`);
      await db.query(`CREATE TEMPORARY TABLE ${table} LIKE template_${table}`);
    }
    await db.execute('INSERT INTO user_wallet (user_id,balance) VALUES (?,?)', [data.userId, data.balance]);
    await db.execute("INSERT INTO top_ups (top_up_id,user_id,amount_baht,status) VALUES (?,?,?,'UNKNOWN')",
      [data.id, data.userId, data.amount]);
    return db;
  } catch (error) {
    await db.end();
    throw error;
  }
}
