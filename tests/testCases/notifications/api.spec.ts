import { randomUUID } from 'node:crypto';
import { expect, test } from '../../support/fixtures/notificationFixtures';
import { body, closeBag, newCheckoutId, openBag } from '../../support/utils/checkoutBag';
import * as lab from '../../support/utils/notificationLab';

// Notification lab (specs/13-notifications.md, section 14, table in section 14). Every test runs in both modes.
// In `hardened` they all pass. In `naive` the tests of NOI-002 to NOI-008 and NOI-013 must FAIL: that is the lab. The provider
// mock counts what was really sent, so the assertions never trust the API's answer.
//
// Timing: the lab TTL is 10 seconds (docker-compose.yml), so every test that must not expire finishes well inside it.

test.describe('NOI: notification lab (outbox, inbox, provider)', () => {
  // Several scenarios wait out the 10-second TTL or a broker restart, so they need more than the project's 15 seconds.
  test.setTimeout(120_000);

  test('NOI-001 a checkout gives one inbox entry and one provider send', async ({
    bffRequest,
    testEnvironment,
    database,
    provider,
  }) => {
    const bag = await openBag(testEnvironment);
    try {
      const checkoutId = newCheckoutId(bag);
      const response = await bffRequest.post('/api/checkouts', { data: body(bag, checkoutId) });
      expect(response.status()).toBe(201);

      const eventId = await lab.outboxEventId(database, checkoutId, 'order.placed');
      await expect.poll(() => lab.inboxRowCount(database, eventId), { timeout: 30_000 }).toBe(1);
      expect(await provider.acceptedFor(eventId)).toBe(1);

      // The user sees it through the public inbox API, not only in MySQL.
      await expect
        .poll(
          async () => {
            const page = (await (await bffRequest.get('/api/notifications?limit=20')).json()) as {
              items: Array<{ referenceId: string; type: string; readAt: string | null }>;
            };
            return page.items.find((item) => item.referenceId === checkoutId);
          },
          { timeout: 30_000 },
        )
        .toMatchObject({ type: 'order.placed', readAt: null });
    } finally {
      await closeBag(bag);
    }
  });

  test('NOI-002 an ambiguous timeout does not make the user get it twice', async ({
    bffRequest,
    testEnvironment,
    database,
    provider,
  }) => {
    await provider.setMode('ambiguous-timeout');
    const bag = await openBag(testEnvironment);
    try {
      const checkoutId = newCheckoutId(bag);
      expect((await bffRequest.post('/api/checkouts', { data: body(bag, checkoutId) })).status()).toBe(201);
      const eventId = await lab.outboxEventId(database, checkoutId, 'order.placed');

      // The provider has the message but answers late, so the consumer times out and retries at least once.
      await expect.poll(() => provider.requestsFor(eventId), { timeout: 30_000 }).toBeGreaterThanOrEqual(2);
      await provider.setMode('success');

      await expect.poll(() => lab.inboxRowCount(database, eventId), { timeout: 60_000 }).toBe(1);
      const deliveries = (await provider.deliveries()).filter((delivery) => delivery.eventId === eventId);
      expect(deliveries, 'the provider must count one message, however many requests it got').toHaveLength(1);
      expect(deliveries[0].idempotencyKey).toBe(eventId);
    } finally {
      await closeBag(bag);
    }
  });

  test('NOI-003 the same event delivered twice gives one inbox entry', async ({ database, provider }) => {
    const envelope = lab.makeEnvelope('order.placed', lab.newOrderData());
    await lab.publish(envelope);
    await lab.publish(envelope);
    await lab.waitUntilQuiet(database, provider);

    expect(await lab.inboxRowCount(database, envelope.eventId)).toBe(1);
    expect(await provider.acceptedFor(envelope.eventId)).toBe(1);
  });

  test('NOI-004 a consumer killed while sending loses nothing', async ({
    bffRequest,
    testEnvironment,
    database,
    provider,
  }) => {
    await provider.setMode('down');
    const bag = await openBag(testEnvironment);
    try {
      const checkoutId = newCheckoutId(bag);
      expect((await bffRequest.post('/api/checkouts', { data: body(bag, checkoutId) })).status()).toBe(201);
      const eventId = await lab.outboxEventId(database, checkoutId, 'order.placed');
      // The kill must land while the consumer is working on this event, not before the event has reached it.
      await lab.waitForRefusedSend(database, eventId);

      // Kill the process while it still holds the message (not yet recorded as sent), then bring the provider back.
      try {
        await lab.containerAction('notification-service', 'kill');
      } finally {
        await provider.setMode('success');
        await lab.containerAction('notification-service', 'start');
        await lab.waitForNotificationService();
      }

      await expect.poll(() => lab.inboxRowCount(database, eventId), { timeout: 60_000 }).toBe(1);
      await expect.poll(() => provider.acceptedFor(eventId), { timeout: 60_000 }).toBe(1);
    } finally {
      await closeBag(bag);
    }
  });

  test('NOI-005 a backlog drains at the configured rate, not all at once', async ({ database, provider }) => {
    // 12 events, not the 50 in the spec: at 5 per second, 50 events take 10 seconds to drain, which is the whole lab TTL.
    // Twelve still show the rate clearly (naive sends all twelve at once) and finish well inside the TTL.
    await provider.setMode('down');
    const envelopes = Array.from({ length: 12 }, () => lab.makeEnvelope('order.placed', lab.newOrderData()));
    for (const envelope of envelopes) await lab.publish(envelope);
    await lab.waitForRefusedSend(database, envelopes[0].eventId);

    await provider.setMode('success');
    await expect
      .poll(
        async () => {
          const delivered = new Set(await provider.deliveredEventIds());
          return envelopes.filter((envelope) => delivered.has(envelope.eventId)).length;
        },
        { timeout: 90_000 },
      )
      .toBe(envelopes.length);

    const stats = await provider.stats();
    expect(stats.peakPerSecond, 'no more than the configured 5 messages in any one second').toBeLessThanOrEqual(5);
  });

  test('NOI-006 an event past its TTL is kept in the inbox but not sent to the provider', async ({
    database,
    provider,
  }) => {
    await provider.setMode('down');
    const occurredAt = new Date();
    const envelope = lab.makeEnvelope('order.placed', lab.newOrderData(), occurredAt);
    await lab.publish(envelope);
    await lab.waitForRefusedSend(database, envelope.eventId);

    // Wait until the 10-second TTL (counted from occurredAt, not from when it was queued) has passed.
    await expect
      .poll(() => Date.now() - occurredAt.getTime(), { timeout: 30_000, intervals: [500] })
      .toBeGreaterThan(11_000);
    await provider.setMode('success');

    await expect.poll(() => lab.attemptOutcomes(database, envelope.eventId), { timeout: 60_000 }).toContain('EXPIRED');
    expect(await provider.acceptedFor(envelope.eventId)).toBe(0);
    expect(await lab.inboxRowCount(database, envelope.eventId)).toBe(1);
  });

  test('NOI-007 several shipment events for one purchase are sent once, with the latest status', async ({
    database,
    provider,
  }) => {
    await provider.setMode('down');
    const purchaseId = randomUUID();
    const base = Date.now();
    const events = [
      lab.makeEnvelope('shipment.label_created', { purchaseId, trackingNumber: 'LAB-TRK-0001' }, new Date(base)),
      lab.makeEnvelope('shipment.delivered', { purchaseId, deliveryStatus: 'DELIVERED' }, new Date(base + 100)),
      lab.makeEnvelope('shipment.failed', { purchaseId, reason: 'ADDRESS_NOT_FOUND' }, new Date(base + 200)),
    ];
    // Written to the outbox together, as the shipping worker would write them, so the relay publishes them as a burst.
    for (const envelope of events) await lab.insertOutboxEvent(database, envelope, purchaseId);
    // Any of the three: naive tries the first event, hardened skips the older ones and tries the latest.
    await lab.waitForRefusedSend(database, ...events.map((event) => event.eventId));

    await provider.setMode('success');
    for (const envelope of events) {
      await expect.poll(() => lab.inboxRowCount(database, envelope.eventId), { timeout: 60_000 }).toBe(1);
    }
    await lab.waitUntilQuiet(database, provider);

    const sentForPurchase = (await provider.deliveredEventIds()).filter((id) =>
      events.some((event) => event.eventId === id),
    );
    expect(sentForPurchase, 'only the latest shipment event reaches the provider').toEqual([events[2].eventId]);
  });

  test('NOI-008 a poison message goes to the dead-letter queue and the next event is still delivered', async ({
    database,
    provider,
  }) => {
    const dlqBefore = await lab.queueMessages(lab.DLQ);
    await lab.publishRaw('order.placed', 'this is not an event envelope');
    const valid = lab.makeEnvelope('order.placed', lab.newOrderData());
    await lab.publish(valid);

    try {
      await expect.poll(() => lab.inboxRowCount(database, valid.eventId), { timeout: 30_000 }).toBe(1);
      await expect.poll(() => lab.queueMessages(lab.DLQ), { timeout: 30_000 }).toBe(dlqBefore + 1);
      expect(await provider.acceptedFor(valid.eventId)).toBe(1);
    } finally {
      // A naive consumer holds the poison message unacknowledged in a requeue loop, and a purge cannot remove a message it
      // holds. Stop the consumer first: the message goes back to the queue, purge removes it, then the consumer restarts clean.
      await lab.containerAction('notification-service', 'kill');
      await lab.purgeQueue(lab.INBOX_QUEUE);
      await lab.containerAction('notification-service', 'start');
      await lab.waitForNotificationService();
    }
  });

  test('NOI-009 a checkout succeeds while RabbitMQ is down, and the notification arrives after it returns', async ({
    bffRequest,
    testEnvironment,
    database,
    provider,
  }) => {
    const bag = await openBag(testEnvironment);
    try {
      let eventId = '';
      try {
        await lab.containerAction('rabbitmq', 'stop');
        const checkoutId = newCheckoutId(bag);
        const response = await bffRequest.post('/api/checkouts', { data: body(bag, checkoutId) });
        expect(response.status(), 'checkout does not depend on the broker').toBe(201);
        eventId = await lab.outboxEventId(database, checkoutId, 'order.placed');
        expect(await lab.publishedAt(database, eventId), 'the event waits in the outbox').toBeNull();
      } finally {
        await lab.containerAction('rabbitmq', 'start');
      }

      await lab.waitForRabbitMq();
      await expect.poll(() => lab.inboxRowCount(database, eventId), { timeout: 90_000 }).toBe(1);
      await expect.poll(() => provider.acceptedFor(eventId), { timeout: 90_000 }).toBe(1);
    } finally {
      await closeBag(bag);
    }
  });

  test('NOI-013 an event the relay publishes again gives one inbox entry and one send', async ({
    bffRequest,
    testEnvironment,
    database,
    provider,
  }) => {
    const bag = await openBag(testEnvironment);
    try {
      const checkoutId = newCheckoutId(bag);
      expect((await bffRequest.post('/api/checkouts', { data: body(bag, checkoutId) })).status()).toBe(201);
      const eventId = await lab.outboxEventId(database, checkoutId, 'order.placed');
      await expect.poll(() => provider.acceptedFor(eventId), { timeout: 30_000 }).toBe(1);
      await expect.poll(() => lab.publishedAt(database, eventId), { timeout: 30_000 }).not.toBeNull();

      // Simulated, not a real crash: the relay cannot be killed at that exact point from outside.
      await lab.markUnpublished(database, eventId);
      await expect
        .poll(() => lab.publishedAt(database, eventId), { message: 'the relay publishes it again', timeout: 30_000 })
        .not.toBeNull();
      await lab.waitUntilQuiet(database, provider);

      expect(await lab.inboxRowCount(database, eventId)).toBe(1);
      expect(await provider.acceptedFor(eventId)).toBe(1);
    } finally {
      await closeBag(bag);
    }
  });

  test('NOI-011 the shipments of one checkout show as one inbox entry with their count, and reading it reads the group', async ({
    bffRequest,
    database,
  }) => {
    const checkoutId = randomUUID();
    const envelopes = [0, 1, 2].map((index) => {
      const purchaseId = randomUUID();
      return {
        envelope: lab.makeEnvelope('shipment.label_created', {
          purchaseId,
          checkoutId,
          trackingNumber: `LAB-GROUP-${index}`,
        }),
        purchaseId,
      };
    });
    for (const { envelope, purchaseId } of envelopes) await lab.insertOutboxEvent(database, envelope, purchaseId);
    for (const { envelope } of envelopes) {
      await expect.poll(() => lab.inboxRowCount(database, envelope.eventId), { timeout: 60_000 }).toBe(1);
    }

    // Each event keeps its own row for audit, but the inbox API shows the checkout as one entry.
    type Entry = { id: string; referenceId: string; itemCount: number; readAt: string | null; title: string };
    const inbox = async () =>
      ((await (await bffRequest.get('/api/notifications?limit=100')).json()) as { items: Entry[] }).items;
    const entries = (await inbox()).filter((item) => item.referenceId === checkoutId);
    expect(entries, 'one entry for the checkout').toHaveLength(1);
    expect(entries[0].itemCount).toBe(3);
    expect(entries[0].readAt).toBeNull();

    const read = await bffRequest.post(`/api/notifications/${entries[0].id}/read`);
    expect(read.status()).toBe(204);
    const after = (await inbox()).find((item) => item.referenceId === checkoutId);
    expect(after?.readAt, 'reading the entry reads every event in its group').not.toBeNull();
  });
});
