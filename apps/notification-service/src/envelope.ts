import { EVENT_TYPES, EventType } from './config.js';

// The envelope every event carries (specs/13-notifications.md, section 4). Validation here is what decides whether a
// message is a poison message: anything that does not pass is not retried into a different shape, it is dead-lettered.

export interface Envelope {
  eventId: string;
  type: EventType;
  schemaVersion: 1;
  occurredAt: Date;
  userId: string;
  referenceId: string;
  data: Record<string, unknown>;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export class PoisonMessage extends Error {}

export function parseEnvelope(raw: Buffer): Envelope {
  let value: unknown;
  try { value = JSON.parse(raw.toString('utf8')); } catch { throw new PoisonMessage('body is not JSON'); }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new PoisonMessage('body is not an object');
  const candidate = value as Record<string, unknown>;
  if (typeof candidate.eventId !== 'string' || !UUID.test(candidate.eventId)) throw new PoisonMessage('eventId must be a UUID');
  if (!EVENT_TYPES.includes(candidate.type as EventType)) throw new PoisonMessage(`unknown type "${String(candidate.type)}"`);
  if (candidate.schemaVersion !== 1) throw new PoisonMessage('schemaVersion must be 1');
  const occurredAt = typeof candidate.occurredAt === 'string' ? new Date(candidate.occurredAt) : null;
  if (!occurredAt || Number.isNaN(occurredAt.getTime())) throw new PoisonMessage('occurredAt must be an ISO 8601 time');
  if (typeof candidate.userId !== 'string' || candidate.userId.length < 1 || candidate.userId.length > 64) throw new PoisonMessage('userId is required');
  if (!candidate.data || typeof candidate.data !== 'object' || Array.isArray(candidate.data)) throw new PoisonMessage('data must be an object');
  const data = candidate.data as Record<string, unknown>;
  const referenceId = referenceOf(candidate.type as EventType, data);
  return { eventId: candidate.eventId, type: candidate.type as EventType, schemaVersion: 1, occurredAt, userId: candidate.userId, referenceId, data };
}

// What the notification is about: a checkout or purchase, a purchase for shipments, a top-up for wallet events.
function referenceOf(type: EventType, data: Record<string, unknown>): string {
  const field = type === 'order.placed' ? (typeof data.checkoutId === 'string' ? 'checkoutId' : 'purchaseId')
    : type.startsWith('claim.') ? 'claimId' : type.startsWith('topup.') ? 'topUpId' : 'purchaseId';
  const value = data[field];
  if (typeof value !== 'string' || !UUID.test(value)) throw new PoisonMessage(`data.${field} must be a UUID`);
  return value;
}

// Shipment events of one checkout share a group, so the inbox can show them as one entry. Other events are not grouped.
export function groupKeyOf(envelope: Envelope): string | null {
  if (!envelope.type.startsWith('shipment.')) return null;
  const checkoutId = envelope.data.checkoutId;
  return typeof checkoutId === 'string' && UUID.test(checkoutId) ? checkoutId : envelope.referenceId;
}

// Title and body are built here, from the event, so the provider and the inbox show the same text.
export function present(envelope: Envelope): { title: string; body: string } {
  const d = envelope.data;
  switch (envelope.type) {
    case 'receipt.awaiting_confirmation': return {title:'Confirm delivery',body:'Check your parcel in Orders within 7 days.'};
    case 'claim.opened': return {title:'Claim received',body:'Your claim is awaiting review.'};
    case 'claim.needs_info': return {title:'Information requested',body:'Open your claim to respond.'};
    case 'claim.resolved': return {title:'Claim resolved',body:String(d.decision)+' · Wallet refund '+String(d.refundAmount)};
    case 'order.placed':
      return { title: 'Order placed', body: `${String(d.lineCount ?? 1)} item(s) for ${String(d.totalPrice ?? '-')} ₽` };
    case 'shipment.label_created':
      return { title: 'Shipping label created', body: `Tracking number ${String(d.trackingNumber ?? '-')}` };
    case 'shipment.delivered':
      return { title: 'Delivered', body: 'Your parcel has arrived' };
    case 'shipment.failed':
      return { title: 'Shipment failed', body: `Reason: ${String(d.reason ?? d.deliveryStatus ?? 'unknown')}` };
    case 'topup.completed':
      return { title: 'Top-up completed', body: `${String(d.amountBaht ?? '-')} ₽ added to your wallet` };
    case 'topup.failed':
      return { title: 'Top-up failed', body: `Reason: ${String(d.reason ?? 'unknown')}` };
  }
}
