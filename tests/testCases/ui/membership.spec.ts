import { expect, test } from '../../support/fixtures/apiFixtures';
import { testConfig } from '../../index';
test('member sees half-year progress and own claims without reviewer controls', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('sign-in').click();
  await page.getByTestId('login-email').fill(testConfig.auth.email);
  await page.getByTestId('login-password').fill(testConfig.auth.password);
  await page.getByTestId('login-submit').click();
  await expect(page.getByTestId('wallet-menu-button')).toBeVisible();
  await page.goto('/settings');
  await expect(page.getByText(/eligible this half-year/)).toBeVisible();
  await expect(page.getByText('Review claims')).toHaveCount(0);
  await page.getByText('My claims', { exact: true }).click();
  await expect(page.getByText('Refresh list')).toBeVisible();
});
