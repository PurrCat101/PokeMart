import { RowDataPacket } from 'mysql2/promise';
import { config } from './config.js';
import { assertTopology, closed, keepConnected, sleep } from './rabbit.js';
import { pool } from './store.js';
import { log } from './log.js';

// Transactional outbox relay (specs/13-notifications.md, sections 3 and 5). It publishes unpublished rows with publisher
// confirms and only then sets published_at. A crash between the confirm and the update publishes again, which is fine:
// the consumer dedupes by eventId.
export function runRelay(): Promise<never> {
  return keepConnected('relay', async (connection) => {
    const channel = await connection.createConfirmChannel();
    await assertTopology(channel);
    const done = closed(connection).then(() => true);
    let stop = false;
    void done.then(() => { stop = true; });
    while (!stop) {
      const [rows] = await pool.query<RowDataPacket[]>(
        'SELECT event_id, type, payload_json FROM outbox_events WHERE published_at IS NULL ORDER BY created_at, event_id LIMIT 100',
      );
      if (rows.length) {
        for (const row of rows) {
          const payload = typeof row.payload_json === 'string' ? row.payload_json : JSON.stringify(row.payload_json);
          channel.publish(config.exchange, String(row.type), Buffer.from(payload), {
            persistent: true,
            contentType: 'application/json',
            messageId: String(row.event_id),
          });
        }
        await channel.waitForConfirms();
        const ids = rows.map((row) => String(row.event_id));
        await pool.query('UPDATE outbox_events SET published_at=NOW(3) WHERE event_id IN (?)', [ids]);
        log({ action: 'outbox_published', count: ids.length });
        continue;
      }
      await sleep(config.relayIntervalMs);
    }
  });
}
