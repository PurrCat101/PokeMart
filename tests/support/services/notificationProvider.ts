import { APIRequestContext } from '@playwright/test';
import { testConfig } from '../../index';

// Client for the notification provider mock's test-only routes. The tests count sends here (the provider's own count),
// never from an API response.

export type ProviderMode = 'success' | 'ambiguous-timeout' | 'down' | 'slow' | 'rate-limit';

export interface ProviderDelivery {
  eventId: string;
  idempotencyKey: string | null;
  type: string;
  receivedAt: string;
  receipts: number;
}

export interface ProviderStats {
  mode: ProviderMode;
  received: number;
  accepted: number;
  duplicatesByKey: number;
  rejectedByRateLimit: number;
  peakPerSecond: number;
}

export class NotificationProviderService {
  constructor(private readonly request: APIRequestContext, private readonly baseUrl = testConfig.notificationProviderBaseUrl) {}

  async reset(): Promise<void> {
    const response = await this.request.delete(`${this.baseUrl}/__test/state`);
    if (!response.ok()) throw new Error(`Provider reset failed with HTTP ${response.status()}`);
  }

  async setMode(mode: ProviderMode): Promise<void> {
    const response = await this.request.put(`${this.baseUrl}/__test/mode`, { data: { mode } });
    if (!response.ok()) throw new Error(`Provider mode change to ${mode} failed with HTTP ${response.status()}`);
  }

  async setRateLimit(perSecond: number): Promise<void> {
    const response = await this.request.put(`${this.baseUrl}/__test/rate-limit`, { data: { perSecond } });
    if (!response.ok()) throw new Error(`Provider rate limit change failed with HTTP ${response.status()}`);
  }

  async stats(): Promise<ProviderStats> {
    const response = await this.request.get(`${this.baseUrl}/__test/stats`);
    return response.json() as Promise<ProviderStats>;
  }

  async deliveries(): Promise<ProviderDelivery[]> {
    const response = await this.request.get(`${this.baseUrl}/__test/deliveries`);
    return ((await response.json()) as { deliveries: ProviderDelivery[] }).deliveries;
  }

  /** New messages the provider accepted for this event. Each accepted send is one entry. */
  async acceptedFor(eventId: string): Promise<number> {
    return (await this.deliveries()).filter((delivery) => delivery.eventId === eventId).length;
  }

  /** Every request that carried this event, duplicates included. */
  async requestsFor(eventId: string): Promise<number> {
    return (await this.deliveries())
      .filter((delivery) => delivery.eventId === eventId)
      .reduce((sum, delivery) => sum + delivery.receipts, 0);
  }

  async deliveredEventIds(): Promise<string[]> {
    return (await this.deliveries()).map((delivery) => delivery.eventId);
  }
}
