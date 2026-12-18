import { expect, test } from '../../support/fixtures/apiFixtures';
import { testConfig } from '../../index';

test('wallet follows the same top-up after a lost response and reload', async ({ page }) => {
  test.setTimeout(60000);
  let id = '';
  let posts = 0;
  let completed = false;
  await page.route('**/api/wallet/top-ups', route => {
    posts++;
    id = route.request().postDataJSON().topUpId;
    return route.abort();
  });
  await page.route('**/api/wallet/top-ups/*', route => {
    expect(route.request().url()).toContain('/top-ups/' + id);
    return route.fulfill({ json: { topUpId: id, amount: 100, status: completed ? 'COMPLETED' : 'UNKNOWN' } });
  });
  await page.route('**/api/wallet/payment-methods', route => route.fulfill({ json: { items: [] } }));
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
  await history.getByRole('button', {name:'Filter'}).click();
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
  const restored = page.waitForResponse(response =>
    response.request().method() === 'GET' && response.url().endsWith('/api/wallet/top-ups/' + id));
  await page.reload();
  expect((await restored).ok()).toBeTruthy();
  await expect(page.getByTestId('topup-status')).toContainText('Checking');
  await expect(page.getByTestId('topup-open')).toBeDisabled();
  completed = true;
  await expect(page.getByTestId('topup-status')).toContainText('completed', { timeout: 10000 });
  await expect(page.getByTestId('topup-open')).toBeEnabled();
  expect(posts).toBe(1);
});
