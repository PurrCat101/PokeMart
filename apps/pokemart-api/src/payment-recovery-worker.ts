import { finalizeTopUp } from './payments.js';
import { parsePaymentIntent } from './wallet-types.js';
import mysql, { Pool, ResultSetHeader, RowDataPacket } from 'mysql2/promise';

// Leave live requests alone well beyond the provider's three-second timeout.
const due = `next_attempt_at <= NOW(3) AND attempt_count < ?
  AND (claimed_until IS NULL OR claimed_until <= NOW(3))
  AND (status='UNKNOWN' OR (status='PENDING' AND created_at <= NOW(3) - INTERVAL 60 SECOND))`;

export class PaymentRecoveryWorker {
  private timer: NodeJS.Timeout | undefined;
  private active?: Promise<void>;

  constructor(
    private readonly pool: Pool = mysql.createPool({
      host: process.env.MYSQL_HOST ?? 'localhost',
      port: Number(process.env.MYSQL_PORT ?? 3306),
      user: process.env.MYSQL_USER ?? 'pokemart_user',
      password: process.env.MYSQL_PASSWORD ?? 'change_me_for_local_development',
      database: process.env.MYSQL_DATABASE ?? 'pokemart_lab',
      connectionLimit: 3,
      timezone: 'Z',
    }),
    private readonly baseUrl = (process.env.PAYMENT_BASE_URL ?? 'http://localhost:4004').replace(/\/$/, ''),
    private readonly maxAttempts = Number(process.env.PAYMENT_MAX_ATTEMPTS ?? 10),
  ) {}

  async start() {
    await this.sweep();
    this.timer = setInterval(() => void this.sweep(), Number(process.env.PAYMENT_POLL_INTERVAL_MS ?? 60000));
  }

  async stop() {
    if (this.timer) clearInterval(this.timer);
    await this.active;
    await this.pool.end();
  }

  sweep() {
    return (this.active ??= this.runBatch().finally(() => {
      this.active = undefined;
    }));
  }

  private async runBatch() {
    try {
      const [rows] = await this.pool.query<RowDataPacket[]>(
        `SELECT top_up_id FROM top_ups WHERE ${due} ORDER BY next_attempt_at, created_at LIMIT 10`,
        [this.maxAttempts],
      );
      for (const row of rows) await this.recoverDue(row.top_up_id);
    } catch (error) {
      console.error(
        JSON.stringify({
          service: 'payment-recovery-worker',
          action: 'sweep_failed',
          reason: error instanceof Error ? error.message : 'unknown',
        }),
      );
    }
  }

  async recoverDue(id: string) {
    // Recheck eligibility atomically. Never hold a database lock during HTTP.
    const [claim] = await this.pool.execute<ResultSetHeader>(
      `UPDATE top_ups SET status='UNKNOWN', claimed_until=NOW(3) + INTERVAL 30 SECOND
       WHERE top_up_id=? AND ${due}`,
      [id, this.maxAttempts],
    );
    if (claim.affectedRows) await this.recover(id);
  }

  private async recover(id: string) {
    const providerId = 'pi_' + id.replaceAll('-', '');
    const response = await fetch(this.baseUrl + '/v1/payment_intents/' + providerId, {
      signal: AbortSignal.timeout(3000),
    }).catch(() => undefined);
    const payload = response?.ok
      ? parsePaymentIntent(await response.json().catch(() => undefined))
      : undefined;
    if (payload?.status === 'succeeded') {
      await finalizeTopUp(this.pool, id, 'COMPLETED', providerId);
    } else if (response?.status === 404 || payload?.status === 'canceled') {
      await finalizeTopUp(this.pool, id, 'FAILED', undefined, 'provider_not_succeeded');
    } else {
      // MySQL evaluates single-table assignments left to right. Use the pre-increment count.
      await this.pool.execute(
        `UPDATE top_ups SET next_attempt_at=TIMESTAMPADD(SECOND, LEAST(3600, 60 * POW(2, attempt_count)), NOW(3)),
           attempt_count=attempt_count+1, claimed_until=NULL, last_error_code='provider_unavailable'
         WHERE top_up_id=? AND status='UNKNOWN'`,
        [id],
      );
    }
  }
}
