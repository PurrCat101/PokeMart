import { config } from './config.js';
import { Envelope, present } from './envelope.js';

// One HTTP attempt to the provider. Hardened mode sends the eventId as Idempotency-Key; naive mode sends none.
export type SendKind = 'ACCEPTED' | 'TIMEOUT' | 'REJECTED' | 'RATE_LIMITED' | 'UNAVAILABLE';
export interface SendResult { kind: SendKind; retryAfterMs?: number }

export async function sendToProvider(envelope: Envelope, idempotencyKey: string | null): Promise<SendResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), config.providerTimeoutMs);
  const { title, body } = present(envelope);
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (idempotencyKey !== null) headers['Idempotency-Key'] = idempotencyKey;
  try {
    const response = await fetch(`${config.providerBaseUrl}/provider/v1/messages`, {
      method: 'POST',
      headers,
      signal: controller.signal,
      body: JSON.stringify({ eventId: envelope.eventId, type: envelope.type, userId: envelope.userId, referenceId: envelope.referenceId, occurredAt: envelope.occurredAt.toISOString(), title, body }),
    });
    await response.text();
    if (response.status === 202) return { kind: 'ACCEPTED' };
    if (response.status === 429) {
      const seconds = Number(response.headers.get('retry-after') ?? 1);
      return { kind: 'RATE_LIMITED', retryAfterMs: (Number.isFinite(seconds) && seconds > 0 ? seconds : 1) * 1000 };
    }
    if (response.status >= 500) return { kind: 'UNAVAILABLE' };
    return { kind: 'REJECTED' };
  } catch (error: any) {
    return { kind: error?.name === 'AbortError' ? 'TIMEOUT' : 'UNAVAILABLE' };
  } finally {
    clearTimeout(timer);
  }
}
