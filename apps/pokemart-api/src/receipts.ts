import { randomUUID } from 'node:crypto';
import type { Pool, RowDataPacket } from 'mysql2/promise';
import type { Request } from 'express';
import { postEntry } from './ledger.js';
import { appendOutboxEvent } from './outbox.js';
import { complete } from './membership.js';
import {
  type DB,
  rows,
  reject,
  transaction,
  message,
  version,
} from './commerce.js';

export async function registerDelivery(db: DB, id: string, status: string) {
  const [p] = await rows(db, 'SELECT * FROM purchases WHERE id=?', [id]);
  if (
    !p ||
    (
      await rows(db, 'SELECT 1 FROM purchase_receipts WHERE purchase_id=?', [
        id,
      ])
    ).length
  )
    return;
  if (status === 'DELIVERED') {
    await db.execute(
      'UPDATE shipments SET delivered_at=COALESCE(delivered_at,NOW(3)) WHERE purchase_id=?',
      [id],
    );
    await db.execute(
      `INSERT INTO purchase_receipts(purchase_id,state,confirm_by)
      SELECT purchase_id,'AWAITING_CONFIRMATION',delivered_at+INTERVAL 7 DAY FROM shipments WHERE purchase_id=?`,
      [id],
    );
    await appendOutboxEvent(db, {
      type: 'receipt.awaiting_confirmation',
      referenceId: id,
      userId: p.user_id,
      occurredAt: new Date(),
      data: { purchaseId: id },
    });
  } else {
    await db.execute(
      "INSERT INTO purchase_receipts(purchase_id,state) VALUES (?,'UNDER_REVIEW')",
      [id],
    );
    await openClaim(db, p, status, p.quantity, 'Carrier reported ' + status);
  }
}

async function openClaim(
  db: DB,
  p: RowDataPacket,
  reason: string,
  qty: number,
  description: string,
) {
  const claimId = randomUUID();
  await db.execute(
    'INSERT INTO claims(claim_id,purchase_id,user_id,reason_code,requested_qty,description) VALUES (?,?,?,?,?,?)',
    [claimId, p.id, p.user_id, reason, qty, description],
  );
  await appendOutboxEvent(db, {
    type: 'claim.opened',
    referenceId: claimId,
    userId: p.user_id,
    occurredAt: new Date(),
    data: { claimId, purchaseId: p.id },
  });
  return { claimId, status: 'OPEN' };
}

async function lockOrder(db: DB, id: string, user?: string, inventory = false) {
  const [p] = await rows(db, 'SELECT * FROM purchases WHERE id=?', [id]);
  if (!p || (user && p.user_id !== user)) reject('PURCHASE_NOT_FOUND', 404);
  const kind = p.checkout_id ? 'CHECKOUT' : 'PURCHASE';
  const source = p.checkout_id ?? p.id;
  const column = p.item_source_id ? 'item_source_id' : 'pokemon_source_id';
  if (inventory)
    await rows(
      db,
      'SELECT id FROM listings WHERE ' + column + '=? FOR UPDATE',
      [p[column]],
    );
  await rows(db, 'SELECT balance FROM user_wallet WHERE user_id=? FOR UPDATE', [
    p.user_id,
  ]);
  const [sale] = await rows(
    db,
    'SELECT * FROM sales WHERE source_kind=? AND source_id=? FOR UPDATE',
    [kind, source],
  );
  const [receipt] = await rows(
    db,
    'SELECT *,confirm_by<=NOW(3) expired FROM purchase_receipts WHERE purchase_id=? FOR UPDATE',
    [id],
  );
  if (!sale || sale.completed_at || !receipt) reject('RECEIPT_STATE_CONFLICT');
  return { p, kind, source, column, receipt };
}

async function close(
  db: DB,
  order: Awaited<ReturnType<typeof lockOrder>>,
  state: string,
  eligible: number,
) {
  const { p, kind, source } = order;
  await db.execute(
    "UPDATE purchase_receipts SET state=?,eligible_amount=?,version=version+1,resolved_at=IF(?='AUTO_ACCEPTED',confirm_by,NOW(3)) WHERE purchase_id=?",
    [state, eligible, state, p.id],
  );
  await complete(db, p.user_id, kind, source);
  return { state };
}

export async function expireReceipts(pool: Pool, user?: string) {
  const due = await rows(
    pool,
    `SELECT r.purchase_id FROM purchase_receipts r JOIN purchases p ON p.id=r.purchase_id
    WHERE state='AWAITING_CONFIRMATION' AND confirm_by<=NOW(3) ${user ? 'AND p.user_id=?' : ''}
    ORDER BY confirm_by ${user ? '' : 'LIMIT 100'}`,
    user ? [user] : [],
  );
  for (const row of due)
    await transaction(pool, async (db) => {
      const order = await lockOrder(db, row.purchase_id, user);
      if (
        order.receipt.state === 'AWAITING_CONFIRMATION' &&
        order.receipt.expired
      )
        await close(db, order, 'AUTO_ACCEPTED', Number(order.p.net_amount));
    }).catch((e) => {
      if (e.code !== 'RECEIPT_STATE_CONFLICT') throw e;
    });
}

export async function respond(db: DB, req: Request, user: string) {
  const order = await lockOrder(db, String(req.params.id), user);
  const { p, receipt } = order;
  version(req, receipt.version);
  if (receipt.state !== 'AWAITING_CONFIRMATION')
    reject('RECEIPT_STATE_CONFLICT');
  if (receipt.expired) reject('CLAIM_WINDOW_CLOSED');
  if (req.path.endsWith('/accept'))
    return close(db, order, 'ACCEPTED', Number(p.net_amount));
  const { reasonCode, quantity, description } = req.body;
  if (
    !['DAMAGED', 'WRONG_ITEM', 'MISSING', 'NOT_RECEIVED'].includes(
      reasonCode,
    ) ||
    !Number.isInteger(quantity) ||
    quantity < 1 ||
    quantity > p.quantity
  )
    reject('VALIDATION_ERROR', 400);
  await db.execute(
    "UPDATE purchase_receipts SET state='UNDER_REVIEW',version=version+1 WHERE purchase_id=?",
    [p.id],
  );
  return openClaim(db, p, reasonCode, quantity, message(description));
}

export const share = (net: number, qty: number, n: number) =>
  Math.floor(net / qty) * n + Math.min(n, net % qty);

export async function claims(pool: Pool, user: string | null, id?: string) {
  const list = await rows(
    pool,
    `SELECT c.claim_id claimId,c.purchase_id purchaseId,c.reason_code reasonCode,c.description,
   c.requested_qty quantity,c.status,c.decision,c.customer_reason customerReason,c.refund_amount refundAmount,c.version,
   p.quantity purchased,p.net_amount netAmount,r.refund_id refundId
   FROM claims c JOIN purchases p ON p.id=c.purchase_id LEFT JOIN wallet_refunds r ON r.claim_id=c.claim_id
   WHERE (? IS NULL OR c.user_id=?) AND (? IS NULL OR c.claim_id=?) ORDER BY c.created_at DESC LIMIT 100`,
    [user, user, id ?? null, id ?? null],
  );
  for (const c of list) c.maximum = share(c.netAmount, c.purchased, c.quantity);
  if (!id) return { items: list };
  if (!list.length) reject('CLAIM_NOT_FOUND', 404);
  return {
    ...list[0],
    messages: await rows(
      pool,
      'SELECT message,created_at createdAt FROM claim_events WHERE claim_id=? ORDER BY id',
      [id],
    ),
  };
}

export async function review(db: DB, req: Request, actor: string) {
  const id = String(req.params.id);
  const action = req.path.split('/').pop();
  const admin = action !== 'responses';
  const [initial] = await rows(db, 'SELECT * FROM claims WHERE claim_id=?', [
    id,
  ]);
  if (!initial || (!admin && initial.user_id !== actor))
    reject('CLAIM_NOT_FOUND', 404);
  if (admin && initial.user_id === actor) reject('ADMIN_FORBIDDEN', 403);
  const order = await lockOrder(
    db,
    initial.purchase_id,
    initial.user_id,
    action === 'decision',
  );
  const { p, column, kind, source } = order;
  const [c] = await rows(
    db,
    'SELECT * FROM claims WHERE claim_id=? FOR UPDATE',
    [id],
  );
  version(req, c.version);
  if (order.receipt.state !== 'UNDER_REVIEW' || c.status === 'RESOLVED')
    reject('RECEIPT_STATE_CONFLICT');
  if (action !== 'decision') {
    const required =
      action === 'review' ? 'OPEN' : admin ? 'IN_REVIEW' : 'NEEDS_INFO';
    if (c.status !== required) reject('RECEIPT_STATE_CONFLICT');
    const status = action === 'request-info' ? 'NEEDS_INFO' : 'IN_REVIEW';
    if (action !== 'review')
      await db.execute(
        'INSERT INTO claim_events(claim_id,actor,message) VALUES (?,?,?)',
        [id, actor, message(req.body.message)],
      );
    await db.execute(
      'UPDATE claims SET status=?,reviewer_id=?,version=version+1 WHERE claim_id=?',
      [status, admin ? actor : c.reviewer_id, id],
    );
    if (status === 'NEEDS_INFO')
      await appendOutboxEvent(db, {
        type: 'claim.needs_info',
        userId: p.user_id,
        referenceId: id,
        occurredAt: new Date(),
        data: { claimId: id },
      });
    return { status };
  }
  if (c.status !== 'IN_REVIEW') reject('RECEIPT_STATE_CONFLICT');
  const {
    decision,
    refundAmount,
    customerReason,
    returnedQty,
    missingQty,
    restockQty,
    returnStatus,
  } = req.body;
  const removed = returnedQty + missingQty;
  const net = Number(p.net_amount);
  const maximum = share(net, p.quantity, c.requested_qty);
  const valid =
    decision === 'FULL_REFUND'
      ? refundAmount === maximum
      : decision === 'PARTIAL_REFUND'
        ? refundAmount > 0 && refundAmount < maximum
        : decision === 'DENIED' && refundAmount === 0;
  if (
    !valid ||
    ![refundAmount, returnedQty, missingQty, restockQty].every(
      (n) => Number.isSafeInteger(n) && n >= 0,
    ) ||
    removed > c.requested_qty ||
    restockQty > returnedQty ||
    !['RECEIVED', 'LOST', 'NOT_REQUIRED'].includes(returnStatus) ||
    returnedQty > 0 !== (returnStatus === 'RECEIVED') ||
    (returnStatus === 'LOST' && !missingQty) ||
    (['REFUSED', 'DELIVERY_FAILED'].includes(c.reason_code) &&
      removed !== p.quantity)
  )
    reject('INVALID_CLAIM_DECISION', 422);
  const reason = message(customerReason);
  if (removed) {
    const [inv] = await rows(
      db,
      'SELECT quantity FROM user_inventory WHERE user_id=? AND ' +
        column +
        '=? FOR UPDATE',
      [p.user_id, p[column]],
    );
    if (!inv || inv.quantity < removed) reject('RECEIPT_STATE_CONFLICT');
    const sql =
      inv.quantity === removed
        ? 'DELETE FROM user_inventory'
        : 'UPDATE user_inventory SET quantity=quantity-' + Number(removed);
    await db.execute(sql + ' WHERE user_id=? AND ' + column + '=?', [
      p.user_id,
      p[column],
    ]);
    if (restockQty)
      await db.execute(
        'UPDATE listings SET stock=stock+? WHERE ' + column + '=?',
        [restockQty, p[column]],
      );
  }
  const refundId = refundAmount ? randomUUID() : null;
  if (refundId) {
    const entry = await postEntry(
      db,
      p.user_id,
      'REFUND',
      refundId,
      refundAmount,
    );
    await db.execute(
      'INSERT INTO wallet_refunds(refund_id,claim_id,user_id,amount,wallet_entry_id) VALUES (?,?,?,?,?)',
      [refundId, id, p.user_id, refundAmount, entry],
    );
    await db.execute(
      'UPDATE sales SET refunded_total=refunded_total+? WHERE source_kind=? AND source_id=?',
      [refundAmount, kind, source],
    );
  }
  await db.execute(
    `UPDATE claims SET status='RESOLVED',decision=?,customer_reason=?,refund_amount=?,returned_qty=?,missing_qty=?,
    restock_qty=?,return_status=?,reviewer_id=?,version=version+1,resolved_at=NOW(3) WHERE claim_id=?`,
    [
      decision,
      reason,
      refundAmount,
      returnedQty,
      missingQty,
      restockQty,
      returnStatus,
      actor,
      id,
    ],
  );
  await close(
    db,
    order,
    'RESOLVED',
    Math.min(net - refundAmount, net - share(net, p.quantity, removed)),
  );
  await appendOutboxEvent(db, {
    type: 'claim.resolved',
    userId: p.user_id,
    referenceId: id,
    occurredAt: new Date(),
    data: { claimId: id, decision, refundAmount },
  });
  return { status: 'RESOLVED', refundId, refundAmount, decision };
}
