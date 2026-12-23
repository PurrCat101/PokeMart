import type { ShipmentItem } from './shipping-provider.js';
import type { Pool, RowDataPacket } from 'mysql2/promise';
import { registerDelivery } from './receipts.js';
import { appendShipmentEvent } from './outbox.js';

// A shipment status change and its outbox event commit together, or neither does (specs/13-notifications.md, section 3).
type ShipmentEvent = {
  purchaseId: string;
  type: 'shipment.label_created' | 'shipment.delivered' | 'shipment.failed';
  data: Record<string, unknown>;
};

// Failures caused by the provider or the network, not by the request itself. A shipment that ran out of
// attempts because of one of these is revived automatically once the provider answers again.
// Other 4xx responses mean the request is wrong, so retrying the same payload would never help.
const TRANSIENT_FAILURE_SQL = `(last_error_code IN ('TIMEOUT', 'NETWORK_ERROR', 'HTTP_429', 'HTTP_408') OR last_error_code REGEXP '^HTTP_5[0-9][0-9]$')`;

export class ShipmentRepository {
  constructor(
    private readonly pool: Pool,
    private readonly batchSize: number,
    private readonly workerLeaseSeconds: number,
  ) {}
  async requeueFailedShipments(limit: number, attemptCount: number, cooldownMs: number): Promise<string[]> {
    const conn = await this.pool.getConnection();
    try {
      await conn.beginTransaction();
      const [rows] = await conn.query<RowDataPacket[]>(
        `SELECT purchase_id
         FROM shipments
         WHERE processing_status = 'FAILED'
           AND provider_shipment_id IS NULL
           AND ${TRANSIENT_FAILURE_SQL}
           AND updated_at <= DATE_SUB(NOW(3), INTERVAL ? MICROSECOND)
         ORDER BY updated_at ASC
         LIMIT ?
         FOR UPDATE SKIP LOCKED`,
        [cooldownMs * 1000, limit],
      );
      const purchaseIds = (rows as Array<{ purchase_id: string }>).map((r) => r.purchase_id);
      if (purchaseIds.length > 0) {
        const placeholders = purchaseIds.map(() => '?').join(',');
        await conn.query(
          `UPDATE shipments
           SET processing_status = 'RETRY_WAIT',
               attempt_count = ?,
               next_attempt_at = NOW(3),
               claimed_until = NULL,
               updated_at = NOW(3)
           WHERE purchase_id IN (${placeholders})`,
          [attemptCount, ...purchaseIds],
        );
      }
      await conn.commit();
      return purchaseIds;
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
  }

  async countLabelled(purchaseIds: string[]): Promise<number> {
    if (!purchaseIds.length) return 0;
    const placeholders = purchaseIds.map(() => '?').join(',');
    const [rows] = await this.pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS total FROM shipments WHERE processing_status = 'LABEL_CREATED' AND purchase_id IN (${placeholders})`,
      purchaseIds,
    );
    return Number((rows[0] as { total: number }).total);
  }
  /**
   * Short transaction to lease eligible rows.
   */
  async claimDueShipments(): Promise<string[]> {
    const conn = await this.pool.getConnection();
    try {
      await conn.beginTransaction();

      // Eligible:
      // 1) (status = PENDING or RETRY_WAIT or UNKNOWN) and next_attempt_at <= NOW(3) and (claimed_until IS NULL or claimed_until < NOW(3))
      // 2) or (status = PROCESSING and claimed_until < NOW(3)) -> crash recovery
      const [rows] = await conn.query<RowDataPacket[]>(
        `SELECT purchase_id
         FROM shipments
         WHERE (
           (processing_status IN ('PENDING', 'RETRY_WAIT', 'UNKNOWN') AND next_attempt_at <= NOW(3) AND (claimed_until IS NULL OR claimed_until < NOW(3)))
           OR (processing_status = 'PROCESSING' AND claimed_until < NOW(3))
         )
         ORDER BY next_attempt_at ASC, created_at ASC
         LIMIT ?
         FOR UPDATE SKIP LOCKED`,
        [this.batchSize],
      );

      const purchaseIds = (rows as Array<{ purchase_id: string }>).map((r) => r.purchase_id);
      if (purchaseIds.length > 0) {
        // Lease them
        const placeholders = purchaseIds.map(() => '?').join(',');
        await conn.query(
          `UPDATE shipments
           SET processing_status = 'PROCESSING',
               claimed_until = DATE_ADD(NOW(3), INTERVAL ? SECOND),
               updated_at = NOW(3)
           WHERE purchase_id IN (${placeholders})`,
          [this.workerLeaseSeconds, ...purchaseIds],
        );
      }

      await conn.commit();
      return purchaseIds;
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
  }

  async findForLabel(purchaseId: string) {
    // One order holds either a Pokémon or an item; exactly one of the two LEFT JOINs matches.
    const [rows] = await this.pool.query<(RowDataPacket & ShipmentItem & { attempt_count: number })[]>(
      `SELECT s.attempt_count, p.kind, COALESCE(p.pokemon_source_id, p.item_source_id) AS productId,
              COALESCE(pr.name, ir.name) AS productName, p.quantity, u.display_name AS userName
       FROM shipments s
       JOIN purchases p ON p.id = s.purchase_id
       LEFT JOIN pokemon_reference pr ON pr.source_id = p.pokemon_source_id
       LEFT JOIN item_reference ir ON ir.source_id = p.item_source_id
       JOIN users u ON u.user_id = p.user_id
       WHERE s.purchase_id = ?`,
      [purchaseId],
    );

    return rows[0];
  }
  async recordLabel(
    purchaseId: string,
    currentAttempt: number,
    data: { providerShipmentId: string; trackingNumber: string },
  ) {
    await this.updateShipment(
      `UPDATE shipments
           SET processing_status = 'LABEL_CREATED',
               delivery_status = 'LABEL_CREATED',
               provider_shipment_id = ?,
               tracking_number = ?,
               attempt_count = ?,
               claimed_until = NULL,
               last_error_code = NULL,
               last_error_message = NULL,
               updated_at = NOW(3)
           WHERE purchase_id = ?`,
      [data.providerShipmentId, data.trackingNumber, currentAttempt, purchaseId],
      { purchaseId, type: 'shipment.label_created', data: { trackingNumber: data.trackingNumber } },
    );
  }
  async recordFailure(purchaseId: string, currentAttempt: number, errorCode: string, errorMsg: string) {
    await this.updateShipment(
      `UPDATE shipments
           SET processing_status = 'FAILED',
               attempt_count = ?,
               claimed_until = NULL,
               last_error_code = ?,
               last_error_message = ?,
               updated_at = NOW(3)
           WHERE purchase_id = ?`,
      [currentAttempt, errorCode, errorMsg, purchaseId],
      { purchaseId, type: 'shipment.failed', data: { reason: errorCode } },
    );
  }
  async scheduleRetry(
    purchaseId: string,
    currentAttempt: number,
    errorCode: string,
    errorMsg: string,
    delayMs: number,
  ) {
    const statusToSet = errorCode === 'TIMEOUT' ? 'UNKNOWN' : 'RETRY_WAIT';
    await this.pool.query(
      `UPDATE shipments
           SET processing_status = ?,
               attempt_count = ?,
               next_attempt_at = DATE_ADD(NOW(3), INTERVAL ? MICROSECOND),
               claimed_until = NULL,
               last_error_code = ?,
               last_error_message = ?,
               updated_at = NOW(3)
           WHERE purchase_id = ?`,
      [statusToSet, currentAttempt, delayMs * 1000, errorCode, errorMsg, purchaseId],
    );
  }
  async pendingDeliveries(purchaseId?: string) {
    // Find shipments where provider_shipment_id is present and delivery_status is not terminal (DELIVERED or DELIVERY_FAILED)
    const [rows] = await this.pool.query<RowDataPacket[]>(
      `SELECT purchase_id, provider_shipment_id, delivery_status
         FROM shipments
         WHERE provider_shipment_id IS NOT NULL
           AND delivery_status NOT IN ('DELIVERED', 'DELIVERY_FAILED','REFUSED')
           ${purchaseId === undefined ? '' : 'AND purchase_id = ?'}
         ORDER BY updated_at ASC
         LIMIT ?`,
      purchaseId === undefined ? [this.batchSize] : [purchaseId, this.batchSize],
    );

    const items = rows as Array<{
      purchase_id: string;
      provider_shipment_id: string;
      delivery_status: string;
    }>;

    return items;
  }
  async recordDelivery(item: { purchase_id: string; delivery_status: string }, status: string) {
    const terminal =
      status === 'DELIVERED'
        ? 'shipment.delivered'
        : ['REFUSED', 'DELIVERY_FAILED'].includes(status)
          ? 'shipment.failed'
          : null;
    await this.updateShipment(
      `UPDATE shipments
                 SET delivery_status = ?, updated_at = NOW(3)
                 WHERE purchase_id = ? AND delivery_status = ?`,
      [status, item.purchase_id, item.delivery_status],
      terminal
        ? { purchaseId: item.purchase_id, type: terminal, data: { deliveryStatus: status } }
        : undefined,
    );
  }
  async deferCheck(purchaseId: string) {
    await this.pool.query('UPDATE shipments SET updated_at = NOW(3) WHERE purchase_id = ?', [purchaseId]);
  }
  private async updateShipment(sql: string, params: unknown[], event?: ShipmentEvent): Promise<void> {
    const connection = await this.pool.getConnection();
    try {
      await connection.beginTransaction();
      const [result] = await connection.query(sql, params);
      if ('affectedRows' in result && !result.affectedRows) {
        await connection.commit();
        return;
      }
      if (event && event.data.deliveryStatus)
        await registerDelivery(connection, event.purchaseId, String(event.data.deliveryStatus));
      if (event) await appendShipmentEvent(connection, event.purchaseId, event.type, event.data);
      await connection.commit();
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  }
}
