import { expect, test } from '../../support/fixtures/apiFixtures';
import { testConfig } from '../../index';

// Browser session behavior after the refresh-token change (specs/14-auth-sessions.md, sections 6 and 9).
// The access token lives in memory, and the HttpOnly refresh cookie restores the session on reload.

async function signIn(page: import('@playwright/test').Page): Promise<void> {
  await page.goto('/');
  await page.getByTestId('sign-in').click();
  await page.getByTestId('login-email').fill(testConfig.auth.email);
  await page.getByTestId('login-password').fill(testConfig.auth.password);
  await page.getByTestId('login-submit').click();
  await expect(page.getByTestId('login-dialog')).toBeHidden();
  await expect(page.getByTestId('wallet-menu-button')).toBeVisible();
}

async function signOut(page: import('@playwright/test').Page): Promise<void> {
  await page.getByTestId('profile-menu-button').click();
  await page.getByTestId('sign-out').click();
}

test.describe('AUTH-RF browser session', () => {
  test('My Purchases appears only while signed in on desktop and mobile', async ({ page }) => {
    await page.goto('/orders');
    await expect(page.getByTestId('purchases-auth-required')).toBeVisible();
    const purchaseTabs = page.getByTestId(/^nav-orders(-mobile)?$/);
    await expect(purchaseTabs).toHaveCount(0);

    await signIn(page);
    await page.setViewportSize({ width: 1280, height: 800 });
    await expect(page.getByTestId('nav-orders')).toBeVisible();
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.getByTestId('nav-orders-mobile')).toBeVisible();

    await signOut(page);
    await expect(purchaseTabs).toHaveCount(0);
    await expect(page.getByTestId('nav-catalog-mobile')).toBeVisible();
  });

  test('AUTH-RF-13 a reload restores the signed-in session from the refresh cookie, without a token in localStorage', async ({
    page,
  }) => {
    await signIn(page);

    expect(await page.evaluate(() => localStorage.getItem('pokemart_token'))).toBeNull();
    const cookies = await page.context().cookies();
    expect(cookies.some((cookie) => cookie.name === 'pokemart_rt' && cookie.httpOnly)).toBe(true);

    await page.reload();
    await expect(page.getByTestId('wallet-menu-button')).toBeVisible();
    await expect(page.getByTestId('sign-in')).toHaveCount(0);
  });

  test('AUTH-RF-14 an expired access token is renewed once and the page keeps working', async ({ page }) => {
    await signIn(page);

    // Simulate an expired access token: the next authenticated call gets 401 once, then the refresh succeeds.
    let rejected = false;
    await page.route('**/api/account-info', async (route) => {
      if (!rejected) {
        rejected = true;
        return route.fulfill({
          status: 401,
          contentType: 'application/json',
          body: JSON.stringify({
            error: { code: 'UNAUTHORIZED', message: 'expired', requestId: 'ui-rf-14', retryable: false, details: [] },
          }),
        });
      }
      return route.continue();
    });

    await page.goto('/orders');
    await expect(page.getByTestId('wallet-menu-button')).toBeVisible();
    await expect(page.getByTestId('purchases-auth-required')).toHaveCount(0);
    expect(rejected).toBe(true);
  });

  test('AUTH-RF-15 signing out in one tab signs out the other tab of the same browser', async ({ browser }) => {
    const context = await browser.newContext({ baseURL: process.env.WEB_BASE_URL ?? 'http://localhost:4003' });
    try {
      const tabA = await context.newPage();
      const tabB = await context.newPage();
      await signIn(tabA);

      await tabB.goto('/');
      await expect(tabB.getByTestId('wallet-menu-button')).toBeVisible();

      await signOut(tabA);
      await expect(tabB.getByTestId('sign-in')).toBeVisible();
      await expect(tabB.getByTestId('wallet-menu-button')).toHaveCount(0);
    } finally {
      await context.close();
    }
  });
});
