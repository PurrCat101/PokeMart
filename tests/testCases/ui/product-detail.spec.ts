import { test, expect } from '../../support/fixtures/apiFixtures';
import { testConfig } from '../../index';

test('Pokémon detail combines shop data with optional Pokédex information', async ({ page }) => {
  await page.route('https://pokeapi.co/**', route => route.fulfill({ json:
    route.request().url().includes('pokemon-species')
      ? { flavor_text_entries: [{ language: { name: 'en' }, flavor_text: 'Example entry' }] }
      : { height: 7, weight: 69, price: 999999, stock: 0, abilities: [{ ability: { name: 'overgrow' } }], stats: [{ stat: { name: 'hp' }, base_stat: 45 }] }
  }));
  await page.goto('/');
  const card = page.locator('[data-testid^="pokemon-card-"]').filter({hasText:'In stock'}).first();
  await expect(card).toBeVisible();
  const id = (await card.getAttribute('data-testid'))!.split('-').pop();
  const shop = await (await page.request.get(testConfig.bffBaseUrl+'/api/pokemon/'+id)).json();
  await expect(page.getByTestId('pokemon-stock-'+id)).toHaveText('In stock');
  await card.getByRole('link',{name:'View details'}).click();
  await expect(page).toHaveURL(new RegExp('/pokemon/'+id+'$'));
  const detail=page.getByTestId('product-detail');
  await expect(detail).toContainText('Example entry');
  await expect(detail).toContainText('0.7 m');
  await expect(detail).toContainText('Overgrow');
  expect(shop.listing.requiredKycLevel).toBe(1);
  await expect(detail).toContainText('Basic verification required to buy this product.');
  await expect(page.getByTestId('product-price')).toContainText(shop.listing.price.toLocaleString());
  await expect(page.getByTestId('product-stock')).toHaveText(shop.listing.availableStock+' in stock');
  await page.getByTestId('product-quantity').fill('2');
  await page.getByTestId('product-add').click();
  await expect(detail).toContainText(Math.min(2,shop.listing.availableStock)+' in cart');
});

test('Pokédex outage leaves the shop usable', async ({page})=>{
  await page.route('https://pokeapi.co/**',route=>route.abort());
  await page.goto('/pokemon/1');
  await expect(page.getByText(/temporarily unavailable/)).toBeVisible();
  await expect(page.getByTestId('product-stock')).toBeVisible();
});

test('item stock and KYC come from the exact listing, including sold out items',async({page})=>{
  let external=0;
  await page.route('https://pokeapi.co/**',route=>{external++;return route.abort()});
  await page.route('**/api/items/123',route=>route.fulfill({json:{item:{id:123,name:'test-item',category:'medicine',spriteUrl:null},listing:{price:32,availableStock:0,requiredKycLevel:2}}}));
  await page.goto('/items/123');
  await expect(page.getByTestId('product-stock')).toHaveText('Out of stock');
  await expect(page.getByTestId('product-add')).toHaveCount(0);
  await expect(page.getByTestId('product-verification')).toHaveCount(0);
  expect(external).toBe(0);
});

test('shop outage offers retry and missing items cannot be bought',async({page})=>{
  await page.route('**/api/items/999999',route=>route.abort());
  await page.goto('/items/999999');
  const retry=page.getByRole('button',{name:'Try again'});
  await expect(retry).toBeVisible();
  await page.unroute('**/api/items/999999');
  await retry.click();
  await expect(page.getByText('Product not found')).toBeVisible();
  await expect(page.getByTestId('product-add')).toHaveCount(0);
});
