import { Counter, Registry, collectDefaultMetrics } from 'prom-client';

export const registry = new Registry();
collectDefaultMetrics({ register: registry });

export const providerAttempts = new Counter({
  name: 'notifications_provider_attempts_total',
  help: 'Provider attempts by outcome',
  labelNames: ['mode', 'outcome'] as const,
  registers: [registry],
});
export const expired = new Counter({ name: 'notifications_expired_total', help: 'Events past their TTL, not sent to the provider', registers: [registry] });
export const coalesced = new Counter({ name: 'notifications_coalesced_total', help: 'Shipment events superseded by a newer one', registers: [registry] });
export const deadLettered = new Counter({
  name: 'notifications_dead_lettered_total',
  help: 'Messages moved to the dead-letter queue',
  labelNames: ['reason'] as const,
  registers: [registry],
});
