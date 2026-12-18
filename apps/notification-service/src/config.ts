// Every knob the lab turns is an environment variable. Defaults are the values in specs/13-notifications.md, section 13.

export type Mode = 'naive' | 'hardened';
export const EVENT_TYPES = ['receipt.awaiting_confirmation', 'claim.opened', 'claim.needs_info', 'claim.resolved', 'order.placed', 'shipment.label_created', 'shipment.delivered', 'shipment.failed', 'topup.completed', 'topup.failed'] as const;
export type EventType = (typeof EVENT_TYPES)[number];

const TTL_ENV: Record<EventType, string> = {
  'order.placed': 'NOTIFY_TTL_ORDER_PLACED_SECONDS',
  'shipment.label_created': 'NOTIFY_TTL_SHIPMENT_LABEL_CREATED_SECONDS',
  'shipment.delivered': 'NOTIFY_TTL_SHIPMENT_DELIVERED_SECONDS',
  'shipment.failed': 'NOTIFY_TTL_SHIPMENT_FAILED_SECONDS',
  'topup.completed': 'NOTIFY_TTL_TOPUP_COMPLETED_SECONDS',
  'receipt.awaiting_confirmation': 'NOTIFY_TTL_RECEIPT_AWAITING_CONFIRMATION_SECONDS',
  'claim.opened': 'NOTIFY_TTL_CLAIM_OPENED_SECONDS',
  'claim.needs_info': 'NOTIFY_TTL_CLAIM_NEEDS_INFO_SECONDS',
  'claim.resolved': 'NOTIFY_TTL_CLAIM_RESOLVED_SECONDS',
  'topup.failed': 'NOTIFY_TTL_TOPUP_FAILED_SECONDS',
};
const TTL_DEFAULT_SECONDS: Record<EventType, number> = {
  'order.placed': 24 * 3600,
  'shipment.label_created': 24 * 3600,
  'shipment.delivered': 72 * 3600,
  'shipment.failed': 72 * 3600,
  'topup.completed': 24 * 3600,
  'receipt.awaiting_confirmation': 72 * 3600,
  'claim.opened': 72 * 3600,
  'claim.needs_info': 72 * 3600,
  'claim.resolved': 72 * 3600,
  'topup.failed': 24 * 3600,
};

const number = (name: string, fallback: number): number => {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0) throw new Error(`${name} must be a non-negative number, got "${raw}"`);
  return value;
};

const mode = (process.env.NOTIFY_MODE ?? 'hardened') as Mode;
if (mode !== 'naive' && mode !== 'hardened') throw new Error(`NOTIFY_MODE must be "naive" or "hardened", got "${process.env.NOTIFY_MODE}"`);

export const config = {
  mode,
  port: number('PORT', 4006),
  rabbitUrl: process.env.RABBITMQ_URL ?? 'amqp://guest:guest@localhost:5672',
  exchange: 'pokemart.events',
  inboxQueue: 'notifications.inbox',
  dlx: 'notifications.dlx',
  dlq: 'notifications.dlq',
  providerBaseUrl: (process.env.NOTIFY_PROVIDER_BASE_URL ?? 'http://localhost:4007').replace(/\/$/, ''),
  providerTimeoutMs: number('NOTIFY_PROVIDER_TIMEOUT_MS', 2000),
  ratePerSecond: number('NOTIFY_RATE_PER_SECOND', 5),
  // Naive: one message at a time, acked on receipt. Hardened: a small window of unacked messages (spec section 11).
  prefetch: mode === 'hardened' ? number('NOTIFY_PREFETCH', 5) : 1,
  maxAttempts: number('NOTIFY_MAX_ATTEMPTS', 5),
  backoffBaseMs: number('NOTIFY_BACKOFF_BASE_MS', 1000),
  breakerThreshold: number('NOTIFY_BREAKER_THRESHOLD', 5),
  breakerCooldownMs: number('NOTIFY_BREAKER_COOLDOWN_MS', 5000),
  relayIntervalMs: number('NOTIFY_RELAY_INTERVAL_MS', 500),
  ttlMsByType: Object.fromEntries(EVENT_TYPES.map((type) => [type, number(TTL_ENV[type], TTL_DEFAULT_SECONDS[type]) * 1000])) as Record<EventType, number>,
  mysql: {
    host: process.env.MYSQL_HOST ?? 'localhost',
    port: number('MYSQL_PORT', 3306),
    user: process.env.MYSQL_USER ?? 'pokemart_user',
    password: process.env.MYSQL_PASSWORD ?? 'change_me_for_local_development',
    database: process.env.MYSQL_DATABASE ?? 'pokemart_lab',
  },
};
