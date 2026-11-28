import crypto from 'node:crypto';
import mysql, { Pool, RowDataPacket } from 'mysql2/promise';
import { config, EventType } from './config.js';
import { Envelope, groupKeyOf, present } from './envelope.js';

export type AttemptOutcome = 'ACCEPTED' | 'TIMEOUT' | 'REJECTED' | 'RATE_LIMITED' | 'UNAVAILABLE' | 'EXPIRED' | 'COALESCED' | 'POISON';

export const pool: Pool = mysql.createPool({ ...config.mysql, waitForConnections: true, connectionLimit: 5, timezone: 'Z' });

// Hardened mode gives every event exactly one inbox row by deriving the row id from the eventId. A redelivered event
// then hits the same primary key and is ignored. The row id is not the eventId (spec section 9).
export function inboxIdFor(eventId: string): string {
  const bytes = crypto.createHash('sha256').update(`inbox:${eventId}`).digest().subarray(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x50;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export async function isProcessed(eventId: string): Promise<boolean> {
  const [rows] = await pool.query<RowDataPacket[]>('SELECT 1 FROM processed_events WHERE event_id=?', [eventId]);
  return rows.length > 0;
}

export async function markProcessed(eventId: string): Promise<void> {
  await pool.query('INSERT IGNORE INTO processed_events (event_id) VALUES (?)', [eventId]);
}

export async function writeInbox(envelope: Envelope, id: string, deduplicate: boolean): Promise<void> {
  const { title, body } = present(envelope);
  await pool.query(
    `${deduplicate ? 'INSERT IGNORE' : 'INSERT'} INTO notifications (id, user_id, event_id, type, reference_id, group_key, title, body, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [id, envelope.userId, envelope.eventId, envelope.type, envelope.referenceId, groupKeyOf(envelope), title, body, envelope.occurredAt],
  );
}

export async function recordAttempt(eventId: string, attemptNo: number, outcome: AttemptOutcome): Promise<void> {
  await pool.query('INSERT INTO notification_attempts (event_id, attempt_no, outcome) VALUES (?, ?, ?)', [eventId, attemptNo, outcome]);
}

// A newer shipment event for the same purchase already exists in the outbox: this one is superseded, so the provider
// only needs the latest status (coalescing, spec section 4). Only shipment events coalesce.
export async function isSuperseded(type: EventType, referenceId: string, occurredAt: Date): Promise<boolean> {
  if (!type.startsWith('shipment.')) return false;
  const [rows] = await pool.query<RowDataPacket[]>(
    "SELECT 1 FROM outbox_events WHERE reference_id=? AND type LIKE 'shipment.%' AND occurred_at > ? LIMIT 1",
    [referenceId, occurredAt],
  );
  return rows.length > 0;
}
