import { requestLabel } from './shipping-provider.js';
import { ShipmentRepository } from './shipment-repository.js';
import { distribute } from './campaigns.js';
import { expireReceipts } from './receipts.js';
import mysql, { Pool } from 'mysql2/promise';
export interface ShippingWorkerOptions {
  pool?: Pool;
  shippingBaseUrl?: string;
  requestTimeoutMs?: number;
  maxAttempts?: number;
  batchSize?: number;
  pollIntervalMs?: number;
  statusSyncIntervalMs?: number;
  backoffBaseMs?: number;
  backoffMaxMs?: number;
  workerLeaseSeconds?: number;
  /** How often the loop looks for FAILED shipments that can be revived. */
  recoveryIntervalMs?: number;
  /** A FAILED shipment is only probed again after it has been FAILED for this long. */
  recoveryCooldownMs?: number;
  logger?: (fields: Record<string, unknown>) => void;
}

export class ShippingWorker {
  private readonly pool: Pool;
  private readonly shipments: ShipmentRepository;
  private readonly baseUrl: string;
  private readonly requestTimeoutMs: number;
  private readonly maxAttempts: number;
  private readonly batchSize: number;
  private readonly pollIntervalMs: number;
  private readonly statusSyncIntervalMs: number;
  private readonly backoffBaseMs: number;
  private readonly backoffMaxMs: number;
  private readonly workerLeaseSeconds: number;
  private readonly recoveryIntervalMs: number;
  private readonly recoveryCooldownMs: number;
  private readonly log: (fields: Record<string, unknown>) => void;
  private readonly workerId: string;

  private pollTimer: NodeJS.Timeout | null = null;
  private syncTimer: NodeJS.Timeout | null = null;
  private recoveryTimer: NodeJS.Timeout | null = null;
  private isProcessingBatch = false;
  private isSyncingStatus = false;
  private isRecovering = false;
  private isRunning = false;
  private lastHeartbeatAt: Date = new Date();

  constructor(options: ShippingWorkerOptions = {}) {
    this.baseUrl = (
      options.shippingBaseUrl ??
      process.env.SHIPPING_BASE_URL ??
      'http://localhost:4002'
    ).replace(/\/$/, '');
    this.requestTimeoutMs =
      options.requestTimeoutMs ?? Number(process.env.SHIPPING_REQUEST_TIMEOUT_MS ?? 2000);
    this.maxAttempts = options.maxAttempts ?? Number(process.env.SHIPPING_MAX_ATTEMPTS ?? 5);
    this.batchSize = options.batchSize ?? Number(process.env.SHIPPING_BATCH_SIZE ?? 10);
    this.pollIntervalMs = options.pollIntervalMs ?? Number(process.env.SHIPPING_POLL_INTERVAL_MS ?? 60000);
    this.statusSyncIntervalMs =
      options.statusSyncIntervalMs ?? Number(process.env.SHIPPING_STATUS_SYNC_INTERVAL_MS ?? 15000);
    this.backoffBaseMs = options.backoffBaseMs ?? Number(process.env.SHIPPING_BACKOFF_BASE_MS ?? 500);
    this.backoffMaxMs = options.backoffMaxMs ?? Number(process.env.SHIPPING_BACKOFF_MAX_MS ?? 60000);
    this.workerLeaseSeconds = options.workerLeaseSeconds ?? 30;
    this.recoveryIntervalMs =
      options.recoveryIntervalMs ?? Number(process.env.SHIPPING_RECOVERY_INTERVAL_MS ?? 60000);
    this.recoveryCooldownMs =
      options.recoveryCooldownMs ?? Number(process.env.SHIPPING_RECOVERY_COOLDOWN_MS ?? 60000);
    this.workerId = `worker-${Math.random().toString(36).substring(2, 9)}`;

    this.log =
      options.logger ??
      ((fields) => {
        console.log(
          JSON.stringify({
            timestamp: new Date().toISOString(),
            service: 'shipping-worker',
            workerId: this.workerId,
            ...fields,
          }),
        );
      });

    if (options.pool) {
      this.pool = options.pool;
    } else {
      this.pool = mysql.createPool({
        host: process.env.MYSQL_HOST ?? 'localhost',
        port: Number(process.env.MYSQL_PORT ?? 3306),
        user: process.env.MYSQL_USER ?? 'pokemart_user',
        password: process.env.MYSQL_PASSWORD ?? 'change_me_for_local_development',
        database: process.env.MYSQL_DATABASE ?? 'pokemart_lab',
        waitForConnections: true,
        connectionLimit: 5,
        timezone: 'Z',
      });
    }
    this.shipments = new ShipmentRepository(this.pool, this.batchSize, this.workerLeaseSeconds);
  }

  public getHeartbeat(): { running: boolean; lastHeartbeatAt: string } {
    return {
      running: this.isRunning,
      lastHeartbeatAt: this.lastHeartbeatAt.toISOString(),
    };
  }

  public async start(): Promise<void> {
    if (this.isRunning) return;
    this.isRunning = true;
    this.lastHeartbeatAt = new Date();
    this.log({
      action: 'start',
      pollIntervalMs: this.pollIntervalMs,
      syncIntervalMs: this.statusSyncIntervalMs,
    });

    // Run immediately, then start interval loops
    void this.processDueShipments();
    void this.syncDeliveryStatus();
    let sweeping = false;
    const sweep = async () => {
      if (sweeping) return;
      sweeping = true;
      try {
        await expireReceipts(this.pool);
        await distribute(this.pool);
      } catch (error) {
        console.error('Commerce sweep failed', error);
      } finally {
        sweeping = false;
      }
    };
    void sweep();
    void this.recoverFailedShipments();

    this.pollTimer = setInterval(() => {
      this.lastHeartbeatAt = new Date();
      void this.processDueShipments();
    }, this.pollIntervalMs);

    this.syncTimer = setInterval(() => {
      this.lastHeartbeatAt = new Date();
      void this.syncDeliveryStatus();
    }, this.statusSyncIntervalMs);

    this.recoveryTimer = setInterval(() => {
      this.lastHeartbeatAt = new Date();
      void sweep();
      void this.recoverFailedShipments();
    }, this.recoveryIntervalMs);
  }

  public async stop(): Promise<void> {
    this.isRunning = false;
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    if (this.syncTimer) {
      clearInterval(this.syncTimer);
      this.syncTimer = null;
    }
    if (this.recoveryTimer) {
      clearInterval(this.recoveryTimer);
      this.recoveryTimer = null;
    }
    this.log({ action: 'stop' });
  }

  /**
   * Revive shipments that ran out of attempts only because the provider was unreachable.
   *
   * A FAILED row is not picked up by processDueShipments, so a provider outage longer than
   * maxAttempts sweeps would otherwise strand every shipment queued during it for good.
   *
   * 1. Canary: put the single oldest transient FAILED row back with one attempt left and send it.
   *    If the provider is still down it goes straight back to FAILED, so a dead provider costs one
   *    request per cooldown no matter how many shipments are stranded.
   * 2. Drain: once the canary gets a label, put the rest back with fresh attempts and send them in
   *    bounded batches, stopping at the first batch that does not fully succeed.
   *
   * Returns how many shipments received a label. Tests call this directly.
   */
  public async recoverFailedShipments(): Promise<number> {
    if (this.isRecovering) return 0;
    this.isRecovering = true;
    this.lastHeartbeatAt = new Date();

    try {
      const canary = await this.shipments.requeueFailedShipments(
        1,
        Math.max(0, this.maxAttempts - 1),
        this.recoveryCooldownMs,
      );
      if (!canary.length) return 0;

      await this.processDueShipments();
      let recovered = await this.shipments.countLabelled(canary);
      if (recovered === 0) {
        this.log({ severity: 'warn', action: 'recovery_probe_failed', purchaseId: canary[0] });
        return 0;
      }
      this.log({ action: 'recovery_provider_back', purchaseId: canary[0] });

      // Bounded so one sweep can never loop forever; whatever is left is picked up on the next tick.
      for (let round = 0; round < 20; round++) {
        const batch = await this.shipments.requeueFailedShipments(this.batchSize, 0, 0);
        if (!batch.length) break;
        await this.processDueShipments();
        const labelled = await this.shipments.countLabelled(batch);
        recovered += labelled;
        if (labelled < batch.length) break;
      }

      this.log({ action: 'recovery_done', recovered });
      return recovered;
    } catch (err: any) {
      this.log({ severity: 'error', action: 'recoverFailedShipments', error: err?.message });
      return 0;
    } finally {
      this.isRecovering = false;
    }
  }

  /**
   * Claim eligible rows and process them in a bounded batch.
   * Can also be called directly by tests for deterministic sweep.
   */
  public async processDueShipments(): Promise<number> {
    if (this.isProcessingBatch) return 0;
    this.isProcessingBatch = true;
    this.lastHeartbeatAt = new Date();

    try {
      const claimedPurchases = await this.shipments.claimDueShipments();
      if (!claimedPurchases.length) {
        return 0;
      }

      for (const purchaseId of claimedPurchases) {
        await this.processSingleShipment(purchaseId);
      }

      return claimedPurchases.length;
    } catch (err: any) {
      this.log({ severity: 'error', action: 'processDueShipments', error: err?.message });
      return 0;
    } finally {
      this.isProcessingBatch = false;
    }
  }

  /**
   * Process a single shipment outside DB transaction.
   */
  private async processSingleShipment(purchaseId: string): Promise<void> {
    const item = await this.shipments.findForLabel(purchaseId);
    if (!item) return;
    const currentAttempt = Number(item.attempt_count) + 1;

    const startMs = Date.now();
    const data = await requestLabel(this.baseUrl, this.requestTimeoutMs, purchaseId, item);
    if (data.ok) {
      const latencyMs = Date.now() - startMs;
      await this.shipments.recordLabel(purchaseId, currentAttempt, data);
      this.log({ action: 'shipment_success', purchaseId, currentAttempt, latencyMs });
      return;
    }

    const { code: errorCode, message: errorMsg, status, retryAfterMs } = data;
    const permanent =
      status !== undefined && status >= 400 && status < 500 && status !== 429 && status !== 408;
    const failed = permanent || currentAttempt >= this.maxAttempts;
    const delayMs = failed ? 0 : (retryAfterMs ?? this.calculateBackoff(currentAttempt));
    if (failed) {
      await this.shipments.recordFailure(purchaseId, currentAttempt, errorCode, errorMsg);
    } else {
      await this.shipments.scheduleRetry(purchaseId, currentAttempt, errorCode, errorMsg, delayMs);
    }

    if (status === undefined) {
      this.log({
        severity: 'error',
        action: 'shipment_error',
        purchaseId,
        currentAttempt,
        errorCode,
        errorMsg,
      });
    } else {
      this.log({
        severity: failed ? 'error' : 'warn',
        action: failed ? 'shipment_failed' : 'shipment_retry_scheduled',
        purchaseId,
        currentAttempt,
        status,
        reason: errorMsg,
        ...(failed ? {} : { retryInMs: delayMs }),
      });
    }
  }
  /**
   * Exponential backoff with jitter: min(max, base * 2^(attempt-1)) + random jitter
   */
  private calculateBackoff(attempt: number): number {
    const exp = Math.min(this.backoffMaxMs, this.backoffBaseMs * Math.pow(2, Math.max(0, attempt - 1)));
    const jitter = Math.floor(Math.random() * (this.backoffBaseMs / 2));
    return Math.min(this.backoffMaxMs, exp + jitter);
  }

  /**
   * Reconcile delivery status for shipments that have provider_shipment_id.
   * Can also be called directly by tests.
   */
  public async syncDeliveryStatus(purchaseId?: string): Promise<number> {
    if (this.isSyncingStatus) return 0;
    this.isSyncingStatus = true;

    try {
      let updatedCount = 0;
      const items = await this.shipments.pendingDeliveries(purchaseId);
      for (const item of items) {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), this.requestTimeoutMs);
        try {
          const res = await fetch(`${this.baseUrl}/v1/shipments/${item.provider_shipment_id}`, {
            signal: controller.signal,
          });
          clearTimeout(timeout);
          if (res.ok) {
            const data = (await res.json()) as { status: string };
            if (data.status && data.status !== item.delivery_status) {
              await this.shipments.recordDelivery(item, data.status);
              updatedCount += 1;
              this.log({
                action: 'delivery_status_synced',
                purchaseId: item.purchase_id,
                oldStatus: item.delivery_status,
                newStatus: data.status,
              });
              continue;
            }
          }
        } catch (err: any) {
          clearTimeout(timeout);
          // Provider outage leaves last known delivery status intact
          this.log({
            severity: 'warn',
            action: 'sync_error',
            providerShipmentId: item.provider_shipment_id,
            error: err?.message,
          });
        }
        // Checked but unchanged (or unreachable): move it to the back of the line. Without this the same
        // first `batchSize` shipments are polled on every tick and the ones behind them are never synced.
        await this.shipments.deferCheck(item.purchase_id);
      }

      return updatedCount;
    } catch (err: any) {
      this.log({ severity: 'error', action: 'syncDeliveryStatus', error: err?.message });
      return 0;
    } finally {
      this.isSyncingStatus = false;
    }
  }

  public async close(): Promise<void> {
    await this.stop();
  }
}
