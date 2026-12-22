import type { Page } from '@playwright/test';
import { expect, test } from '../../support/fixtures/apiFixtures';
import { testConfig } from '../../index';
import { installStorageFaults, setStorageFault } from '../../support/utils/browserFaults';
import { signInThroughHeader, signOutThroughHeader } from '../../support/utils/uiSession';

// A checkout whose answer is lost may have been committed. Paying again must re-send the SAME checkoutId and bag,
// so the API replays the first result instead of buying the bag twice (specs/03-api-contract.md section 7).
// Real sign-in and catalog; only POST /api/checkouts is stubbed in the browser.

async function signIn(page: Page) {
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('retry-test-ready')) localStorage.removeItem('pokemart_cart');
    sessionStorage.setItem('retry-test-ready', 'yes');
    localStorage.removeItem('pokemart_token');
  });
  await page.goto('/');
  await expect(page.getByTestId('app-shell')).toBeVisible();
  await page.getByTestId('sign-in').click();
  await page.getByTestId('login-email').fill(testConfig.auth.email);
  await page.getByTestId('login-password').fill(testConfig.auth.password);
  await page.getByTestId('login-submit').click();
  await expect(page.getByTestId('login-dialog')).toBeHidden();
}

async function openCheckoutWithFirstInStockPokemon(page: Page): Promise<number> {
  const cards = page.getByTestId('catalog-grid').locator('[data-testid^="pokemon-card-"]');
  await expect(cards.first()).toBeVisible();
  for (const card of await cards.all()) {
    const id = Number((await card.getAttribute('data-testid'))?.replace('pokemon-card-', ''));
    if ((await page.getByTestId(`pokemon-stock-${id}`).innerText()) !== 'In stock') continue;
    await page.getByTestId(`pokemon-add-to-cart-${id}`).click();
    await page.getByTestId('open-cart').click();
    await page.getByTestId('cart-proceed-to-checkout').click();
    await expect(page.getByTestId('checkout-dialog')).toBeVisible();
    return id;
  }
  throw new Error('No in-stock Pokémon on the first catalog page.');
}

function purchaseBody(pokemonId: number, purchaseId: string) {
  return {
    purchaseId,
    kind: 'POKEMON',
    pokemon: { id: pokemonId, name: 'stubbed' },
    quantity: 1,
    pricing: { unitPrice: 10, totalPrice: 10 },
    createdAt: new Date().toISOString(),
  };
}

test('UI-RETRY-001 a retry after a lost answer re-sends the same checkoutId and shows the replayed order', async ({
  page,
}) => {
  await signIn(page);

  const sent: string[] = [];
  const committedPurchaseId = '11111111-1111-4111-8111-111111111111';
  let pokemonId = 0;
  await page.route('**/api/checkouts', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    sent.push(route.request().postDataJSON().checkoutId);
    if (sent.length === 1) return route.abort('connectionreset'); // committed on the server, answer lost
    return route.fulfill({
      status: 201,
      contentType: 'application/json',
      headers: { 'idempotent-replayed': 'true' }, // the stored result of the first try
      body: JSON.stringify({ checkoutId: sent[0], purchases: [purchaseBody(pokemonId, committedPurchaseId)] }),
    });
  });

  pokemonId = await openCheckoutWithFirstInStockPokemon(page);

  // First try: the answer is lost. The user is told to check before paying again, and no reference is shown for a network loss.
  await page.getByTestId('checkout-confirm').click();
  await expect(page.getByTestId('checkout-errors')).toContainText('We could not confirm this order');
  await expect(page.getByTestId('checkout-uncertain-note')).toBeVisible();
  expect(sent).toHaveLength(1);

  // Second try from the same bag: same checkoutId, and the replayed answer is shown as the committed order.
  await page.getByTestId('checkout-close').click();
  await page.getByTestId('open-cart').click();
  await page.getByTestId('cart-proceed-to-checkout').click();
  await page.getByTestId('checkout-confirm').click();

  await expect(page.getByTestId('checkout-success')).toBeVisible();
  await expect(page.getByTestId('checkout-errors')).toHaveCount(0);
  expect(sent).toHaveLength(2);
  expect(sent[1]).toBe(sent[0]);
  await expect(page.getByTestId(`checkout-purchase-${committedPurchaseId}`)).toBeAttached();
});

test('UI-RETRY-002 a clear rejection frees the checkoutId, so the next attempt is a new checkout', async ({ page }) => {
  await signIn(page);

  const sent: string[] = [];
  await page.route('**/api/checkouts', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    sent.push(route.request().postDataJSON().checkoutId);
    return route.fulfill({
      status: 409,
      contentType: 'application/json',
      body: JSON.stringify({
        error: {
          code: 'INSUFFICIENT_STOCK',
          message: 'no stock',
          requestId: 'ui-retry-002',
          retryable: false,
          details: [],
        },
      }),
    });
  });

  await openCheckoutWithFirstInStockPokemon(page);

  await page.getByTestId('checkout-confirm').click();
  await expect(page.getByTestId('checkout-errors')).toContainText('Not enough stock available.');
  await expect(page.getByTestId('checkout-errors').getByTestId('checkout-error-reference')).toHaveCount(0);
  await expect(page.getByTestId('checkout-uncertain-note')).toHaveCount(0);

  await page.getByTestId('checkout-close').click();
  await page.getByTestId('open-cart').click();
  await page.getByTestId('cart-proceed-to-checkout').click();
  await page.getByTestId('checkout-confirm').click();
  await expect(page.getByTestId('checkout-errors')).toBeVisible();

  expect(sent).toHaveLength(2);
  expect(sent[1]).not.toBe(sent[0]);
});

test('UI-RETRY-003 a 503 on checkout keeps the checkoutId and shows the reference', async ({ page }) => {
  await signIn(page);

  const sent: string[] = [];
  await page.route('**/api/checkouts', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    sent.push(route.request().postDataJSON().checkoutId);
    return route.fulfill({
      status: 503,
      contentType: 'application/json',
      headers: { 'x-request-id': 'ui-retry-003' },
      body: JSON.stringify({
        error: {
          code: 'DEPENDENCY_UNAVAILABLE',
          message: 'Catalog service is temporarily unavailable',
          requestId: 'ui-retry-003',
          retryable: true,
          details: [],
        },
      }),
    });
  });

  await openCheckoutWithFirstInStockPokemon(page);
  await page.getByTestId('checkout-confirm').click();
  await expect(page.getByTestId('checkout-error-reference')).toHaveText('ui-retry-003');
  await expect(page.getByTestId('checkout-uncertain-note')).toBeVisible();

  await page.getByTestId('checkout-close').click();
  await page.getByTestId('open-cart').click();
  await page.getByTestId('cart-proceed-to-checkout').click();
  await page.getByTestId('checkout-confirm').click();
  await expect(page.getByTestId('checkout-errors')).toBeVisible();

  expect(sent).toHaveLength(2);
  expect(sent[1]).toBe(sent[0]);
});

test('UI-RETRY-004 reload checks the committed order without charging again', async ({ page }) => {
  await signIn(page);
  let sent = 0;
  let checkoutId = '';
  const purchaseId = '22222222-2222-4222-8222-222222222222';
  const pokemonId = await openCheckoutWithFirstInStockPokemon(page);
  await page.route('**/api/checkouts', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    sent++;
    checkoutId = route.request().postDataJSON().checkoutId;
    await route.abort('connectionreset');
  });
  await page.getByTestId('checkout-confirm').click();
  await expect(page.getByTestId('checkout-uncertain-note')).toBeVisible();
  await page.route('**/api/checkouts/' + checkoutId, (route) =>
    route.fulfill({
      json: { checkoutId, purchases: [purchaseBody(pokemonId, purchaseId)] },
    }),
  );
  await page.reload();
  await expect(page.getByTestId('profile-menu-button')).toBeVisible();
  await page.getByTestId('open-cart').click();
  await page.getByTestId('cart-proceed-to-checkout').click();
  await expect(page.getByTestId('checkout-confirm')).toContainText('Check and retry');
  await page.getByTestId('checkout-confirm').click();
  await expect(page.getByTestId('checkout-purchase-' + purchaseId)).toBeAttached();
  expect(sent).toBe(1);
});

const SAVED_ORDER = '["pokemart.checkout.v1"';

async function stubQuotes(page: Page) {
  await page.route('**/api/checkout-quotes', (route) =>
    route.fulfill({
      json: { quoteId: 'quote-stub', summary: { discountTotal: 5, netTotal: 5, name: 'Stub coupon' } },
    }),
  );
}

async function reopenCheckout(page: Page) {
  await page.getByTestId('open-cart').click();
  await page.getByTestId('cart-proceed-to-checkout').click();
  await expect(page.getByTestId('checkout-dialog')).toBeVisible();
}

test('UI-RETRY-005 an unresolved order with a coupon survives a reload and stays with its account', async ({
  page,
}) => {
  await page.addInitScript(() => sessionStorage.setItem('pokemart_kyc_prompt_dismissed', 'lab-marketing-001'));
  await stubQuotes(page);
  await signIn(page);
  const sent: { checkoutId: string; couponCode?: string }[] = [];
  await page.route('**/api/checkouts', (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    sent.push(route.request().postDataJSON());
    return route.abort('connectionreset');
  });
  await openCheckoutWithFirstInStockPokemon(page);
  await page.getByLabel('Coupon code').fill('SAVE5');
  await expect(page.getByText('Stub coupon')).toBeVisible();
  await page.getByTestId('checkout-confirm').click();
  await expect(page.getByTestId('checkout-uncertain-note')).toBeVisible();

  await page.reload();
  await reopenCheckout(page);
  await expect(page.getByLabel('Coupon code')).toHaveValue('SAVE5');
  await expect(page.getByTestId('checkout-confirm')).toContainText('Check and retry');
  await page.getByTestId('checkout-header-close').click();
  await page.keyboard.press('Escape');

  await signOutThroughHeader(page);
  await signInThroughHeader(page, 'lab-marketing-001@example.test');
  await reopenCheckout(page);
  await expect(page.getByTestId('checkout-confirm')).not.toContainText('Check and retry');
  await expect(page.getByLabel('Coupon code')).toHaveValue('');
  await page.getByTestId('checkout-header-close').click();
  await page.keyboard.press('Escape');

  await signOutThroughHeader(page);
  await signInThroughHeader(page);
  await reopenCheckout(page);
  await expect(page.getByTestId('checkout-confirm')).toContainText('Check and retry');
  expect(sent).toHaveLength(1);
});

test('UI-RETRY-006 a damaged saved order blocks paying until the buyer clears it', async ({ page }) => {
  await stubQuotes(page);
  await signIn(page);
  let sent = 0;
  await page.route('**/api/checkouts', (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    sent++;
    return route.abort('connectionreset');
  });
  await openCheckoutWithFirstInStockPokemon(page);
  await page.getByTestId('checkout-confirm').click();
  await expect(page.getByTestId('checkout-uncertain-note')).toBeVisible();
  await page.evaluate((prefix) => {
    for (const key of Object.keys(localStorage)) if (key.startsWith(prefix)) localStorage.setItem(key, '{');
  }, SAVED_ORDER);

  await page.reload();
  await reopenCheckout(page);
  await expect(page.getByTestId('checkout-storage-warning')).toContainText('Check My orders');
  await expect(page.getByTestId('checkout-confirm')).toBeDisabled();
  expect(sent).toBe(1);

  await page.getByTestId('checkout-discard-saved').click();
  await expect(page.getByTestId('checkout-storage-warning')).toBeHidden();
  await expect(page.getByTestId('checkout-confirm')).toBeEnabled();
  expect(sent).toBe(1);
});

for (const fault of ['full', 'blocked'] as const) {
  test(`UI-RETRY-007 ${fault} storage sends no order, and it can be retried afterwards`, async ({ page }) => {
    await installStorageFaults(page, SAVED_ORDER);
    await stubQuotes(page);
    await signIn(page);
    let sent = 0;
    await page.route('**/api/checkouts', (route) => {
      if (route.request().method() !== 'POST') return route.fallback();
      sent++;
      return route.abort('connectionreset');
    });
    await openCheckoutWithFirstInStockPokemon(page);
    await setStorageFault(page, fault);

    if (fault === 'full') {
      await page.getByTestId('checkout-confirm').click();
      await expect(page.getByTestId('checkout-errors')).toContainText('nothing was sent');
      await page.getByTestId('checkout-close').click();
    } else {
      await page.getByTestId('checkout-header-close').click();
      await page.getByTestId('cart-proceed-to-checkout').click();
      await expect(page.getByTestId('checkout-storage-warning')).toContainText('nothing was sent');
      await expect(page.getByTestId('checkout-confirm')).toBeDisabled();
      await page.getByTestId('checkout-header-close').click();
      await page.keyboard.press('Escape');
    }
    expect(sent).toBe(0);

    await setStorageFault(page, 'none');
    await reopenCheckout(page);
    await page.getByTestId('checkout-confirm').click();
    await expect(page.getByTestId('checkout-uncertain-note')).toBeVisible();
    expect(sent).toBe(1);
  });
}
