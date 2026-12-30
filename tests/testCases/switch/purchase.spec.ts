import { expect, test } from '../../support/fixtures/apiFixtures';
import { newPurchaseId } from '../../support/utils/purchaseId';
import type { APIRequestContext } from '@playwright/test';

// The same file runs against WireMock (`switch-mock`) and the real BFF (`switch-real`).
// Keep it free of mock-only headers and fixed balances, or it stops being switchable.

async function walletBalance(api: APIRequestContext): Promise<number> {
  const response = await api.get('/api/wallet');
  expect(response.status()).toBe(200);
  return (await response.json()).wallet.balance;
}

async function ownedQuantity(api: APIRequestContext, pokemonId: number): Promise<number> {
  const response = await api.get('/api/inventory');
  expect(response.status()).toBe(200);
  const items: Array<{ pokemon?: { id: number }; quantity: number }> = (await response.json()).items;
  return items.find((item) => item.pokemon?.id === pokemonId)?.quantity ?? 0;
}

test('SWITCH-001 catalog detail shows the Pokémon with its price and stock', async ({
  bffRequest,
  testEnvironment,
}) => {
  const response = await bffRequest.get(`/api/pokemon/${testEnvironment.pokemonId}`);
  expect(response.status()).toBe(200);
  expect(await response.json()).toMatchObject({
    pokemon: { id: testEnvironment.pokemonId, name: expect.any(String), types: expect.any(Array) },
    listing: { price: expect.any(Number), availableStock: expect.any(Number) },
  });
});

test('SWITCH-002 a purchase takes the total price from the wallet and adds to the inventory', async ({
  bffRequest,
  testEnvironment,
}) => {
  const { pokemonId } = testEnvironment;
  const purchaseId = newPurchaseId();
  const balanceBefore = await walletBalance(bffRequest);
  const quantityBefore = await ownedQuantity(bffRequest, pokemonId);

  const response = await bffRequest.post('/api/purchases', { data: { purchaseId, pokemonId, quantity: 1 } });
  expect(response.status()).toBe(201);
  expect(response.headers().location).toBe(`/api/purchases/${purchaseId}`);
  const purchase = await response.json();
  expect(purchase).toMatchObject({ purchaseId, pokemon: { id: pokemonId }, quantity: 1 });

  expect(await walletBalance(bffRequest)).toBe(balanceBefore - purchase.pricing.totalPrice);
  expect(await ownedQuantity(bffRequest, pokemonId)).toBe(quantityBefore + 1);
});

test('SWITCH-003 sending a committed purchase ID again is rejected and charges nothing', async ({
  bffRequest,
  testEnvironment,
}) => {
  const data = { purchaseId: newPurchaseId(), pokemonId: testEnvironment.pokemonId, quantity: 1 };
  expect((await bffRequest.post('/api/purchases', { data })).status()).toBe(201);
  const balanceAfterFirst = await walletBalance(bffRequest);

  const duplicate = await bffRequest.post('/api/purchases', { data });
  expect(duplicate.status()).toBe(409);
  expect(await duplicate.json()).toMatchObject({ error: { code: 'PURCHASE_DUPLICATE' } });
  expect(await walletBalance(bffRequest)).toBe(balanceAfterFirst);
});

test('SWITCH-004 buying a Pokémon that does not exist is rejected and charges nothing', async ({ bffRequest }) => {
  const balanceBefore = await walletBalance(bffRequest);

  const response = await bffRequest.post('/api/purchases', {
    data: { purchaseId: newPurchaseId(), pokemonId: 999999, quantity: 1 },
  });
  expect(response.status()).toBe(404);
  expect(await response.json()).toMatchObject({ error: { code: 'POKEMON_NOT_FOUND' } });
  expect(await walletBalance(bffRequest)).toBe(balanceBefore);
});
