import crypto from 'node:crypto';
import type { Pool } from 'mysql2/promise';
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
import { isDuplicateEntry } from './http-support.js';
import { Kyc, fetchKyc, assertKyc, kycGateFor } from './kyc.js';
import * as repository from './purchase-repository.js';
import type { ListingRow, PurchaseDto, PurchaseRecord } from './purchase-types.js';

// One DTO for both kinds: `kind` says which of pokemonId/pokemonName or itemId/itemName is present.
export function asPurchase(row: PurchaseRecord): PurchaseDto {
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

// Pokémon and items are bought through the same flow. Only these answers differ.
const PRODUCTS = {
  pokemon: {
    notFound: ['POKEMON_NOT_FOUND', 'Pokémon not found'],
    notForSale: ['POKEMON_NOT_FOR_SALE', 'Pokémon is not for sale'],
    kycLabel: 'Pokémon',
  },
  item: {
    notFound: ['ITEM_NOT_FOUND', 'Item not found'],
    notForSale: ['ITEM_NOT_FOR_SALE', 'Item is not for sale'],
    kycLabel: 'item',
  },
} as const;

const duplicatePurchase = () =>
  new AppError(409, 'PURCHASE_DUPLICATE', 'Purchase ID has already been processed');
const insufficientFunds = () => new AppError(422, 'INSUFFICIENT_FUNDS', 'Insufficient funds');

function recordOf(
  line: PurchaseLine,
  listing: ListingRow,
  written: { id: string; discountAmount: number; totalPrice: number; createdAt: Date; checkoutId?: string },
): PurchaseRecord {
  return {
    ...written,
    kind: line.kind === 'item' ? 'ITEM' : 'POKEMON',
    pokemonId: line.productId,
    pokemonName: listing.name,
    itemId: line.productId,
    itemName: listing.name,
    quantity: line.quantity,
    unitPrice: listing.price,
  };
}

export type PurchaseDependencies = {
  pool: Pool;
  /** An HTTP call. Always made before a pool connection is taken, never inside a transaction. */
  fetchKyc?: (userId: string) => Promise<Kyc>;
};

/** The service owns each transaction: every statement between begin and commit runs on the same connection. */
export function createPurchaseService({ pool, fetchKyc: lookupKyc = fetchKyc }: PurchaseDependencies) {
  async function createPurchase(userId: string, body: unknown): Promise<PurchaseDto> {
    const line = parsePurchaseLine(body);
    const { purchaseId, kind, productId, quantity } = line;
    const product = PRODUCTS[kind];
    const required = await repository.requiredKycLevel(pool, kind, [productId]);
    const kycGate = await kycGateFor(userId, required, lookupKyc);
    const connection = await pool.getConnection();
    try {
      await connection.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
      await connection.beginTransaction();
      const listing = await repository.lockListing(connection, kind, productId);
      if (await repository.purchaseExists(connection, purchaseId)) throw duplicatePurchase();
      if (!(await repository.productExists(connection, kind, productId)))
        throw new AppError(404, product.notFound[0], product.notFound[1]);
      if (!listing || !listing.active) throw new AppError(409, product.notForSale[0], product.notForSale[1]);
      assertKyc(kycGate(), Number(listing.required_kyc_level ?? 0), product.kycLabel);
      if (Number(listing.stock) < quantity)
        throw new AppError(409, 'INSUFFICIENT_STOCK', 'Insufficient stock');
      const balance = await repository.lockWalletBalance(connection, userId);
      const total = Number(listing.price) * quantity;
      const pricing = await price(
        connection,
        userId,
        [{ kind, productId, quantity }],
        kycGate(),
        body as Record<string, unknown>,
        { kind: 'PURCHASE', id: purchaseId },
      );
      if (balance === undefined || balance < pricing.summary.netTotal) throw insufficientFunds();
      const createdAt = new Date();
      await repository.insertPurchase(connection, {
        id: purchaseId,
        userId,
        kind,
        productId,
        quantity,
        unitPrice: listing.price,
        totalPrice: total,
        createdAt,
      });
      await repository.takeStock(connection, kind, productId, quantity);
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
        await repository.setDiscount(connection, purchaseId, pricing.summary.discountTotal);
      await repository.addToInventory(connection, userId, kind, productId, quantity);
      await appendOutboxEvent(connection, {
        type: 'order.placed',
        userId,
        referenceId: purchaseId,
        occurredAt: createdAt,
        data: { purchaseId, lineCount: 1, totalPrice: pricing.summary.netTotal },
      });
      const response = asPurchase(
        recordOf(line, listing, {
          id: purchaseId,
          discountAmount: pricing.summary.discountTotal,
          totalPrice: total,
          createdAt,
        }),
      );
      await connection.commit();
      return response;
    } catch (error) {
      await connection.rollback();
      if (isDuplicateEntry(error)) throw duplicatePurchase();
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
  async function createCheckout(userId: string, body: unknown): Promise<CheckoutResult> {
    const { checkoutId, lines } = parseCheckout(body);
    const code = coupon(body as Record<string, unknown>);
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
      highestRequired = Math.max(highestRequired, await repository.requiredKycLevel(pool, kind, ids));
    }
    const kycGate = await kycGateFor(userId, highestRequired, lookupKyc);

    const connection = await pool.getConnection();
    let claimed = false;
    try {
      await connection.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
      await connection.beginTransaction();
      await repository.insertCheckout(connection, checkoutId, userId, hash);
      claimed = true;
      // Lock listings in one global order (pokemon before item, then by id) so two bags can never deadlock.
      // Single purchases lock listing then wallet, and so does this, so the order is consistent everywhere.
      const listings = new Map<string, ListingRow | undefined>();
      const lockOrder = [...lines].sort((a, b) =>
        a.kind === b.kind ? a.productId - b.productId : a.kind === 'pokemon' ? -1 : 1,
      );
      for (const line of lockOrder)
        listings.set(
          `${line.kind}:${line.productId}`,
          await repository.lockListing(connection, line.kind, line.productId),
        );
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
        if (!(await repository.productExists(connection, line.kind, line.productId)))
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
        assertKyc(
          kyc,
          Number((at(line) as ListingRow).required_kyc_level ?? 0),
          PRODUCTS[line.kind].kycLabel,
        );
      for (const [index, line] of lines.entries()) {
        if (Number((at(line) as ListingRow).stock) < line.quantity)
          throw new AppError(409, 'INSUFFICIENT_STOCK', 'Insufficient stock', where(index, line));
      }
      const total = lines.reduce(
        (sum, line) => sum + Number((at(line) as ListingRow).price) * line.quantity,
        0,
      );
      const balance = await repository.lockWalletBalance(connection, userId);
      const pricing = await price(connection, userId, lines, kyc, body as Record<string, unknown>, {
        kind: 'CHECKOUT',
        id: checkoutId,
      });
      if (balance === undefined || balance < pricing.summary.netTotal) throw insufficientFunds();

      const createdAt = new Date();
      const purchases: PurchaseDto[] = [];
      for (const line of lines) {
        const listing = at(line) as ListingRow;
        const purchaseId = crypto.randomUUID();
        const lineTotal = Number(listing.price) * line.quantity;
        await repository.insertPurchase(connection, {
          id: purchaseId,
          userId,
          kind: line.kind,
          productId: line.productId,
          quantity: line.quantity,
          unitPrice: listing.price,
          totalPrice: lineTotal,
          checkoutId,
          createdAt,
        });
        await repository.takeStock(connection, line.kind, line.productId, line.quantity);
        await repository.addToInventory(connection, userId, line.kind, line.productId, line.quantity);
        const discountAmount = pricing.lines[purchases.length].discountAmount;
        if (discountAmount) await repository.setDiscount(connection, purchaseId, discountAmount);
        purchases.push(
          asPurchase(
            recordOf(line, listing, {
              id: purchaseId,
              discountAmount,
              totalPrice: lineTotal,
              createdAt,
              checkoutId,
            }),
          ),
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
        ...((body as Record<string, unknown>).quoteId ? { summary: pricing.summary } : {}),
      };
      await repository.saveCheckoutResponse(connection, checkoutId, response);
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

  return { createPurchase, createCheckout };
}
