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

test('WALLET-UI-001 a trainer tops up through the wallet page and the balance rises', async ({ page, kycAccount }) => {
  await kycAccount('ui-later');
  await signIn(page, 'ui-later');
  await page.getByTestId('kyc-prompt-later').click();

  await page.getByTestId('wallet-menu-button').click();
  await page.getByTestId('wallet-menu-topup').click();
  await expect(page).toHaveURL(/\/wallet#top-up$/);
  await expect(page.getByTestId('topup-card')).toBeVisible();

  await page.getByTestId('wallet-balance-toggle').click();
  const before = Number((await page.getByTestId('wallet-page-balance').innerText()).replace(/[^\d]/g, ''));

  await page.getByTestId('topup-preset-100').click();
  await page.getByTestId('topup-continue').click();
  // Card step: the lab simulator accepts any Luhn-valid card; nothing is charged and the card is not sent to the server.
  await page.getByTestId('card-name').fill('Lab Tester');
  await page.getByTestId('card-number').fill('4242 4242 4242 4242');
  await page.getByTestId('card-expiry').fill('12/30');
  await page.getByTestId('card-cvc').fill('123');
  await page.getByTestId('card-continue').click();
  // Code step: the lab's one-time code is shown on the page.
  await expect(page.getByTestId('otp-hint')).toHaveText('123456');
  await page.getByTestId('otp-input').fill('123456');
  await page.getByTestId('otp-submit').click();
  await expect(page.getByTestId('topup-result')).toContainText('Top-up complete');
  await expect(page.getByTestId('wallet-page-balance')).toHaveText(`₽ ${(before + 100).toLocaleString('en-US')}`);
});

test('WALLET-UI-003 the lab test card 4000 0000 0000 0002 is declined and the balance does not change', async ({ page, kycAccount }) => {
  await kycAccount('basic-item');
  await signIn(page, 'basic-item');
  await page.goto('/wallet#top-up');

  await page.getByTestId('wallet-balance-toggle').click();
  const before = await page.getByTestId('wallet-page-balance').innerText();

  await page.getByTestId('topup-preset-100').click();
  await page.getByTestId('topup-continue').click();
  await page.getByTestId('card-name').fill('Lab Tester');
  await page.getByTestId('card-number').fill('4000 0000 0000 0002');
  await page.getByTestId('card-expiry').fill('12/30');
  await page.getByTestId('card-cvc').fill('123');
  await page.getByTestId('card-continue').click();
  await page.getByTestId('otp-input').fill('123456');
  await page.getByTestId('otp-submit').click();

  await expect(page.getByTestId('topup-result')).toContainText('Payment declined');
  // The card step stays open so the trainer can change the card, and the balance is untouched.
  await expect(page.getByTestId('card-number')).toHaveValue('4000 0000 0000 0002');
  await expect(page.getByTestId('wallet-page-balance')).toHaveText(before);
});

test('WALLET-UI-002 the amount field only accepts whole amounts within the limits', async ({ page, kycAccount }) => {
  await kycAccount('basic-item');
  await signIn(page, 'basic-item');
  await page.goto('/wallet');

  await page.getByTestId('topup-amount').fill('0');
  await expect(page.getByTestId('topup-continue')).toBeDisabled();
  await page.getByTestId('topup-amount').fill('10001');
  await expect(page.getByTestId('topup-continue')).toBeDisabled();
  await page.getByTestId('topup-amount').fill('250');
  await expect(page.getByTestId('topup-continue')).toBeEnabled();
});
