import type { Page, Route } from '@playwright/test';
import { expect, test } from '../../support/fixtures/apiFixtures';
import { testConfig } from '../../index';
import { installStorageFaults, setStorageFault } from '../../support/utils/browserFaults';
import { signInThroughHeader, signOutThroughHeader } from '../../support/utils/uiSession';

test('wallet follows the same top-up after a lost response and reload', async ({ page }) => {
  test.setTimeout(60000);
  let id = '';
  let posts = 0;
  let completed = false;
  await page.route('**/api/wallet/top-ups', (route) => {
    posts++;
    id = route.request().postDataJSON().topUpId;
    return route.abort();
  });
  await page.route('**/api/wallet/top-ups/*', (route) => {
    expect(route.request().url()).toContain('/top-ups/' + id);
    return route.fulfill({ json: { topUpId: id, amount: 100, status: completed ? 'COMPLETED' : 'UNKNOWN' } });
  });
  await page.route('**/api/wallet/payment-methods', (route) => route.fulfill({ json: { items: [] } }));
  await page.goto('/');
  await page.getByTestId('sign-in').click();
  await page.getByTestId('login-email').fill(testConfig.auth.email);
  await page.getByTestId('login-password').fill(testConfig.auth.password);
  await page.getByTestId('login-submit').click();
  await expect(page.getByTestId('wallet-menu-button')).toBeVisible();
  await page.goto('/wallet');
  const history = page.getByTestId('wallet-history');
  await expect(history.getByTestId('ledger-entries').getByRole('listitem').first()).toBeVisible();
  await history.getByRole('combobox').selectOption('OPENING');
  await history.getByRole('button', { name: 'Filter' }).click();
  await expect(history.getByRole('listitem')).toHaveCount(1);
  await expect(history.getByRole('listitem')).toContainText('OPENING');
  await expect(history.getByRole('listitem')).toContainText('••••');
  await page.getByTestId('wallet-balance-toggle').click();
  await expect(history.getByRole('listitem')).not.toContainText('••••');
  await page.getByTestId('topup-open').click();
  await page.getByTestId('card-number').fill('4242424242424242');
  await page.getByTestId('card-expiry').fill('12/' + String(new Date().getFullYear() + 2).slice(-2));
  await page.getByTestId('card-cvc').fill('123');
  await page.getByTestId('topup-continue').click();
  await page.getByTestId('otp-input').fill('123456');
  await page.getByTestId('otp-submit').click();
  await expect(page.getByTestId('topup-status')).toContainText('Checking');
  const restored = page.waitForResponse(
    (response) => response.request().method() === 'GET' && response.url().endsWith('/api/wallet/top-ups/' + id),
  );
  await page.reload();
  expect((await restored).ok()).toBeTruthy();
  await expect(page.getByTestId('topup-status')).toContainText('Checking');
  await expect(page.getByTestId('topup-open')).toBeDisabled();
  completed = true;
  await expect(page.getByTestId('topup-status')).toContainText('completed', { timeout: 10000 });
  await expect(page.getByTestId('topup-open')).toBeEnabled();
  expect(posts).toBe(1);
});

// Every money-moving request below is stubbed in the browser, so these cases never change a wallet.

const OTHER_EMAIL = 'lab-marketing-001@example.test';
const CARD = { id: 'card-stub-1', brand: 'VISA', last4: '1111', expMonth: 12, expYear: 2031 };

const unavailable = (route: Route) =>
  route.fulfill({
    status: 503,
    json: {
      error: {
        code: 'DEPENDENCY_UNAVAILABLE',
        message: 'Unavailable',
        requestId: 'wallet-stub',
        retryable: true,
        details: [],
      },
    },
  });

type Stub = { posted: string[]; looked: string[]; cardListDown: boolean; cards: (typeof CARD)[] };

async function stubWallet(page: Page, onPost: 'complete' | 'lose' = 'complete'): Promise<Stub> {
  const stub: Stub = { posted: [], looked: [], cardListDown: false, cards: [] };
  await page.route('**/api/wallet/top-ups', (route) => {
    const { topUpId, amount } = route.request().postDataJSON();
    stub.posted.push(topUpId);
    if (onPost === 'lose') return route.abort('connectionreset');
    return route.fulfill({ status: 201, json: { topUpId, amount, status: 'COMPLETED' } });
  });
  await page.route('**/api/wallet/top-ups/*', (route) => {
    const topUpId = route.request().url().split('/').pop()!;
    stub.looked.push(topUpId);
    return route.fulfill({ json: { topUpId, amount: 100, status: 'COMPLETED' } });
  });
  await page.route('**/api/wallet/payment-methods', (route) => {
    if (route.request().method() === 'POST') {
      stub.cards.push(CARD);
      return route.fulfill({ status: 201, json: CARD });
    }
    return stub.cardListDown ? unavailable(route) : route.fulfill({ json: { items: stub.cards } });
  });
  await page.route('**/api/wallet/payment-methods/*', (route) => {
    stub.cards = [];
    return route.fulfill({ status: 204, body: '' });
  });
  return stub;
}

async function openWallet(page: Page) {
  await page.goto('/');
  await signInThroughHeader(page);
  await page.goto('/wallet');
  await expect(page.getByTestId('topup-open')).toBeEnabled();
}

async function fillCard(page: Page) {
  await page.getByTestId('card-number').fill('4242424242424242');
  await page.getByTestId('card-expiry').fill('12/' + String(new Date().getFullYear() + 2).slice(-2));
  await page.getByTestId('card-cvc').fill('123');
}

/** From an open drawer on the amount step to a submitted code. */
async function confirmTopUp(page: Page) {
  await fillCard(page);
  await page.getByTestId('topup-continue').click();
  await page.getByTestId('otp-input').fill('123456');
  await page.getByTestId('otp-submit').click();
}

for (const fault of ['full', 'blocked'] as const) {
  test(`UI-WALLET-STORAGE ${fault} storage stops the top-up before it is sent and allows a retry`, async ({ page }) => {
    await installStorageFaults(page, 'wallet:pending:');
    const stub = await stubWallet(page);
    await openWallet(page);
    await setStorageFault(page, fault);

    await page.getByTestId('topup-open').click();
    await confirmTopUp(page);
    await expect(page.getByTestId('topup-result')).toContainText('Top-up not sent');
    expect(stub.posted).toHaveLength(0);

    await page.getByTestId('topup-close').click();
    await expect(page.getByTestId('topup-drawer')).toBeHidden();

    await setStorageFault(page, 'none');
    await page.getByTestId('topup-open').click();
    await confirmTopUp(page);
    await expect(page.getByTestId('topup-result')).toContainText('Thank you');
    expect(stub.posted).toHaveLength(1);
  });
}

test('UI-WALLET-STORAGE a completed top-up stays completed when its saved id cannot be deleted', async ({ page }) => {
  await installStorageFaults(page, 'wallet:pending:');
  const stub = await stubWallet(page);
  await openWallet(page);
  await setStorageFault(page, 'undeletable');

  await page.getByTestId('topup-open').click();
  await confirmTopUp(page);
  await expect(page.getByTestId('topup-result')).toContainText('Thank you');
  await page.getByTestId('topup-done').click();

  // The finished id is still saved, but it must not lock the button for the rest of the visit.
  await page.getByTestId('topup-open').click();
  await expect(page.getByTestId('topup-drawer')).toBeVisible();
  await page.getByTestId('topup-close').click();

  await page.reload();
  await expect(page.getByTestId('topup-status')).toContainText('completed');
  expect(stub.posted).toHaveLength(1);
  // The dev server runs effects twice, so the same id can be looked up more than once.
  expect(new Set(stub.looked)).toEqual(new Set(stub.posted));
});

test('UI-WALLET-STORAGE a lost answer is recovered with the same id even when the id cannot be deleted', async ({
  page,
}) => {
  await installStorageFaults(page, 'wallet:pending:');
  const stub = await stubWallet(page, 'lose');
  await openWallet(page);
  await setStorageFault(page, 'undeletable');

  await page.getByTestId('topup-open').click();
  await confirmTopUp(page);
  await expect(page.getByTestId('topup-status')).toContainText('completed');
  await page.reload();
  await expect(page.getByTestId('topup-status')).toContainText('completed');

  expect(stub.posted).toHaveLength(1);
  expect(new Set(stub.looked)).toEqual(new Set(stub.posted));
});

test('UI-WALLET-STALE a failed account reload after a top-up warns and can be retried without paying again', async ({
  page,
}) => {
  const stub = await stubWallet(page);
  await openWallet(page);
  let accountDown = true;
  await page.route('**/api/account-info', (route) => (accountDown ? unavailable(route) : route.fallback()));

  await page.getByTestId('topup-open').click();
  await confirmTopUp(page);
  await expect(page.getByTestId('topup-result')).toContainText('Thank you');
  await page.getByTestId('topup-done').click();
  await expect(page.getByTestId('account-stale-warning')).toBeVisible();

  accountDown = false;
  await page.getByTestId('account-refresh').click();
  await expect(page.getByTestId('account-stale-warning')).toBeHidden();
  expect(stub.posted).toHaveLength(1);
});

test('UI-WALLET-STALE a failed card list reload after adding and removing a card warns and can be retried', async ({
  page,
}) => {
  const stub = await stubWallet(page);
  await openWallet(page);

  stub.cardListDown = true;
  await page.getByTestId('add-card-page').click();
  await fillCard(page);
  await page.getByTestId('card-save').click();
  await expect(page.getByTestId('methods-stale-warning')).toBeVisible();
  stub.cardListDown = false;
  await page.getByTestId('methods-reload').click();
  await expect(page.getByTestId('saved-card-' + CARD.id)).toBeVisible();
  await expect(page.getByTestId('methods-stale-warning')).toBeHidden();

  stub.cardListDown = true;
  await page.getByTestId('delete-card-' + CARD.id).click();
  await expect(page.getByTestId('methods-stale-warning')).toBeVisible();
  stub.cardListDown = false;
  await page.getByTestId('methods-reload').click();
  await expect(page.getByTestId('payment-methods-empty')).toBeVisible();
  expect(stub.posted).toHaveLength(0);
});

test('UI-WALLET-STALE a late account answer for the previous user does not replace the new one', async ({ page }) => {
  // The second account has not verified its identity; keep that popup out of the way.
  await page.addInitScript(() => sessionStorage.setItem('pokemart_kyc_prompt_dismissed', 'lab-marketing-001'));
  await stubWallet(page);
  await openWallet(page);
  let mode: 'down' | 'hold' | 'pass' = 'down';
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/api/account-info', async (route) => {
    if (mode === 'down') return unavailable(route);
    if (mode === 'pass') return route.fallback();
    mode = 'pass';
    const response = await route.fetch();
    const body = await response.json();
    await held;
    return route.fulfill({ response, json: { ...body, wallet: { ...body.wallet, balance: 424242 } } });
  });

  await page.getByTestId('topup-open').click();
  await confirmTopUp(page);
  await page.getByTestId('topup-done').click();
  mode = 'hold';
  await page.getByTestId('account-refresh').click();
  await signOutThroughHeader(page);
  await signInThroughHeader(page, OTHER_EMAIL);

  const late = page.waitForResponse((response) => response.url().endsWith('/api/account-info'));
  release();
  await late;
  await page.getByTestId('wallet-balance-toggle').click();
  await expect(page.getByTestId('wallet-page-balance')).not.toContainText('424,242');
});
