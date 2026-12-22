import type { RowDataPacket } from 'mysql2/promise';
import type { Queryable } from './db.js';
import type { ListingRow, ProductKind, PurchaseRecord, ShipmentRow } from './purchase-types.js';

// Every statement takes the connection to run on. Inside a transaction the service passes the same one to all of them.

// These fixed names are the only SQL that differs between the two kinds (never user input, so interpolation is safe).
const TABLES = {
  pokemon: { column: 'pokemon_source_id', reference: 'pokemon_reference' },
  item: { column: 'item_source_id', reference: 'item_reference' },
} as const;

const PURCHASE_SELECT = `SELECT p.id, p.kind, p.pokemon_source_id AS pokemonId, pr.name AS pokemonName, p.item_source_id AS itemId, ir.name AS itemName,
  p.quantity, p.unit_price AS unitPrice, p.total_price AS totalPrice, p.discount_amount AS discountAmount, p.created_at AS createdAt, p.checkout_id AS checkoutId
  FROM purchases p
  LEFT JOIN pokemon_reference pr ON pr.source_id = p.pokemon_source_id
  LEFT JOIN item_reference ir ON ir.source_id = p.item_source_id`;

export async function requiredKycLevel(
  db: Queryable,
  kind: ProductKind,
  productIds: number[],
): Promise<number> {
  const [rows] = await db.query<RowDataPacket[]>(
    `SELECT COALESCE(MAX(required_kyc_level), 0) AS required FROM listings WHERE ${TABLES[kind].column} IN (?)`,
    [productIds],
  );
  return Number(rows[0]?.required ?? 0);
}

export async function lockListing(db: Queryable, kind: ProductKind, productId: number) {
  const { column, reference } = TABLES[kind];
  const [rows] = await db.query<ListingRow[]>(
    `SELECT l.price, l.stock, l.active, l.required_kyc_level, r.name FROM listings l JOIN ${reference} r ON r.source_id=l.${column} WHERE l.${column}=? FOR UPDATE`,
    [productId],
  );
  return rows.at(0);
}

export async function productExists(db: Queryable, kind: ProductKind, productId: number): Promise<boolean> {
  const [rows] = await db.query<RowDataPacket[]>(
    `SELECT source_id FROM ${TABLES[kind].reference} WHERE source_id=?`,
    [productId],
  );
  return rows.length > 0;
}

export async function purchaseExists(db: Queryable, purchaseId: string): Promise<boolean> {
  const [rows] = await db.query<RowDataPacket[]>('SELECT id FROM purchases WHERE id=?', [purchaseId]);
  return rows.length > 0;
}

export async function lockWalletBalance(db: Queryable, userId: string): Promise<number | undefined> {
  const [rows] = await db.query<RowDataPacket[]>(
    'SELECT balance FROM user_wallet WHERE user_id=? FOR UPDATE',
    [userId],
  );
  return rows.length ? Number(rows[0].balance) : undefined;
}

export type NewPurchase = {
  id: string;
  userId: string;
  kind: ProductKind;
  productId: number;
  quantity: number;
  unitPrice: number;
  totalPrice: number;
  createdAt: Date;
  checkoutId?: string;
};

/** Writes the purchase and the shipment that the worker will pick up. */
export async function insertPurchase(db: Queryable, p: NewPurchase): Promise<void> {
  await db.query(
    `INSERT INTO purchases (id,user_id,${TABLES[p.kind].column},quantity,unit_price,total_price,checkout_id,created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [p.id, p.userId, p.productId, p.quantity, p.unitPrice, p.totalPrice, p.checkoutId ?? null, p.createdAt],
  );
  await db.query(
    'INSERT INTO shipments (purchase_id, processing_status, delivery_status, attempt_count, next_attempt_at, created_at, updated_at) VALUES (?, "PENDING", "WAITING_FOR_SHIPMENT", 0, ?, ?, ?)',
    [p.id, p.createdAt, p.createdAt, p.createdAt],
  );
}

export async function takeStock(db: Queryable, kind: ProductKind, productId: number, quantity: number) {
  await db.query(`UPDATE listings SET stock=stock-? WHERE ${TABLES[kind].column}=?`, [quantity, productId]);
}

export async function addToInventory(
  db: Queryable,
  userId: string,
  kind: ProductKind,
  productId: number,
  quantity: number,
) {
  await db.query(
    `INSERT INTO user_inventory (user_id,${TABLES[kind].column},quantity) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE quantity=quantity+VALUES(quantity)`,
    [userId, productId, quantity],
  );
}

export async function setDiscount(db: Queryable, purchaseId: string, discountAmount: number) {
  await db.query('UPDATE purchases SET discount_amount=? WHERE id=?', [discountAmount, purchaseId]);
}

/** Claims the id. A second identical request blocks here until the first commits or rolls back. */
export async function insertCheckout(db: Queryable, checkoutId: string, userId: string, hash: string) {
  await db.query('INSERT INTO checkouts (id, user_id, request_hash) VALUES (?, ?, ?)', [
    checkoutId,
    userId,
    hash,
  ]);
}

export async function saveCheckoutResponse(db: Queryable, checkoutId: string, response: unknown) {
  await db.query('UPDATE checkouts SET response_json=? WHERE id=?', [JSON.stringify(response), checkoutId]);
}

export async function findCheckoutResponse(
  db: Queryable,
  checkoutId: string,
  userId: string,
): Promise<unknown> {
  const [rows] = await db.query<RowDataPacket[]>(
    'SELECT response_json FROM checkouts WHERE id=? AND user_id=?',
    [checkoutId, userId],
  );
  return rows[0]?.response_json;
}

export async function listPurchases(
  db: Queryable,
  userId: string,
  kind: PurchaseRecord['kind'] | undefined,
  limit: number,
  offset: number,
) {
  const filter = kind === undefined ? '' : ' AND p.kind=?';
  const values = kind === undefined ? [userId] : [userId, kind];
  const [countRows] = await db.query<RowDataPacket[]>(
    `SELECT COUNT(*) AS count FROM purchases p WHERE p.user_id=?${filter}`,
    values,
  );
  const [rows] = await db.query<(RowDataPacket & PurchaseRecord)[]>(
    `${PURCHASE_SELECT} WHERE p.user_id=?${filter} ORDER BY p.created_at DESC, p.id DESC LIMIT ? OFFSET ?`,
    [...values, limit, offset],
  );
  return { count: Number(countRows[0].count), rows };
}

export async function findPurchase(db: Queryable, userId: string, purchaseId: string) {
  const [rows] = await db.query<(RowDataPacket & PurchaseRecord)[]>(
    `${PURCHASE_SELECT} WHERE p.user_id=? AND p.id=?`,
    [userId, purchaseId],
  );
  return rows.at(0);
}

export async function ownsPurchase(db: Queryable, userId: string, purchaseId: string): Promise<boolean> {
  const [rows] = await db.query<RowDataPacket[]>('SELECT id FROM purchases WHERE user_id=? AND id=?', [
    userId,
    purchaseId,
  ]);
  return rows.length > 0;
}

export async function findShipment(db: Queryable, purchaseId: string) {
  const [rows] = await db.query<ShipmentRow[]>('SELECT * FROM shipments WHERE purchase_id=?', [purchaseId]);
  return rows.at(0);
}
