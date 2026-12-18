import type { Page } from '@playwright/test';
import { RowDataPacket } from 'mysql2';
import { expect, test as base } from '../../support/fixtures/apiFixtures';
import { testConfig } from '../../index';
import { MySQLConnection } from '../../support/models/MySQL/MySQLConnection';
import { PurchaseStateSnapshot, restorePurchaseState, snapshotPurchaseState } from '../../support/utils/purchaseState';

// Cleanup for a test that buys through the browser. `snapshots` is filled by the test (the state to put back);
// `checkoutIds` collects every checkoutId the web app sends, so exactly those rows are removed afterwards.
const test = base.extend<{ snapshots: Map<number, PurchaseStateSnapshot>; checkoutIds: Set<string> }>({
  snapshots: async ({}, use) => {
    await use(new Map());
  },
  checkoutIds: async ({ page, database, snapshots, testEnvironment }, use) => {
    const checkoutIds = new Set<string>();
    page.on('request', (request) => {
      if (request.method() === 'POST' && request.url().endsWith('/api/checkouts')) checkoutIds.add(request.postDataJSON().checkoutId);
    });
    await use(checkoutIds);
    if (checkoutIds.size) {
      await database.query('DELETE FROM purchases WHERE checkout_id IN (?)', [[...checkoutIds]]);
      await database.query('DELETE FROM checkouts WHERE id IN (?)', [[...checkoutIds]]);
    }
    for (const [id, snapshot] of snapshots) await restorePurchaseState(database, testEnvironment.userId, id, snapshot);
  },
});

// A bag of SEVERAL lines through the real browser, BFF, service and MySQL (nothing stubbed). A checkout is atomic:
// every line is bought together, or the order is not placed and nothing is charged.

async function signIn(page: Page) {
  await page.addInitScript(() => {
    localStorage.removeItem('pokemart_cart');
    localStorage.removeItem('pokemart_token');
  });
  await page.goto('/');
  await expect(page.getByTestId('app-shell')).toBeVisible();
  await page.getByTestId('sign-in').click();
  await page.getByTestId('login-email').fill(testConfig.auth.email);
  await page.getByTestId('login-password').fill(testConfig.auth.password);
  await page.getByTestId('login-submit').click();
  await expect(page.getByTestId('login-dialog')).toBeHidden();
  await expect(page.getByTestId('wallet-menu-button')).toBeVisible();
}

const parseNumber = (text: string) => Number(text.replace(/[^\d-]/g, ''));

/** Adds the first two in-stock catalog Pokémon to the bag and returns their ids and displayed prices. */
async function addTwoPokemonToBag(page: Page): Promise<Array<{ id: number; price: number }>> {
  const cards = page.getByTestId('catalog-grid').locator('[data-testid^="pokemon-card-"]');
  await expect(cards.first()).toBeVisible();
  const picked: Array<{ id: number; price: number }> = [];
  for (const card of await cards.all()) {
    const id = Number((await card.getAttribute('data-testid'))?.replace('pokemon-card-', ''));
    if (await page.getByTestId(`pokemon-stock-${id}`).innerText() !== "In stock") continue;
    picked.push({ id, price: parseNumber(await page.getByTestId(`pokemon-price-${id}`).innerText()) });
    await page.getByTestId(`pokemon-add-to-cart-${id}`).click();
    if (picked.length === 2) break;
  }
  expect(picked, 'the first catalog page needs two in-stock Pokémon').toHaveLength(2);
  return picked;
}

async function walletOf(database: MySQLConnection, userId: string): Promise<number> {
  const [rows] = await database.query<RowDataPacket[]>('SELECT balance FROM user_wallet WHERE user_id=?', [userId]);
  return Number(rows[0].balance);
}

test.describe('UI-BAG: a multi-line bag is bought as one unit', () => {
  test('UI-BAG-001 two Pokémon in the bag are bought together: two receipts, one charge, both orders listed', async ({ page, testEnvironment, database, snapshots, checkoutIds }) => {
    test.setTimeout(60_000);
    await signIn(page);
    const bag = await addTwoPokemonToBag(page);
    for (const { id } of bag) snapshots.set(id, await snapshotPurchaseState(database, testEnvironment.userId, id));
    const walletBefore = await walletOf(database, testEnvironment.userId);
    const total = bag[0].price + bag[1].price;

    await page.getByTestId('open-cart').click();
    for (const { id } of bag) await expect(page.getByTestId(`cart-item-${id}`)).toBeVisible();
    await page.getByTestId('cart-proceed-to-checkout').click();
    await expect(page.getByTestId('checkout-dialog')).toBeVisible();
    await page.getByTestId('checkout-confirm').click();

    await expect(page.getByTestId('checkout-success')).toContainText('2 orders placed');
    await expect(page.getByTestId('checkout-errors')).toHaveCount(0);
    await expect(page.locator('[data-testid^="checkout-purchase-"]')).toHaveCount(2);
    expect(checkoutIds.size).toBe(1); // the whole bag went out under one checkoutId

    // Database truth: one charge for the bag total, one purchase row per line, both tagged with the checkoutId.
    expect(await walletOf(database, testEnvironment.userId)).toBe(walletBefore - total);
    const [purchases] = await database.query<RowDataPacket[]>('SELECT pokemon_source_id AS id FROM purchases WHERE checkout_id=? ORDER BY pokemon_source_id', [[...checkoutIds][0]]);
    expect(purchases.map((row) => Number(row.id))).toEqual(bag.map((line) => line.id).sort((a, b) => a - b));

    await page.getByTestId('checkout-close').click();
    await page.getByTestId('nav-orders').click();
    await expect(page).toHaveURL(/\/orders$/);
    const rows = page.locator('[data-testid^="purchase-row-"]');
    await expect(rows.first()).toBeVisible();
    expect(await rows.count()).toBeGreaterThanOrEqual(2);
  });

  test('UI-BAG-002 when one line cannot be bought, the order is not placed, nothing is charged and the bag is kept', async ({ page, testEnvironment, database, snapshots, checkoutIds }) => {
    test.setTimeout(60_000);
    await signIn(page);
    const bag = await addTwoPokemonToBag(page);
    for (const { id } of bag) snapshots.set(id, await snapshotPurchaseState(database, testEnvironment.userId, id));
    const walletBefore = await walletOf(database, testEnvironment.userId);

    await page.getByTestId('open-cart').click();
    await page.getByTestId('cart-proceed-to-checkout').click();
    await expect(page.getByTestId('checkout-dialog')).toBeVisible();

    await expect(page.getByTestId('checkout-confirm')).toBeEnabled();
    // Someone else buys out the second line after the bag was filled and before the shopper pays.
    await database.query('UPDATE listings SET stock=0 WHERE pokemon_source_id=?', [bag[1].id]);
    await page.getByTestId('checkout-confirm').click();

    await expect(page.getByTestId('checkout-errors')).toContainText('Your order was not placed');
    await expect(page.getByTestId('checkout-success')).toHaveCount(0);
    await expect(page.locator('[data-testid^="checkout-purchase-"]')).toHaveCount(0);

    // The affordable, in-stock first line was NOT bought either.
    expect(await walletOf(database, testEnvironment.userId)).toBe(walletBefore);
    const [firstLine] = await database.query<RowDataPacket[]>('SELECT stock FROM listings WHERE pokemon_source_id=?', [bag[0].id]);
    expect(Number(firstLine[0].stock)).toBe(snapshots.get(bag[0].id)!.stock);
    const [purchases] = await database.query<RowDataPacket[]>('SELECT id FROM purchases WHERE checkout_id IN (?)', [[...checkoutIds, '']]);
    expect(purchases).toHaveLength(0);
    const [claimed] = await database.query<RowDataPacket[]>('SELECT id FROM checkouts WHERE id IN (?)', [[...checkoutIds, '']]);
    expect(claimed).toHaveLength(0); // the id is free again

    // Closing the dialog leaves both lines in the bag, ready to try again.
    await page.keyboard.press('Escape');
    await page.getByTestId('open-cart').click();
    for (const { id } of bag) await expect(page.getByTestId(`cart-item-${id}`)).toBeVisible();
  });
});
