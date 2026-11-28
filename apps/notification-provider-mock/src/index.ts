import express, { Request, Response } from 'express';
import { installLogShipper } from './log-shipper.js';

// Notification provider mock (specs/13-notifications.md, section 8). It is the source of truth for "how many times was
// it really sent": tests count here, never from the API response. Test-only routes under /__test are not exposed by the BFF.

installLogShipper('notification-provider-mock');

const port = Number(process.env.PORT ?? 4007);
const ambiguousDelayMs = Number(process.env.PROVIDER_AMBIGUOUS_DELAY_MS ?? 3000);
const slowDelayMs = Number(process.env.PROVIDER_SLOW_DELAY_MS ?? 5000);

export type ProviderMode = 'success' | 'ambiguous-timeout' | 'down' | 'slow' | 'rate-limit';
const modes: ProviderMode[] = ['success', 'ambiguous-timeout', 'down', 'slow', 'rate-limit'];

interface Delivery {
  eventId: string;
  idempotencyKey: string | null;
  type: string;
  receivedAt: string;
  receipts: number; // how many requests carried this key, duplicates included
}

let mode: ProviderMode = 'success';
let rateLimitPerSecond = 5;
let received = 0;
let accepted = 0;
let duplicatesByKey = 0;
let rejectedByRateLimit = 0;
let peakPerSecond = 0;
let acceptedAt: number[] = []; // timestamps of accepted (new) messages, for the rate-limit decision (sliding one second)
const acceptedPerSecond = new Map<number, number>(); // calendar second -> accepted count, for peakPerSecond
const deliveriesByKey = new Map<string, Delivery>();
const deliveryList: Delivery[] = [];

function resetState(): void {
  mode = 'success';
  rateLimitPerSecond = 5;
  received = 0;
  accepted = 0;
  duplicatesByKey = 0;
  rejectedByRateLimit = 0;
  peakPerSecond = 0;
  acceptedAt = [];
  acceptedPerSecond.clear();
  deliveriesByKey.clear();
  deliveryList.length = 0;
}

// Messages accepted within the last second, counting this one. Peak is the largest such count seen.
function acceptedInLastSecond(now: number): number {
  acceptedAt = acceptedAt.filter((t) => now - t < 1000);
  return acceptedAt.length;
}

const app = express();
app.use(express.json({ limit: '64kb' }));

app.use((req, res, next) => {
  if (req.path === '/health') return next();
  const started = Date.now();
  const currentMode = mode;
  res.on('finish', () => {
    const severity = res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info';
    console.log(JSON.stringify({
      timestamp: new Date().toISOString(),
      service: 'notification-provider-mock',
      severity,
      action: 'provider_request',
      method: req.method,
      path: req.path,
      statusCode: res.statusCode,
      mode: currentMode,
      durationMs: Date.now() - started,
    }));
  });
  next();
});

app.get('/health', (_req: Request, res: Response) => {
  res.json({ status: 'ok' });
});

app.post('/provider/v1/messages', async (req: Request, res: Response) => {
  received += 1;
  const body = req.body as Record<string, unknown> | undefined;
  if (!body || typeof body.eventId !== 'string' || typeof body.type !== 'string') {
    res.status(400).json({ error: 'eventId and type are required' });
    return;
  }
  if (mode === 'down') {
    res.status(503).json({ error: 'Provider is down' });
    return;
  }

  const headerKey = req.header('idempotency-key');
  const key = headerKey ?? null;
  const now = Date.now();

  if (key !== null) {
    const existing = deliveriesByKey.get(key);
    if (existing) {
      existing.receipts += 1;
      duplicatesByKey += 1;
      // A duplicate gets the same answer as the first request: no second send, no second count.
      const answer = { messageId: `msg-${existing.eventId}`, duplicate: true };
      if (mode === 'ambiguous-timeout') { setTimeout(() => res.status(202).json(answer), ambiguousDelayMs); return; }
      if (mode === 'slow') { setTimeout(() => res.status(202).json(answer), slowDelayMs); return; }
      res.status(202).json(answer);
      return;
    }
  }

  if (mode === 'rate-limit' && acceptedInLastSecond(now) >= rateLimitPerSecond) {
    rejectedByRateLimit += 1;
    res.setHeader('Retry-After', '1');
    res.status(429).json({ error: 'Rate limit exceeded' });
    return;
  }

  const delivery: Delivery = { eventId: body.eventId, idempotencyKey: key, type: body.type, receivedAt: new Date(now).toISOString(), receipts: 1 };
  if (key !== null) deliveriesByKey.set(key, delivery);
  deliveryList.push(delivery);
  accepted += 1;
  acceptedAt.push(now);
  // peakPerSecond is the largest number of accepted messages in one calendar second (the rate the lab's limit is about).
  const second = Math.floor(now / 1000);
  acceptedPerSecond.set(second, (acceptedPerSecond.get(second) ?? 0) + 1);
  peakPerSecond = Math.max(peakPerSecond, acceptedPerSecond.get(second) ?? 0);
  for (const key of acceptedPerSecond.keys()) if (key < second - 60) acceptedPerSecond.delete(key);

  const answer = { messageId: `msg-${delivery.eventId}`, duplicate: false };
  // The message is recorded above in every mode that answers. ambiguous-timeout and slow answer late, so the caller
  // times out after the provider already has the message (the ambiguous delivery of FM-1).
  if (mode === 'ambiguous-timeout') { setTimeout(() => res.status(202).json(answer), ambiguousDelayMs); return; }
  if (mode === 'slow') { setTimeout(() => res.status(202).json(answer), slowDelayMs); return; }
  res.status(202).json(answer);
});

// ---- test-only routes (not in the BFF, not in the OpenAPI file) ----

app.put('/__test/mode', (req: Request, res: Response) => {
  const requested = (req.body as { mode?: unknown } | undefined)?.mode;
  if (typeof requested !== 'string' || !modes.includes(requested as ProviderMode)) {
    res.status(400).json({ error: `mode must be one of ${modes.join(', ')}` });
    return;
  }
  mode = requested as ProviderMode;
  res.json({ mode });
});

app.put('/__test/rate-limit', (req: Request, res: Response) => {
  const perSecond = (req.body as { perSecond?: unknown } | undefined)?.perSecond;
  if (typeof perSecond !== 'number' || !Number.isInteger(perSecond) || perSecond < 1) {
    res.status(400).json({ error: 'perSecond must be a positive integer' });
    return;
  }
  rateLimitPerSecond = perSecond;
  res.json({ perSecond });
});

app.get('/__test/deliveries', (_req: Request, res: Response) => {
  res.json({ deliveries: deliveryList });
});

app.get('/__test/stats', (_req: Request, res: Response) => {
  res.json({ mode, received, accepted, duplicatesByKey, rejectedByRateLimit, peakPerSecond });
});

app.delete('/__test/state', (_req: Request, res: Response) => {
  resetState();
  res.status(204).end();
});

app.listen(port, () => console.log(`notification-provider-mock listening on ${port}`));
