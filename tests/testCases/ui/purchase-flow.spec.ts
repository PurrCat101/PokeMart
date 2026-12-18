import type { Page } from '@playwright/test';
import { expect, test } from '../../support/fixtures/apiFixtures';
import { testConfig } from '../../index';

test('trainer purchases one Pokémon and sees wallet, stock, and order history updated', async ({ page }) => {
  test.setTimeout(60_000);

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
  // The balance is private: it is not on screen until the wallet menu is opened.
  await expect(page.getByTestId('wallet-balance')).toHaveCount(0);

  const initialBalance = parseDisplayedNumber(await openWalletBalance(page));
  const cards = page.getByTestId('catalog-grid').locator('[data-testid^="pokemon-card-"]');
  await expect(cards.first()).toBeVisible();

  let selectedPokemon: {
    id: number;
    name: string;
    price: number;
    stock: number;
  } | undefined;

  for (const card of await cards.all()) {
    const testId = await card.getAttribute('data-testid');
    const idMatch = testId?.match(/^pokemon-card-(\d+)$/);
    if (!idMatch) throw new Error(`Unexpected catalog card test ID: ${testId}`);

    const id = Number(idMatch[1]);
    const stockText = await page.getByTestId(`pokemon-stock-${id}`).innerText();
    if (stockText !== "In stock") continue;
    const detail = await (await page.request.get(testConfig.bffBaseUrl + "/api/pokemon/" + id)).json();

    const price = parseDisplayedNumber(await page.getByTestId(`pokemon-price-${id}`).innerText());
    if (price > initialBalance) continue;

    selectedPokemon = {
      id,
      name: await page.getByTestId(`pokemon-name-${id}`).innerText(),
      price,
      stock: detail.listing.availableStock,
    };
    break;
  }

  if (!selectedPokemon) {
    throw new Error('No in-stock catalog item on the current page is affordable with the trainer wallet.');
  }

  const { id, name, price, stock } = selectedPokemon;
  expect(stock).toBeGreaterThan(0);

  await expect(page.getByTestId(`pokemon-add-to-cart-${id}`)).toBeEnabled();
  await page.getByTestId(`pokemon-add-to-cart-${id}`).click();
  await page.getByTestId('open-cart').click();
  await expect(page.getByTestId(`cart-item-${id}`)).toBeVisible();
  await expect(page.getByTestId(`cart-item-quantity-${id}`)).toHaveValue('1');
  await page.getByTestId('cart-proceed-to-checkout').click();

  await expect(page.getByTestId('checkout-dialog')).toBeVisible();
  await page.getByTestId('checkout-confirm').click();
  await expect(page.getByTestId('checkout-success')).toBeVisible();
  await expect(page.getByTestId('checkout-errors')).toHaveCount(0);

  // The receipt list is hidden in the UI; the rows stay in the DOM and carry the purchase id.
  const checkoutPurchase = page.locator('[data-testid^="checkout-purchase-"]').first();
  await expect(checkoutPurchase).toBeAttached();
  const purchaseTestId = await checkoutPurchase.getAttribute('data-testid');
  const purchaseId = purchaseTestId?.replace(/^checkout-purchase-/, '');
  if (!purchaseId || purchaseId === purchaseTestId) {
    throw new Error(`Unexpected checkout purchase test ID: ${purchaseTestId}`);
  }

  // Closing the receipt leaves the trainer on the page they were on.
  await page.getByTestId('checkout-close').click();
  await expect(page.getByTestId('checkout-dialog')).toBeHidden();
  await expect(page).not.toHaveURL(/\/orders$/);
  expect(await openWalletBalance(page)).toBe(`₽ ${(initialBalance - price).toLocaleString()}`);

  const expectedStock = stock - 1;
  await expect.poll(async () => (await (await page.request.get(testConfig.bffBaseUrl + '/api/pokemon/' + id)).json()).listing.availableStock).toBe(expectedStock);
  await expect(page.getByTestId(`pokemon-stock-${id}`)).toHaveText(
    expectedStock === 0 ? 'Out of Stock' : "In stock"
  );

  await page.getByTestId('nav-orders').click();
  await expect(page).toHaveURL(/\/orders$/);
  const purchaseRow = page.getByTestId(`purchase-row-${purchaseId}`);
  await expect(purchaseRow).toBeVisible();
  await expect(page.getByTestId(`purchase-item-${purchaseId}`)).toContainText(new RegExp(name, 'i'));
  await expect(page.getByTestId(`purchase-quantity-${purchaseId}`)).toHaveText('1');
  await expect(page.getByTestId(`purchase-delivery-status-${purchaseId}`)).toBeVisible();
});

/** Opens the wallet menu, reads the balance, and closes the menu again. */
async function openWalletBalance(page: Page): Promise<string> {
  await page.getByTestId('wallet-menu-button').click();
  const balance = page.getByTestId('wallet-balance');
  await expect(balance).toBeVisible();
  const text = await balance.innerText();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('wallet-menu')).toBeHidden();
  return text;
}

function parseDisplayedNumber(text: string): number {
  const value = Number(text.replace(/[^\d-]/g, ''));
  if (!Number.isFinite(value)) throw new Error(`Could not parse displayed number: ${text}`);
  return value;
}
