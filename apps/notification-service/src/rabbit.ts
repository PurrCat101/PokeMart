import amqp, { Channel, ChannelModel } from 'amqplib';
import { config } from './config.js';
import { log } from './log.js';

export const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

// Idempotent: every process asserts the same topology when it connects, so startup order does not matter.
export async function assertTopology(channel: Channel): Promise<void> {
  await channel.assertExchange(config.exchange, 'topic', { durable: true });
  await channel.assertExchange(config.dlx, 'fanout', { durable: true });
  await channel.assertQueue(config.dlq, { durable: true });
  await channel.bindQueue(config.dlq, config.dlx, '');
  await channel.assertQueue(config.inboxQueue, { durable: true, arguments: { 'x-dead-letter-exchange': config.dlx } });
  await channel.bindQueue(config.inboxQueue, config.exchange, '#');
}

// Keeps one connection alive for `work`. When the broker is down or the connection drops, it waits and tries again.
// Events keep waiting in MySQL (outbox) or in the queue (durable), so nothing is lost while the broker is away.
export async function keepConnected(name: string, work: (connection: ChannelModel) => Promise<void>): Promise<never> {
  for (;;) {
    let connection: ChannelModel | undefined;
    try {
      connection = await amqp.connect(config.rabbitUrl);
      const current = connection;
      current.on('error', (error: Error) => log({ severity: 'warn', action: 'rabbit_connection_error', component: name, error: error.message }));
      log({ action: 'rabbit_connected', component: name });
      await work(current);
      log({ severity: 'warn', action: 'rabbit_work_ended', component: name });
    } catch (error: any) {
      log({ severity: 'warn', action: 'rabbit_unavailable', component: name, error: error?.message ?? String(error) });
    }
    try { await connection?.close(); } catch { /* already closed */ }
    await sleep(1000);
  }
}

export function closed(connection: ChannelModel): Promise<void> {
  return new Promise((resolve) => connection.once('close', () => resolve()));
}
