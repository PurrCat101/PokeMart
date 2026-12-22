import crypto from 'node:crypto';
import { AppError, recordSale } from './ledger.js';
import { appendOutboxEvent } from './outbox.js';
import { price, coupon } from './pricing.js';
import {
  PurchaseLine,
  CheckoutResult,
  parsePurchaseLine,
  parseCheckout,
  checkoutHash,
  findStoredCheckout,
} from './checkout-contract.js';
import { Row, pool, isDuplicateEntry } from './http-support.js';
import { Kyc, fetchKyc, prefetchKyc, assertKyc } from './kyc.js';
// One DTO for both kinds: `kind` says which of pokemonId/pokemonName or itemId/itemName is present.
export function asPurchase(row: Row) {
  // checkoutId is present only for purchases made through POST /checkouts, so single purchases keep their original shape.
  const common = {
    ...(Number(row.discountAmount)
      ? {
          discountAmount: Number(row.discountAmount),
          netAmount: Number(row.totalPrice) - Number(row.discountAmount),
        }
      : {}),
    quantity: Number(row.quantity),
    unitPrice: Number(row.unitPrice),
    totalPrice: Number(row.totalPrice),
    createdAt: new Date(row.createdAt).toISOString(),
    ...(row.checkoutId ? { checkoutId: String(row.checkoutId) } : {}),
  };
  return row.kind === 'POKEMON'
    ? {
        id: row.id,
        kind: row.kind,
        pokemonId: Number(row.pokemonId),
        pokemonName: row.pokemonName,
        ...common,
      }
    : { id: row.id, kind: row.kind, itemId: Number(row.itemId), itemName: row.itemName, ...common };
}
export const PURCHASE_SELECT = `SELECT p.id, p.kind, p.pokemon_source_id AS pokemonId, pr.name AS pokemonName, p.item_source_id AS itemId, ir.name AS itemName,
  p.quantity, p.unit_price AS unitPrice, p.total_price AS totalPrice, p.discount_amount AS discountAmount, p.created_at AS createdAt, p.checkout_id AS checkoutId
  FROM purchases p
  LEFT JOIN pokemon_reference pr ON pr.source_id = p.pokemon_source_id
  LEFT JOIN item_reference ir ON ir.source_id = p.item_source_id`;
// Pokémon and items are bought through the same flow. These fixed names are the only parts that differ
// (never user input, so interpolating them into SQL is safe).
const PRODUCTS = {
  pokemon: {
    column: 'pokemon_source_id',
    reference: 'pokemon_reference',
    notFound: ['POKEMON_NOT_FOUND', 'Pokémon not found'],
    notForSale: ['POKEMON_NOT_FOR_SALE', 'Pokémon is not for sale'],
    kycLabel: 'Pokémon',
  },
  item: {
    column: 'item_source_id',
    reference: 'item_reference',
    notFound: ['ITEM_NOT_FOUND', 'Item not found'],
    notForSale: ['ITEM_NOT_FOR_SALE', 'Item is not for sale'],
    kycLabel: 'item',
  },
} as const;

export async function createPurchase(userId: string, body: unknown): Promise<Row> {
  const { purchaseId, kind, productId, quantity } = parsePurchaseLine(body);
  const product = PRODUCTS[kind];
  const kycGate = await prefetchKyc(
    `SELECT required_kyc_level AS required FROM listings WHERE ${product.column}=?`,
    productId,
    userId,
  ); // before a pool connection is taken
  const connection = await pool.getConnection();
  try {
    await connection.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
    await connection.beginTransaction();
    const [listings] = await connection.query(
      `SELECT l.price, l.stock, l.active, l.required_kyc_level, r.name FROM listings l JOIN ${product.reference} r ON r.source_id=l.${product.column} WHERE l.${product.column}=? FOR UPDATE`,
      [productId],
    );
    const listing = (listings as Row[])[0];
    const [existingPurchases] = await connection.query('SELECT id FROM purchases WHERE id=?', [purchaseId]);
    if ((existingPurchases as Row[]).length)
      throw new AppError(409, 'PURCHASE_DUPLICATE', 'Purchase ID has already been processed');
    const [references] = await connection.query(
      `SELECT source_id FROM ${product.reference} WHERE source_id=?`,
      [productId],
    );
    if (!(references as Row[]).length) throw new AppError(404, product.notFound[0], product.notFound[1]);
    if (!listing || !listing.active) throw new AppError(409, product.notForSale[0], product.notForSale[1]);
    assertKyc(kycGate(), Number(listing.required_kyc_level ?? 0), product.kycLabel);
    if (Number(listing.stock) < quantity) throw new AppError(409, 'INSUFFICIENT_STOCK', 'Insufficient stock');
    const [wallets] = await connection.query('SELECT balance FROM user_wallet WHERE user_id=? FOR UPDATE', [
      userId,
    ]);
    const wallet = (wallets as Row[])[0];
    const total = Number(listing.price) * quantity;
    const pricing = await price(connection, userId, [{ kind, productId, quantity }], kycGate(), body as Row, {
      kind: 'PURCHASE',
      id: purchaseId,
    });
    if (!wallet || Number(wallet.balance) < pricing.summary.netTotal)
      throw new AppError(422, 'INSUFFICIENT_FUNDS', 'Insufficient funds');
    const createdAt = new Date();
    await connection.query(
      `INSERT INTO purchases (id,user_id,${product.column},quantity,unit_price,total_price,created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [purchaseId, userId, productId, quantity, listing.price, total, createdAt],
    );
    await connection.query(
      'INSERT INTO shipments (purchase_id, processing_status, delivery_status, attempt_count, next_attempt_at, created_at, updated_at) VALUES (?, "PENDING", "WAITING_FOR_SHIPMENT", 0, ?, ?, ?)',
      [purchaseId, createdAt, createdAt, createdAt],
    );
    await connection.query(`UPDATE listings SET stock=stock-? WHERE ${product.column}=?`, [
      quantity,
      productId,
    ]);
    await recordSale(
      connection,
      userId,
      'PURCHASE',
      purchaseId,
      total,
      createdAt,
      pricing.summary.discountTotal,
    );
    if (pricing.summary.discountTotal)
      await connection.execute('UPDATE purchases SET discount_amount=? WHERE id=?', [
        pricing.summary.discountTotal,
        purchaseId,
      ]);
    await connection.query(
      `INSERT INTO user_inventory (user_id,${product.column},quantity) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE quantity=quantity+VALUES(quantity)`,
      [userId, productId, quantity],
    );
    await appendOutboxEvent(connection, {
      type: 'order.placed',
      userId,
      referenceId: purchaseId,
      occurredAt: createdAt,
      data: { purchaseId, lineCount: 1, totalPrice: pricing.summary.netTotal },
    });
    const response = asPurchase({
      discountAmount: pricing.summary.discountTotal,
      id: purchaseId,
      kind: kind === 'item' ? 'ITEM' : 'POKEMON',
      pokemonId: productId,
      pokemonName: listing.name,
      itemId: productId,
      itemName: listing.name,
      quantity,
      unitPrice: listing.price,
      totalPrice: total,
      createdAt,
    });
    await connection.commit();
    return response;
  } catch (error) {
    await connection.rollback();
    if (isDuplicateEntry(error))
      throw new AppError(409, 'PURCHASE_DUPLICATE', 'Purchase ID has already been processed');
    throw error;
  } finally {
    connection.release();
  }
}
// A checkout buys a whole bag as one unit: every line is validated and written in ONE transaction, so it either
// all commits or nothing changes (stock, wallet, inventory, purchases, shipments). The client-generated checkoutId is
// the idempotency key AND the order id (Stripe-style):
//   - same id + same bag  -> the stored 201 body is replayed (header Idempotent-Replayed: true), nothing is written again;
//   - same id + another bag, or another user's id -> 409 CHECKOUT_ID_CONFLICT;
//   - two identical requests at once -> the second waits on the checkouts primary key, then replays the first's answer.
// The checkouts row is written inside the transaction, so a rejected checkout leaves no row and its id stays usable.
// Purchase ids of the lines are generated here; each line still has its own purchase and shipment row, tagged with checkout_id.
export async function createCheckout(userId: string, body: unknown): Promise<CheckoutResult> {
  const { checkoutId, lines } = parseCheckout(body);
  const code = coupon(body as Row);
  const hash = code
    ? crypto
        .createHash('sha256')
        .update(checkoutHash(lines) + code)
        .digest('hex')
    : checkoutHash(lines);
  const stored = await findStoredCheckout(checkoutId, userId, hash, pool);
  if (stored) return stored;
  // KYC is an HTTP call: do it before a pool connection is taken. Fail closed only when some line needs a level.
  let highestRequired = 0;
  for (const kind of ['pokemon', 'item'] as const) {
    const ids = lines.filter((line) => line.kind === kind).map((line) => line.productId);
    if (!ids.length) continue;
    const [rows] = await pool.query(
      `SELECT COALESCE(MAX(required_kyc_level), 0) AS required FROM listings WHERE ${PRODUCTS[kind].column} IN (?)`,
      [ids],
    );
    highestRequired = Math.max(highestRequired, Number((rows as Row[])[0]?.required ?? 0));
  }
  let kycGate: () => Kyc | null;
  try {
    const kyc = await fetchKyc(userId);
    kycGate = () => kyc;
  } catch (error) {
    kycGate =
      highestRequired === 0
        ? () => null
        : () => {
            throw error;
          };
  }

  const connection = await pool.getConnection();
  let claimed = false;
  try {
    await connection.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
    await connection.beginTransaction();
    // Claim the id first. A second identical request blocks here until the first commits or rolls back.
    await connection.query('INSERT INTO checkouts (id, user_id, request_hash) VALUES (?, ?, ?)', [
      checkoutId,
      userId,
      hash,
    ]);
    claimed = true;
    // Lock listings in one global order (pokemon before item, then by id) so two bags can never deadlock.
    // Single purchases lock listing then wallet, and so does this, so the order is consistent everywhere.
    const listings = new Map<string, Row | undefined>();
    const lockOrder = [...lines].sort((a, b) =>
      a.kind === b.kind ? a.productId - b.productId : a.kind === 'pokemon' ? -1 : 1,
    );
    for (const line of lockOrder) {
      const product = PRODUCTS[line.kind];
      const [rows] = await connection.query(
        `SELECT l.price, l.stock, l.active, l.required_kyc_level, r.name FROM listings l JOIN ${product.reference} r ON r.source_id=l.${product.column} WHERE l.${product.column}=? FOR UPDATE`,
        [line.productId],
      );
      listings.set(`${line.kind}:${line.productId}`, (rows as Row[])[0]);
    }
    const at = (line: PurchaseLine) => listings.get(`${line.kind}:${line.productId}`);
    const where = (index: number, line: PurchaseLine) => [
      { field: `lines[${index}]`, message: `${line.kind}Id ${line.productId}` },
    ];
    // Checks run one phase at a time over the WHOLE bag, so the documented priority (not found, not for sale, KYC, stock,
    // funds) holds for a bag as it does for one purchase, and the result never depends on the order of the lines.
    // Within a phase the first failing line in request order decides the error.
    for (const [index, line] of lines.entries()) {
      if (at(line)) continue;
      const product = PRODUCTS[line.kind];
      const [references] = await connection.query(
        `SELECT source_id FROM ${product.reference} WHERE source_id=?`,
        [line.productId],
      );
      if (!(references as Row[]).length)
        throw new AppError(404, product.notFound[0], product.notFound[1], where(index, line));
    }
    for (const [index, line] of lines.entries()) {
      if (!at(line)?.active) {
        const product = PRODUCTS[line.kind];
        throw new AppError(409, product.notForSale[0], product.notForSale[1], where(index, line));
      }
    }
    const kyc = kycGate();
    for (const line of lines)
      assertKyc(kyc, Number((at(line) as Row).required_kyc_level ?? 0), PRODUCTS[line.kind].kycLabel);
    for (const [index, line] of lines.entries()) {
      if (Number((at(line) as Row).stock) < line.quantity)
        throw new AppError(409, 'INSUFFICIENT_STOCK', 'Insufficient stock', where(index, line));
    }
    const total = lines.reduce((sum, line) => sum + Number((at(line) as Row).price) * line.quantity, 0);
    const [wallets] = await connection.query('SELECT balance FROM user_wallet WHERE user_id=? FOR UPDATE', [
      userId,
    ]);
    const wallet = (wallets as Row[])[0];
    const pricing = await price(connection, userId, lines, kyc, body as Row, {
      kind: 'CHECKOUT',
      id: checkoutId,
    });
    if (!wallet || Number(wallet.balance) < pricing.summary.netTotal)
      throw new AppError(422, 'INSUFFICIENT_FUNDS', 'Insufficient funds');

    const createdAt = new Date();
    const purchases: Row[] = [];
    for (const line of lines) {
      const product = PRODUCTS[line.kind];
      const listing = at(line) as Row;
      const purchaseId = crypto.randomUUID();
      const lineTotal = Number(listing.price) * line.quantity;
      await connection.query(
        `INSERT INTO purchases (id,user_id,${product.column},quantity,unit_price,total_price,checkout_id,created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [purchaseId, userId, line.productId, line.quantity, listing.price, lineTotal, checkoutId, createdAt],
      );
      await connection.query(
        'INSERT INTO shipments (purchase_id, processing_status, delivery_status, attempt_count, next_attempt_at, created_at, updated_at) VALUES (?, "PENDING", "WAITING_FOR_SHIPMENT", 0, ?, ?, ?)',
        [purchaseId, createdAt, createdAt, createdAt],
      );
      await connection.query(`UPDATE listings SET stock=stock-? WHERE ${product.column}=?`, [
        line.quantity,
        line.productId,
      ]);
      await connection.query(
        `INSERT INTO user_inventory (user_id,${product.column},quantity) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE quantity=quantity+VALUES(quantity)`,
        [userId, line.productId, line.quantity],
      );
      const discountAmount = pricing.lines[purchases.length].discountAmount;
      if (discountAmount)
        await connection.execute('UPDATE purchases SET discount_amount=? WHERE id=?', [
          discountAmount,
          purchaseId,
        ]);
      purchases.push(
        asPurchase({
          discountAmount,
          id: purchaseId,
          kind: line.kind === 'item' ? 'ITEM' : 'POKEMON',
          pokemonId: line.productId,
          pokemonName: listing.name,
          itemId: line.productId,
          itemName: listing.name,
          quantity: line.quantity,
          unitPrice: listing.price,
          totalPrice: lineTotal,
          createdAt,
          checkoutId,
        }),
      );
    }
    await recordSale(
      connection,
      userId,
      'CHECKOUT',
      checkoutId,
      total,
      createdAt,
      pricing.summary.discountTotal,
    );
    const response = {
      checkoutId,
      purchases,
      ...((body as Row).quoteId ? { summary: pricing.summary } : {}),
    };
    await connection.query('UPDATE checkouts SET response_json=? WHERE id=?', [
      JSON.stringify(response),
      checkoutId,
    ]);
    await appendOutboxEvent(connection, {
      type: 'order.placed',
      userId,
      referenceId: checkoutId,
      occurredAt: createdAt,
      data: { checkoutId, lineCount: lines.length, totalPrice: pricing.summary.netTotal },
    });
    await connection.commit();
    return { replayed: false, body: response };
  } catch (error) {
    await connection.rollback();
    // Lost the race for the id: the other request has committed by now, so answer what it answered (or refuse a different bag).
    if (!claimed && isDuplicateEntry(error)) {
      const winner = await findStoredCheckout(checkoutId, userId, hash, connection);
      if (winner) return winner;
    }
    throw error;
  } finally {
    connection.release();
  }
}
