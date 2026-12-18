import { test, expect } from '../../support/fixtures/apiFixtures';
import { testConfig } from '../../index';

test('catalog cards show Pokémon official artwork', async ({ page }) => {
  await page.goto('/');
  const card = page.getByTestId('pokemon-card-1');
  await expect(card).toBeVisible();
  await expect(card.locator('img')).toHaveAttribute('src', /official-artwork\/1\.png/);
});

test('Pokémon detail combines shop data with optional Pokédex information', async ({ page }) => {
  await page.route('https://pokeapi.co/**', (route) =>
    route.fulfill({
      json: route.request().url().includes('pokemon-species')
        ? { flavor_text_entries: [{ language: { name: 'en' }, flavor_text: 'Example entry' }] }
        : {
            height: 7,
            weight: 69,
            price: 999999,
            stock: 0,
            abilities: [{ ability: { name: 'overgrow' } }],
            stats: [{ stat: { name: 'hp' }, base_stat: 45 }],
          },
    }),
  );
  await page.goto('/');
  const id = 1;
  await expect(page.getByTestId('pokemon-card-' + id)).toBeVisible();
  const shop = await (await page.request.get(testConfig.bffBaseUrl + '/api/pokemon/' + id)).json();
  await expect(page.getByTestId('pokemon-stock-' + id)).toHaveText('In stock');
  await page.getByTestId('pokemon-details-' + id).click();
  await expect(page).toHaveURL(new RegExp('/pokemon/' + id + '$'));
  const detail = page.getByTestId('product-detail');
  await expect(page.getByTestId('pokedex-description')).toHaveText('Example entry');
  await expect(page.getByTestId('pokedex-height')).toHaveText('0.7 m');
  await expect(page.getByTestId('pokedex-ability-overgrow')).toHaveText('Overgrow');
  await expect(page.getByTestId('pokedex-stat-hp')).toHaveText('45');
  await expect(page.getByTestId('pokedex-weight')).toHaveText('6.9 kg');
  await expect(detail).toBeVisible();
  await expect(page.getByTestId('product-sign-in')).toBeVisible();
  expect(shop.listing.requiredKycLevel).toBe(1);
  await expect(page.getByTestId('product-verification')).toContainText(
    'Basic verification required to buy this product.',
  );
  await expect(page.getByTestId('product-price')).toContainText(shop.listing.price.toLocaleString());
  await expect(page.getByTestId('product-stock')).toHaveText(shop.listing.availableStock + ' in stock');
  await page.getByTestId('product-quantity').fill('2');
  await page.getByTestId('product-add').click();
  await expect(page.getByTestId('product-in-cart')).toHaveText(Math.min(2, shop.listing.availableStock) + ' in cart');
});

test('Pokédex outage leaves the shop usable', async ({ page }) => {
  await page.route('https://pokeapi.co/**', (route) => route.abort());
  await page.goto('/pokemon/1');
  await expect(page.getByTestId('pokedex-error')).toBeVisible();
  await expect(page.getByTestId('product-stock')).toBeVisible();
});

test('item stock and KYC come from the exact listing, including sold out items', async ({ page }) => {
  let external = 0;
  await page.route('https://pokeapi.co/**', (route) => {
    external++;
    return route.abort();
  });
  await page.route('**/api/items/123', (route) =>
    route.fulfill({
      json: {
        item: { id: 123, name: 'test-item', category: 'medicine', spriteUrl: null },
        listing: { price: 32, availableStock: 0, requiredKycLevel: 2 },
      },
    }),
  );
  await page.goto('/items/123');
  await expect(page.getByTestId('product-stock')).toHaveText('Out of stock');
  await expect(page.getByTestId('product-add')).toHaveCount(0);
  await expect(page.getByTestId('product-verification')).toHaveCount(0);
  expect(external).toBe(0);
});

test('shop outage offers retry and missing items cannot be bought', async ({ page }) => {
  await page.route('**/api/items/999999', (route) => route.abort());
  await page.goto('/items/999999');
  const retry = page.getByTestId('product-retry');
  await expect(retry).toBeVisible();
  await page.unroute('**/api/items/999999');
  await retry.click();
  await expect(page.getByTestId('product-not-found')).toBeVisible();
  await expect(page.getByTestId('product-add')).toHaveCount(0);
});

test('item detail has unique controls and respects the available quantity', async ({ page }) => {
  await page.route('**/api/items/123', (route) =>
    route.fulfill({
      json: {
        item: { id: 123, name: 'test-item', category: 'medicine', spriteUrl: null },
        listing: { price: 32, availableStock: 2, requiredKycLevel: 1 },
      },
    }),
  );
  await page.goto('/items/123');
  await expect(page.getByTestId('product-name')).toHaveText('Test Item');
  await expect(page.getByTestId('product-category')).toHaveText('Medicine');
  await expect(page.getByTestId('item-buy-now-123')).toBeEnabled();
  const increase = page.getByTestId('product-quantity-increase');
  const decrease = page.getByTestId('product-quantity-decrease');
  const quantity = page.getByTestId('product-quantity');
  await expect(decrease).toBeDisabled();
  await increase.click();
  await expect(quantity).toHaveValue('2');
  await expect(increase).toBeDisabled();
  await decrease.click();
  await expect(quantity).toHaveValue('1');
  await page.getByTestId('product-back').click();
  await expect(page.getByTestId('catalog-grid')).toBeVisible();
});

test('invalid product IDs share the missing product selectors', async ({ page }) => {
  for (const path of ['/items/abc', '/pokemon/0']) {
    await page.goto(path);
    await expect(page.getByTestId('product-not-found')).toBeVisible();
    await expect(page.getByTestId('product-back')).toHaveAttribute('href', '/');
  }
});
