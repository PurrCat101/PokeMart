import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { promisify } from 'node:util';
import amqp from 'amqplib';
import { expect } from '@playwright/test';
import { RowDataPacket } from 'mysql2';
import { testConfig } from '../../index';
import { MySQLConnection } from '../models/MySQL/MySQLConnection';

// Helpers for the notification lab (specs/13-notifications.md). Everything the tests need from RabbitMQ, the containers
// and the database goes through here, so the spec files read as scenarios.

const run = promisify(execFile);
const EXCHANGE = 'pokemart.events';
export const INBOX_QUEUE = 'notifications.inbox';
export const DLQ = 'notifications.dlq';
export const NOTIFICATION_SERVICE_URL = process.env.NOTIFICATION_SERVICE_BASE_URL ?? 'http://localhost:4006';

export type LabEventType =
  | 'order.placed'
  | 'shipment.label_created'
  | 'shipment.delivered'
  | 'shipment.failed'
  | 'topup.completed'
  | 'topup.failed';

export interface LabEnvelope {
  eventId: string;
  type: LabEventType;
  schemaVersion: 1;
  occurredAt: string;
  userId: string;
  data: Record<string, unknown>;
}

/** An event shaped like the ones the outbox writes. `occurredAt` decides the TTL, so tests set it explicitly. */
export function makeEnvelope(
  type: LabEventType,
  data: Record<string, unknown>,
  occurredAt = new Date(),
  userId = testConfig.environments.real.userId,
): LabEnvelope {
  return { eventId: randomUUID(), type, schemaVersion: 1, occurredAt: occurredAt.toISOString(), userId, data };
}

export function newOrderData(): Record<string, unknown> {
  return { checkoutId: randomUUID(), lineCount: 1, totalPrice: 300 };
}

const amqpUrl = (): string => {
  const user = process.env.RABBITMQ_MANAGEMENT_USER ?? 'guest';
  const password = process.env.RABBITMQ_MANAGEMENT_PASSWORD ?? 'guest';
  return `amqp://${user}:${password}@localhost:${process.env.RABBITMQ_HOST_PORT ?? 5672}`;
};

/** Publishes straight to the exchange, the way a producer would. Used for duplicates and poison, which the outbox never writes. */
export async function publish(envelope: LabEnvelope): Promise<void> {
  await publishRaw(envelope.type, Buffer.from(JSON.stringify(envelope)), envelope.eventId);
}

export async function publishRaw(routingKey: string, body: Buffer | string, messageId?: string): Promise<void> {
  const connection = await amqp.connect(amqpUrl());
  try {
    const channel = await connection.createConfirmChannel();
    channel.publish(EXCHANGE, routingKey, Buffer.isBuffer(body) ? body : Buffer.from(body), {
      persistent: true,
      contentType: 'application/json',
      messageId,
    });
    await channel.waitForConfirms();
  } finally {
    await connection.close();
  }
}

/** Ready messages in a queue, read live from the broker. */
export async function queueMessages(queue: string): Promise<number> {
  const connection = await amqp.connect(amqpUrl());
  try {
    const channel = await connection.createChannel();
    const info = await channel.checkQueue(queue);
    return info.messageCount;
  } finally {
    await connection.close();
  }
}

export async function purgeQueue(queue: string): Promise<void> {
  const connection = await amqp.connect(amqpUrl());
  try {
    const channel = await connection.createChannel();
    await channel.purgeQueue(queue);
  } finally {
    await connection.close();
  }
}

/** Starts, stops or kills one compose service's container. Found by compose label, so it works with any engine that sets that label. */
export async function containerAction(
  service: 'notification-service' | 'rabbitmq' | 'pokemart-api',
  action: 'start' | 'stop' | 'kill',
): Promise<void> {
  const engine = testConfig.containerEngine;
  const project = process.env.COMPOSE_PROJECT_NAME ?? 'pokemart';
  const { stdout } = await run(engine, [
    'ps',
    '-a',
    '--filter',
    `label=com.docker.compose.service=${service}`,
    '--filter',
    `label=com.docker.compose.project=${project}`,
    '--format',
    '{{.ID}}',
  ]);
  const id = stdout.trim().split(/\r?\n/)[0];
  if (!id) throw new Error(`No container found for compose service "${service}" with ${engine}`);
  await run(engine, [action, id]);
}

export async function waitForNotificationService(): Promise<void> {
  await expect
    .poll(
      async () => {
        try {
          const response = await fetch(`${NOTIFICATION_SERVICE_URL}/ready`);
          return response.status;
        } catch {
          return 0;
        }
      },
      { timeout: 90_000, intervals: [1000] },
    )
    .toBe(200);
}

export async function waitForRabbitMq(): Promise<void> {
  await expect
    .poll(
      async () => {
        try {
          const connection = await amqp.connect(amqpUrl());
          await connection.close();
          return true;
        } catch {
          return false;
        }
      },
      { timeout: 90_000, intervals: [1000] },
    )
    .toBe(true);
}

// ---- database ----

const toMySql = (date: Date) => date.toISOString().replace('T', ' ').replace('Z', '');

/** Writes an outbox row the way pokemart-api does. Used where a test needs several events for one purchase at once. */
export async function insertOutboxEvent(
  database: MySQLConnection,
  envelope: LabEnvelope,
  referenceId: string,
): Promise<void> {
  await database.query(
    'INSERT INTO outbox_events (event_id, type, user_id, reference_id, payload_json, occurred_at) VALUES (?, ?, ?, ?, ?, ?)',
    [
      envelope.eventId,
      envelope.type,
      envelope.userId,
      referenceId,
      JSON.stringify(envelope),
      toMySql(new Date(envelope.occurredAt)),
    ],
  );
}

/** The eventId of the outbox row a checkout or purchase wrote. Waits for it, since the API writes it in the same request. */
export async function outboxEventId(
  database: MySQLConnection,
  referenceId: string,
  type: LabEventType,
): Promise<string> {
  let found = '';
  await expect
    .poll(
      async () => {
        const [rows] = await database.query<RowDataPacket[]>(
          'SELECT event_id FROM outbox_events WHERE reference_id=? AND type=?',
          [referenceId, type],
        );
        found = rows.length ? String(rows[0].event_id) : '';
        return found;
      },
      { timeout: 15_000 },
    )
    .not.toBe('');
  return found;
}

export async function publishedAt(database: MySQLConnection, eventId: string): Promise<Date | null> {
  const [rows] = await database.query<RowDataPacket[]>('SELECT published_at FROM outbox_events WHERE event_id=?', [
    eventId,
  ]);
  return rows.length && rows[0].published_at ? new Date(rows[0].published_at) : null;
}

/**
 * Puts a published row back to unpublished: what the outbox looks like when the relay dies after the broker confirmed
 * but before it saved `published_at`. The relay then publishes the same event again.
 */
export async function markUnpublished(database: MySQLConnection, eventId: string): Promise<void> {
  await database.query('UPDATE outbox_events SET published_at=NULL WHERE event_id=?', [eventId]);
}

export async function unpublishedCount(database: MySQLConnection): Promise<number> {
  const [rows] = await database.query<RowDataPacket[]>(
    'SELECT COUNT(*) AS count FROM outbox_events WHERE published_at IS NULL',
  );
  return Number(rows[0].count);
}

/** Inbox rows for one event. Hardened: 1. Naive can write more, which is the point of NOI-003. */
export async function inboxRowCount(database: MySQLConnection, eventId: string): Promise<number> {
  const [rows] = await database.query<RowDataPacket[]>('SELECT COUNT(*) AS count FROM notifications WHERE event_id=?', [
    eventId,
  ]);
  return Number(rows[0].count);
}

/**
 * Empties one user's inbox (and the delivery attempts) so a test starts from a known count. Earlier runs leave
 * entries behind, and the bell's unread badge counts all of them.
 */
export async function resetInbox(database: MySQLConnection, userId: string): Promise<void> {
  await database.query(
    'DELETE a FROM notification_attempts a JOIN notifications n ON n.event_id = a.event_id WHERE n.user_id=?',
    [userId],
  );
  await database.query('DELETE FROM notifications WHERE user_id=?', [userId]);
}

/** Writes `count` unread single-event inbox rows, newest last, so a test can fill a page boundary without purchases. */
export async function seedInbox(database: MySQLConnection, userId: string, count: number): Promise<void> {
  const start = Date.now() - count * 1000;
  for (let index = 0; index < count; index += 1) {
    await database.query(
      'INSERT INTO notifications (id, user_id, event_id, type, reference_id, title, body, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [
        randomUUID(),
        userId,
        randomUUID(),
        'topup.completed',
        randomUUID(),
        'Top-up completed',
        `Seeded entry ${index + 1}`,
        toMySql(new Date(start + index * 1000)),
      ],
    );
  }
}

export async function attemptOutcomes(database: MySQLConnection, eventId: string): Promise<string[]> {
  const [rows] = await database.query<RowDataPacket[]>(
    'SELECT outcome FROM notification_attempts WHERE event_id=? ORDER BY id',
    [eventId],
  );
  return rows.map((row) => String(row.outcome));
}

/**
 * Waits until the consumer has tried to send one of these events and the provider refused it (mode `down`). This is the
 * proof that the consumer holds that event now. The provider's `received` counter cannot say which event it counted.
 */
export async function waitForRefusedSend(database: MySQLConnection, ...eventIds: string[]): Promise<void> {
  await expect
    .poll(async () => (await Promise.all(eventIds.map((id) => attemptOutcomes(database, id)))).flat(), {
      timeout: 30_000,
    })
    .toContain('UNAVAILABLE');
}

/**
 * Waits until everything published before this call has been handled. The outbox relay publishes first, and the
 * consumer handles one message at a time in order, so a sentinel event handled at the end means all earlier ones are
 * done. Needs the provider up.
 */
export async function waitUntilQuiet(
  database: MySQLConnection,
  provider: { acceptedFor(eventId: string): Promise<number> },
): Promise<void> {
  await expect.poll(() => unpublishedCount(database), { timeout: 30_000 }).toBe(0);
  const sentinel = makeEnvelope('topup.completed', { topUpId: randomUUID(), amountBaht: 0 });
  await publish(sentinel);
  await expect.poll(() => inboxRowCount(database, sentinel.eventId), { timeout: 60_000 }).toBe(1);
  await expect.poll(() => provider.acceptedFor(sentinel.eventId), { timeout: 60_000 }).toBe(1);
}
