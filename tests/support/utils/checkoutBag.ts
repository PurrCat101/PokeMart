import crypto from 'node:crypto';
import { RowDataPacket } from 'mysql2';
import { expect } from '@playwright/test';
import { MySQLConnection } from '../models/MySQL/MySQLConnection';
import { PurchaseStateSnapshot, restorePurchaseState, snapshotPurchaseState } from './purchaseState';

// Shared by the checkout suites (direct service, BFF, shipping): a "bag" is two active, in-stock Pokémon listings the
// test user can afford, plus everything needed to put them back (listings, wallet, inventory, checkout rows).

export type Bag = {
  database: MySQLConnection;
  userId: string;
  ids: [number, number];
  prices: [number, number];
  snapshots: [PurchaseStateSnapshot, PurchaseStateSnapshot];
  checkoutIds: string[]; // every id a test used, so cleanup can remove its rows
};

export async function openBag(testEnvironment: { userId: string; pokemonId: number }): Promise<Bag> {
  const database = new MySQLConnection();
  const ids: [number, number] = [testEnvironment.pokemonId, testEnvironment.pokemonId + 1];
  const [rows] = await database.query<RowDataPacket[]>('SELECT pokemon_source_id AS id, price, stock, active FROM listings WHERE pokemon_source_id IN (?, ?) ORDER BY pokemon_source_id', ids);
  expect(rows).toHaveLength(2);
  rows.forEach((row) => { expect(Number(row.active)).toBe(1); expect(Number(row.stock)).toBeGreaterThanOrEqual(2); });
  const snapshots: [PurchaseStateSnapshot, PurchaseStateSnapshot] = [
    await snapshotPurchaseState(database, testEnvironment.userId, ids[0]),
    await snapshotPurchaseState(database, testEnvironment.userId, ids[1]),
  ];
  return { database, userId: testEnvironment.userId, ids, prices: [Number(rows[0].price), Number(rows[1].price)], snapshots, checkoutIds: [] };
}

export function newCheckoutId(bag: Bag): string {
  const id = crypto.randomUUID();
  bag.checkoutIds.push(id);
  return id;
}

export async function closeBag(bag: Bag): Promise<void> {
  try {
    if (bag.checkoutIds.length) {
      await bag.database.query('DELETE FROM purchases WHERE checkout_id IN (?)', [bag.checkoutIds]); // shipments follow (ON DELETE CASCADE)
      await bag.database.query('DELETE FROM checkouts WHERE id IN (?)', [bag.checkoutIds]);
    }
    await restorePurchaseState(bag.database, bag.userId, bag.ids[0], bag.snapshots[0]);
    await restorePurchaseState(bag.database, bag.userId, bag.ids[1], bag.snapshots[1]);
    await bag.database.query('UPDATE user_wallet SET balance=? WHERE user_id=?', [bag.snapshots[0].walletBalance, bag.userId]);
  } finally {
    await bag.database.close();
  }
}

export function body(bag: Bag, checkoutId: string, quantities: [number, number] = [1, 1]) {
  return { checkoutId, lines: bag.ids.map((pokemonId, i) => ({ pokemonId, quantity: quantities[i] })) };
}

export async function state(bag: Bag) {
  const [wallet] = await bag.database.query<RowDataPacket[]>('SELECT balance FROM user_wallet WHERE user_id=?', [bag.userId]);
  const [stock] = await bag.database.query<RowDataPacket[]>('SELECT pokemon_source_id AS id, stock FROM listings WHERE pokemon_source_id IN (?, ?) ORDER BY pokemon_source_id', bag.ids);
  const [inventory] = await bag.database.query<RowDataPacket[]>('SELECT pokemon_source_id AS id, quantity FROM user_inventory WHERE user_id=? AND pokemon_source_id IN (?, ?) ORDER BY pokemon_source_id', [bag.userId, ...bag.ids]);
  const ids = bag.checkoutIds.length ? bag.checkoutIds : [''];
  const [purchases] = await bag.database.query<RowDataPacket[]>('SELECT id FROM purchases WHERE checkout_id IN (?)', [ids]);
  const [shipments] = await bag.database.query<RowDataPacket[]>('SELECT s.purchase_id FROM shipments s JOIN purchases p ON p.id=s.purchase_id WHERE p.checkout_id IN (?)', [ids]);
  const [checkouts] = await bag.database.query<RowDataPacket[]>('SELECT id FROM checkouts WHERE id IN (?)', [ids]);
  return {
    balance: Number(wallet[0].balance),
    stock: stock.map((row) => Number(row.stock)),
    inventory: inventory.map((row) => [Number(row.id), Number(row.quantity)]),
    purchases: purchases.length,
    shipments: shipments.length,
    checkouts: checkouts.length,
  };
}
