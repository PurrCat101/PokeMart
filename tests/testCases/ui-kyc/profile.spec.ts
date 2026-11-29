import { Page } from '@playwright/test';
import { expect, test } from '../../support/fixtures/kycFixtures';
import { KycScenario, kycUsers } from '../../support/data/kycUsers';
import { testConfig } from '../../index';

// Checks on the account menu, Settings and Wallet. They reuse accounts whose KYC record these tests never change,
// except the top-up test, which uses its own account.

async function signIn(page: Page, scenario: KycScenario): Promise<void> {
  await page.addInitScript(() => {
    if (sessionStorage.getItem('e2e_storage_cleared')) return;
    sessionStorage.setItem('e2e_storage_cleared', '1');
    localStorage.removeItem('pokemart_cart');
    localStorage.removeItem('pokemart_token');
  });
  await page.goto('/');
  await expect(page.getByTestId('app-shell')).toBeVisible();
  await page.getByTestId('sign-in').click();
  await page.getByTestId('login-email').fill(kycUsers[scenario].email);
  await page.getByTestId('login-password').fill(testConfig.auth.password);
  await page.getByTestId('login-submit').click();
  await expect(page.getByTestId('login-dialog')).toBeHidden();
  await expect(page.getByTestId('wallet-menu-button')).toBeVisible();
}

test('PROFILE-UI-001 the balance stays hidden in the header until the wallet menu opens, and the menu links to the wallet', async ({ page, kycAccount }) => {
  await kycAccount('basic-item');
  await signIn(page, 'basic-item');

  // Nothing private on screen by default, and no KYC badge in the navbar.
  await expect(page.getByTestId('wallet-balance')).toHaveCount(0);
  await expect(page.getByTestId('app-header')).not.toContainText('₽');
  await expect(page.getByTestId('header-kyc-badge')).toHaveCount(0);

  await page.getByTestId('wallet-menu-button').click();
  await expect(page.getByTestId('wallet-balance')).toHaveText(/^₽ [\d,]+$/);

  await page.keyboard.press('Escape');
  await expect(page.getByTestId('wallet-menu')).toBeHidden();

  await page.getByTestId('wallet-menu-button').click();
  await page.getByTestId('wallet-menu-open').click();
  await expect(page).toHaveURL(/\/wallet$/);
  await expect(page.getByTestId('wallet-menu')).toBeHidden();
  await expect(page.getByTestId('wallet-view')).toBeVisible();
});

test('PROFILE-UI-002 the account menu shows the email and verification level, and Settings shows only security', async ({ page, kycAccount }) => {
  await kycAccount('basic-item');
  await signIn(page, 'basic-item');

  await page.getByTestId('profile-menu-button').click();
  await expect(page.getByTestId('profile-menu-email')).toHaveText(kycUsers['basic-item'].email);
  await expect(page.getByTestId('profile-menu-level')).toHaveText('1');
  await expect(page.getByTestId('profile-menu-verify')).toHaveCount(0);

  await page.getByTestId('profile-menu-settings').click();
  await expect(page).toHaveURL(/\/settings$/);
  await expect(page.getByTestId('settings-security')).toBeVisible();
  await expect(page.getByTestId('settings-email')).toHaveText(kycUsers['basic-item'].email);
  await expect(page.getByTestId('settings-email-verification')).toHaveText('Coming soon');
  // Verification tiers and the balance are not part of Settings any more.
  await expect(page.getByTestId('profile-tier-1')).toHaveCount(0);
  await expect(page.getByTestId('wallet-balance')).toHaveCount(0);
});

test('PROFILE-UI-003 an unverified account can start verification from the account menu', async ({ page, kycAccount }) => {
  await kycAccount('ui-later');
  await signIn(page, 'ui-later');
  await page.getByTestId('kyc-prompt-later').click();

  await page.getByTestId('profile-menu-button').click();
  await expect(page.getByTestId('profile-menu-level')).toHaveText('0');
  await page.getByTestId('profile-menu-verify').click();
  await expect(page.getByTestId('kyc-view')).toBeVisible();
});

test('PROFILE-UI-004 Settings asks a signed-out visitor to sign in, and /profile leads to Settings', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.removeItem('pokemart_token');
  });
  await page.goto('/settings');
  await expect(page.getByTestId('settings-auth-required')).toBeVisible();
  await expect(page.getByTestId('profile-menu-button')).toHaveCount(0);

  await page.goto('/profile');
  await expect(page).toHaveURL(/\/settings$/);
});

async function fillCard(page: Page, number: string) {
  await page.getByTestId('card-number').fill(number);
  await page.getByTestId('card-expiry').fill('12/30');
  await page.getByTestId('card-cvc').fill('123');
}

test('WALLET-UI-001 a trainer with no saved card pays with a new card, without saving it', async ({ page, kycAccount }) => {
  await kycAccount('basic-item');
  await signIn(page, 'basic-item');
  await page.goto('/wallet');
  await page.getByTestId('wallet-menu-button').click();
  await page.getByTestId('wallet-menu-open').click();
  await expect(page).toHaveURL(/\/wallet$/);
  await expect(page.getByTestId('topup-card')).toBeVisible();

  await page.getByTestId('wallet-balance-toggle').click();
  const before = Number((await page.getByTestId('wallet-page-balance').innerText()).replace(/[^\d]/g, ''));

  await page.getByTestId('topup-open').click();
  await page.getByTestId('topup-preset-100').click();
  // No saved card: the new-card form is shown in the drawer, and saving is off by default.
  await expect(page.getByTestId('save-card-checkbox')).not.toBeChecked();
  await fillCard(page, '4242 4242 4242 4242');
  await page.getByTestId('topup-continue').click();
  await page.getByTestId('otp-input').fill('123456');
  await page.getByTestId('otp-submit').click();
  await expect(page.getByTestId('topup-result')).toContainText('Thank you for topping up');
  await page.getByTestId('topup-done').click();

  await expect(page.getByTestId('wallet-page-balance')).toHaveText(`₽ ${(before + 100).toLocaleString('en-US')}`);
  await expect(page.getByTestId('payment-methods-empty')).toBeVisible();
});

test('WALLET-UI-003 the test card 4000 0000 0000 0002 is declined when charged and the decline is reported in the drawer', async ({ page, kycAccount }) => {
  await kycAccount('basic-item');
  await signIn(page, 'basic-item');
  await page.goto('/wallet#top-up');

  await page.getByTestId('wallet-balance-toggle').click();
  const before = await page.getByTestId('wallet-page-balance').innerText();

  await page.getByTestId('topup-open').click();
  await page.getByTestId('topup-preset-100').click();
  await fillCard(page, '4000 0000 0000 0002');
  await page.getByTestId('save-card-checkbox').check();
  await page.getByTestId('topup-continue').click();
  await page.getByTestId('otp-input').fill('123456');
  await page.getByTestId('otp-submit').click();

  // Reported in the drawer, not on the wallet page. The drawer stays open so another card can be chosen.
  await expect(page.getByTestId('topup-drawer').getByTestId('topup-result')).toContainText('Payment declined');
  await expect(page.locator('[data-testid^="payment-method-"]')).toHaveCount(1);
  await expect(page.getByTestId('wallet-page-balance')).toHaveText(before);
});

test('WALLET-UI-004 a card number that is valid but not on the lab list is refused with a clear message', async ({ page, kycAccount }) => {
  await kycAccount('basic-item');
  await signIn(page, 'basic-item');
  await page.goto('/wallet#top-up');

  await page.getByTestId('topup-open').click();
  await page.getByTestId('topup-preset-100').click();
  await fillCard(page, '4111 1111 1111 1111');
  await page.getByTestId('topup-continue').click();
  await page.getByTestId('otp-input').fill('123456');
  await page.getByTestId('otp-submit').click();

  await expect(page.getByTestId('topup-result')).toContainText('not accepted in the lab');
  await expect(page.getByTestId('topup-drawer')).toBeVisible();
});

test('WALLET-UI-005 a card number that fails the check digit is rejected before the code step', async ({ page, kycAccount }) => {
  await kycAccount('basic-item');
  await signIn(page, 'basic-item');
  await page.goto('/wallet#top-up');

  await page.getByTestId('topup-open').click();
  await page.getByTestId('topup-preset-100').click();
  await fillCard(page, '4242 4242 4242 4241');
  await page.getByTestId('topup-continue').click();

  await expect(page.getByText('Enter a valid card number.')).toBeVisible();
  await expect(page.getByTestId('otp-input')).toHaveCount(0);
});

test('WALLET-UI-006 a trainer can add a card from the wallet page without topping up', async ({ page, kycAccount }) => {
  await kycAccount('basic-item');
  await signIn(page, 'basic-item');
  await page.goto('/wallet');
  // An unverified account may get the KYC prompt after sign-in; dismiss it if it shows.
  await page.getByTestId('kyc-prompt-later').click({ timeout: 2000 }).catch(() => undefined);

  await expect(page.getByTestId('payment-methods-empty')).toBeVisible();
  await page.getByTestId('add-card-page').click();
  await fillCard(page, '4242 4242 4242 4242');
  await page.getByTestId('card-save').click();

  await expect(page.getByTestId('payment-methods-list')).toContainText('4242');
  await expect(page.locator('[data-testid^="saved-card-"]')).toHaveCount(1);
});

test('WALLET-UI-007 a card saved from a top-up can be removed from the wallet', async ({ page, kycAccount }) => {
  await kycAccount('basic-item');
  await signIn(page, 'basic-item');
  await page.goto('/wallet#top-up');

  await page.getByTestId('topup-open').click();
  await page.getByTestId('topup-preset-100').click();
  await fillCard(page, '5555 5555 5555 4444');
  await page.getByTestId('save-card-checkbox').check();
  await page.getByTestId('topup-continue').click();
  await page.getByTestId('otp-input').fill('123456');
  await page.getByTestId('otp-submit').click();
  await expect(page.getByTestId('topup-result')).toContainText('Thank you for topping up');
  await page.getByTestId('topup-done').click();

  await expect(page.locator('[data-testid^="saved-card-"]')).toHaveCount(1);
  await page.locator('[data-testid^="delete-card-"]').click();
  await expect(page.getByTestId('payment-methods-empty')).toBeVisible();
});

test('WALLET-UI-002 the amount field only accepts whole amounts within the limits', async ({ page, kycAccount }) => {
  await kycAccount('basic-item');
  await signIn(page, 'basic-item');
  await page.goto('/wallet');

  await page.getByTestId('topup-open').click();
  await page.getByTestId('topup-amount').fill('0');
  await expect(page.getByTestId('topup-continue')).toBeDisabled();
  await page.getByTestId('topup-amount').fill('10001');
  await expect(page.getByTestId('topup-continue')).toBeDisabled();
  await page.getByTestId('topup-amount').fill('250');
  await expect(page.getByTestId('topup-continue')).toBeEnabled();
});
