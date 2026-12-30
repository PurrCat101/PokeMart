import { expect, test } from '../../support/fixtures/apiFixtures';
import { containerAction } from '../../support/utils/notificationLab';
import { newPurchaseId } from '../../support/utils/purchaseId';
import type { APIRequestContext, APIResponse } from '@playwright/test';

// Kills the real pokemart-api container while the BFF keeps running. Do not run it against a shared environment.

async function expectDependencyUnavailable(response: APIResponse): Promise<void> {
  expect(response.status()).toBe(503);
  expect(await response.json()).toMatchObject({ error: { code: 'DEPENDENCY_UNAVAILABLE', retryable: true } });
}

async function waitForStack(api: APIRequestContext): Promise<void> {
  await expect.poll(async () => (await api.get('/ready')).status(), { timeout: 60_000, intervals: [1000] }).toBe(200);
}

test.describe('pokemart-api outage', () => {
  test.setTimeout(120_000);

  // Runs after a failed test too, so the next suite never finds the service down.
  test.afterEach(async ({ bffRequest }) => {
    await containerAction('pokemart-api', 'start');
    await waitForStack(bffRequest);
  });

  test('RES-001 the BFF answers 503 while pokemart-api is down and recovers after it starts', async ({
    bffRequest,
    testEnvironment,
  }) => {
    const data = { purchaseId: newPurchaseId(), pokemonId: testEnvironment.pokemonId, quantity: 1 };
    const balanceBefore = (await (await bffRequest.get('/api/wallet')).json()).wallet.balance;

    await containerAction('pokemart-api', 'kill');

    await expectDependencyUnavailable(await bffRequest.get('/api/pokemon'));
    await expectDependencyUnavailable(await bffRequest.get('/api/wallet'));
    await expectDependencyUnavailable(await bffRequest.post('/api/purchases', { data }));
    expect((await bffRequest.get('/ready')).status()).toBe(503);

    await containerAction('pokemart-api', 'start');
    await waitForStack(bffRequest);

    // Nothing was charged during the outage, and the same purchase ID can be sent again.
    expect((await (await bffRequest.get('/api/wallet')).json()).wallet.balance).toBe(balanceBefore);
    expect((await bffRequest.post('/api/purchases', { data })).status()).toBe(201);
  });
});
