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
    : type.startsWith('shipment.') ? 'purchaseId' : 'topUpId';
  const value = data[field];
  if (typeof value !== 'string' || !UUID.test(value)) throw new PoisonMessage(`data.${field} must be a UUID`);
  return value;
}

// Title and body are built here, from the event, so the provider and the inbox show the same text.
export function present(envelope: Envelope): { title: string; body: string } {
  const d = envelope.data;
  switch (envelope.type) {
    case 'order.placed':
      return { title: 'คำสั่งซื้อสำเร็จ', body: `รับคำสั่งซื้อ ${String(d.lineCount ?? 1)} รายการ รวม ${String(d.totalPrice ?? '-')} บาท` };
    case 'shipment.label_created':
      return { title: 'สร้างป้ายจัดส่งแล้ว', body: `หมายเลขพัสดุ ${String(d.trackingNumber ?? '-')}` };
    case 'shipment.delivered':
      return { title: 'ส่งสินค้าถึงแล้ว', body: 'พัสดุถึงปลายทางแล้ว' };
    case 'shipment.failed':
      return { title: 'การจัดส่งไม่สำเร็จ', body: `สาเหตุ ${String(d.reason ?? d.deliveryStatus ?? 'ไม่ทราบสาเหตุ')}` };
    case 'topup.completed':
      return { title: 'เติมเงินสำเร็จ', body: `เติมเงิน ${String(d.amountBaht ?? '-')} บาท` };
    case 'topup.failed':
      return { title: 'เติมเงินไม่สำเร็จ', body: `สาเหตุ ${String(d.reason ?? 'ไม่ทราบสาเหตุ')}` };
  }
}
