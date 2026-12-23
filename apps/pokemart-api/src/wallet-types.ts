import type { RowDataPacket } from 'mysql2/promise';

export type TopUpStatus = 'PENDING' | 'UNKNOWN' | 'COMPLETED' | 'FAILED';

export type TopUpRow = RowDataPacket & {
  top_up_id: string;
  user_id: string;
  amount_baht: number;
  status: TopUpStatus;
  provider_payment_id: string | null;
  created_at: Date;
  updated_at: Date;
};

export type PaymentMethodRow = RowDataPacket & {
  id: string;
  brand: string;
  last4: string;
  exp_month: number;
  exp_year: number;
  provider_method_id: string;
  created_at: Date;
};

export type CardToken = { id: string; brand: string; last4: string; fingerprint: string };

/** The parts of the provider's answer that this API acts on. Anything of the wrong type is dropped. */
export type PaymentIntent = { id?: string; status?: string; errorCode?: string };

const text = (value: unknown) => (typeof value === 'string' && value.length > 0 ? value : undefined);
const object = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

export function parsePaymentIntent(body: unknown): PaymentIntent {
  const data = object(body);
  return { id: text(data.id), status: text(data.status), errorCode: text(object(data.error).code) };
}

export function parseCardToken(body: unknown): CardToken | undefined {
  const data = object(body);
  const id = text(data.id);
  const brand = text(data.brand);
  const last4 = text(data.last4);
  const fingerprint = text(data.fingerprint);
  return id && brand && last4 && fingerprint ? { id, brand, last4, fingerprint } : undefined;
}
