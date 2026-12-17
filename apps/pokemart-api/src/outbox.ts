import crypto from 'node:crypto';
import type { Pool, PoolConnection } from 'mysql2/promise';

// Transactional outbox (specs/13-notifications.md, section 3). The row is written on the SAME connection and inside the
// SAME transaction as the business change, so an event exists if and only if the change committed. The notification
// service publishes it later. Callers must not publish to the broker from here.

export type OutboxEventType =
  | 'receipt.awaiting_confirmation'
  | 'claim.opened'
  | 'claim.needs_info'
  | 'claim.resolved'
  | 'order.placed'
  | 'shipment.label_created'
  | 'shipment.delivered'
  | 'shipment.failed'
  | 'topup.completed'
  | 'topup.failed';

export interface OutboxInput {
  type: OutboxEventType;
  userId: string;
  referenceId: string; // purchaseId, checkoutId or topUpId: what the notification is about, and what shipment events coalesce on
  occurredAt: Date;
  data: Record<string, unknown>;
}

// eventId is created here, once, and never changes after this (spec section 5). Retries and publishes reuse it.
export async function appendOutboxEvent(db: Pool | PoolConnection, input: OutboxInput): Promise<string> {
  const eventId = crypto.randomUUID();
  const envelope = { eventId, type: input.type, schemaVersion: 1, occurredAt: input.occurredAt.toISOString(), userId: input.userId, data: input.data };
  await db.query(
    'INSERT INTO outbox_events (event_id, type, user_id, reference_id, payload_json, occurred_at) VALUES (?, ?, ?, ?, ?, ?)',
    [eventId, input.type, input.userId, input.referenceId, JSON.stringify(envelope), input.occurredAt],
  );
  return eventId;
}

// Shipment events are about a purchase, so they need its owner. The lookup runs on the same connection.
export async function appendShipmentEvent(connection: PoolConnection, purchaseId: string, type: 'shipment.label_created' | 'shipment.delivered' | 'shipment.failed', data: Record<string, unknown>): Promise<void> {
  const [rows] = await connection.query('SELECT user_id, checkout_id FROM purchases WHERE id=?', [purchaseId]);
  const owner = (rows as Array<{ user_id: string; checkout_id: string | null }>)[0];
  if (!owner) throw new Error(`Cannot write ${type}: purchase ${purchaseId} not found`);
  // checkoutId lets the inbox group the shipments of one checkout into one entry (null for a single purchase).
  await appendOutboxEvent(connection, { type, userId: owner.user_id, referenceId: purchaseId, occurredAt: new Date(), data: { purchaseId, checkoutId: owner.checkout_id, ...data } });
}
