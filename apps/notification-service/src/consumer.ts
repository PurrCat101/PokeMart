import crypto from 'node:crypto';
import { Channel, ChannelModel, ConsumeMessage } from 'amqplib';
import { config } from './config.js';
import { Envelope, parseEnvelope, PoisonMessage } from './envelope.js';
import { log } from './log.js';
import * as metrics from './metrics.js';
import { sendToProvider } from './provider.js';
import { Breaker, TokenBucket, backoffMs, sleep } from './resilience.js';
import { assertTopology, closed } from './rabbit.js';
import * as store from './store.js';

// The inbox consumer. Two bodies, one per mode (specs/13-notifications.md, section 7). Everything else is shared.
//   naive:    ack on receipt, no dedupe, no key, retry at once forever, no TTL, no coalescing, no limit, no breaker.
//   hardened: ack after the outcome is recorded, dedupe by eventId, Idempotency-Key = eventId, bounded retries with
//             backoff, token bucket, circuit breaker that stops consuming while open, TTL, coalescing, DLQ for poison.
// Messages are handled one at a time (serial chain) so a duplicate can never race its first copy.
export class Consumer {
  private channel?: Channel;
  private consumerTag?: string;
  private chain: Promise<void> = Promise.resolve();
  private readonly breaker = new Breaker();
  private readonly bucket = new TokenBucket();
  private readonly poisonCounts = new Map<string, number>();
  private consuming = false;

  get ready(): boolean { return this.consuming; }
  get breakerState(): string { return this.breaker.state; }

  async run(connection: ChannelModel): Promise<void> {
    const channel = await connection.createChannel();
    await assertTopology(channel);
    await channel.prefetch(config.prefetch);
    this.channel = channel;
    await this.resume();
    await closed(connection);
    this.channel = undefined;
    this.consumerTag = undefined;
    this.consuming = false;
  }

  private async resume(): Promise<void> {
    if (!this.channel || this.consumerTag) return;
    const reply = await this.channel.consume(config.inboxQueue, (message) => {
      if (message) this.chain = this.chain.then(() => this.handle(message)).catch((error) => log({ severity: 'error', action: 'handle_failed', error: String(error?.message ?? error) }));
    }, { noAck: false });
    this.consumerTag = reply.consumerTag;
    this.consuming = true;
  }

  private async pause(): Promise<void> {
    const tag = this.consumerTag;
    this.consumerTag = undefined;
    this.consuming = false;
    if (this.channel && tag) await this.channel.cancel(tag).catch(() => undefined);
  }

  private async openBreaker(): Promise<void> {
    await this.pause();
    log({ severity: 'warn', action: 'breaker_open', cooldownMs: config.breakerCooldownMs });
    setTimeout(() => {
      this.breaker.state = 'halfopen';
      log({ action: 'breaker_halfopen' });
      void this.resume().catch(() => undefined);
    }, config.breakerCooldownMs);
  }

  private handle(message: ConsumeMessage): Promise<void> {
    return config.mode === 'naive' ? this.handleNaive(message) : this.handleHardened(message);
  }

  private ack(message: ConsumeMessage): void { this.channel?.ack(message); }
  private requeue(message: ConsumeMessage): void { this.channel?.nack(message, false, true); }

  // Only a message that cannot be parsed, or that the provider refuses for good, is dead-lettered. The reason goes in a header.
  private async deadLetter(message: ConsumeMessage, reason: string): Promise<void> {
    if (!this.channel) return;
    this.channel.publish(config.dlx, '', message.content, { persistent: true, headers: { 'x-reason': reason }, contentType: 'application/json' });
    this.ack(message);
    metrics.deadLettered.inc({ reason: reason.split(':')[0] });
    log({ severity: 'warn', action: 'dead_lettered', reason });
  }

  private async handleHardened(message: ConsumeMessage): Promise<void> {
    let envelope: Envelope;
    try {
      envelope = parseEnvelope(message.content);
    } catch (error) {
      // Poison: the same bytes fail every time, so count attempts per content and dead-letter after maxAttempts.
      const key = crypto.createHash('sha256').update(message.content).digest('hex');
      const count = (this.poisonCounts.get(key) ?? 0) + 1;
      if (count >= config.maxAttempts) {
        this.poisonCounts.delete(key);
        await this.deadLetter(message, `POISON: ${error instanceof PoisonMessage ? error.message : 'unparseable'}`);
        return;
      }
      this.poisonCounts.set(key, count);
      this.requeue(message);
      return;
    }

    if (await store.isProcessed(envelope.eventId)) {
      this.ack(message);
      return;
    }
    // The inbox row is written first, with an id derived from the eventId, so a redelivery cannot add a second one.
    await store.writeInbox(envelope, store.inboxIdFor(envelope.eventId), true);

    for (let attempt = 1; ; attempt += 1) {
      if (Date.now() - envelope.occurredAt.getTime() > config.ttlMsByType[envelope.type]) {
        await store.recordAttempt(envelope.eventId, attempt, 'EXPIRED');
        await store.markProcessed(envelope.eventId);
        metrics.expired.inc();
        metrics.providerAttempts.inc({ mode: 'hardened', outcome: 'EXPIRED' });
        this.ack(message);
        return;
      }
      if (await store.isSuperseded(envelope.type, envelope.referenceId, envelope.occurredAt)) {
        await store.recordAttempt(envelope.eventId, attempt, 'COALESCED');
        await store.markProcessed(envelope.eventId);
        metrics.coalesced.inc();
        this.ack(message);
        return;
      }
      if (this.breaker.state === 'open') {
        this.requeue(message);
        return;
      }

      await this.bucket.take();
      const result = await sendToProvider(envelope, envelope.eventId);
      await store.recordAttempt(envelope.eventId, attempt, result.kind);
      metrics.providerAttempts.inc({ mode: 'hardened', outcome: result.kind });

      if (result.kind === 'ACCEPTED') {
        this.breaker.success();
        await store.markProcessed(envelope.eventId);
        this.ack(message);
        return;
      }
      if (result.kind === 'REJECTED') {
        await store.markProcessed(envelope.eventId);
        await this.deadLetter(message, 'REJECTED: provider refused the message');
        return;
      }
      if (result.kind === 'RATE_LIMITED') {
        if (attempt >= config.maxAttempts) {
          this.requeue(message);
          return;
        }
        await sleep(result.retryAfterMs ?? 1000);
        continue;
      }
      // TIMEOUT or UNAVAILABLE: the provider may or may not have the message. The same key makes the retry safe.
      if (this.breaker.failure()) {
        await this.openBreaker();
        this.requeue(message);
        return;
      }
      if (attempt >= config.maxAttempts) {
        this.requeue(message);
        return;
      }
      await sleep(backoffMs(attempt));
    }
  }

  private async handleNaive(message: ConsumeMessage): Promise<void> {
    let envelope: Envelope;
    try {
      envelope = parseEnvelope(message.content);
    } catch {
      // Naive: a message that cannot be parsed goes straight back. It is never dead-lettered, so it blocks the queue.
      this.requeue(message);
      return;
    }
    // Ack on receipt: if the process dies from here on, the event is gone from the broker (FM-3 in the spec).
    this.ack(message);
    await store.writeInbox(envelope, crypto.randomUUID(), false);
    for (let attempt = 1; ; attempt += 1) {
      const result = await sendToProvider(envelope, null);
      await store.recordAttempt(envelope.eventId, attempt, result.kind);
      metrics.providerAttempts.inc({ mode: 'naive', outcome: result.kind });
      if (result.kind === 'ACCEPTED') return;
    }
  }
}
