import type { Page } from '@playwright/test';
import { expect, test } from '@playwright/test';
import { testConfig } from '../../index';
import { MySQLConnection } from '../../support/models/MySQL/MySQLConnection';
import { body, closeBag, newCheckoutId, openBag } from '../../support/utils/checkoutBag';

// NOI-010: the inbox in the real browser. A purchase makes the bell's count go up, the list shows it, and marking it
// read lowers the count while the entry stays in the list (specs/13-notifications.md, section 14).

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
  await expect(page.getByTestId('notification-bell')).toBeVisible();
}

/** The bell's unread count; no badge means zero. */
async function unreadCount(page: Page): Promise<number> {
  const badge = page.getByTestId('notification-unread-count');
  if ((await badge.count()) === 0) return 0;
  return Number((await badge.innerText()).trim());
}

async function bffToken(request: import('@playwright/test').APIRequestContext): Promise<string> {
  const login = await request.post(`${testConfig.bffBaseUrl}/api/auth/login`, {
    data: { email: testConfig.auth.email, password: testConfig.auth.password },
  });
  expect(login.ok()).toBe(true);
  return ((await login.json()) as { accessToken: string }).accessToken;
}

test('NOI-010 a purchase raises the unread count; reading clears it and keeps the entry', async ({ page, request }) => {
  const database = new MySQLConnection();
  const bag = await openBag({ userId: testConfig.environments.real.userId, pokemonId: testConfig.environments.real.pokemonId });
  try {
    await signIn(page);
    const before = await unreadCount(page);

    // The purchase itself is made through the API (same BFF the web app calls); the UI is what this test checks.
    const token = await bffToken(request);
    const checkoutId = newCheckoutId(bag);
    const checkout = await request.post(`${testConfig.bffBaseUrl}/api/checkouts`, {
      headers: { Authorization: `Bearer ${token}` },
      data: body(bag, checkoutId),
    });
    expect(checkout.status()).toBe(201);

    await expect.poll(() => unreadCount(page), { timeout: 30_000 }).toBeGreaterThan(before);

    await page.getByTestId('notification-bell').click();
    const panel = page.getByTestId('notification-panel');
    await expect(panel).toBeVisible();
    await expect(panel.getByTestId('notification-item').filter({ hasText: 'คำสั่งซื้อสำเร็จ' }).first()).toHaveAttribute('data-unread', 'true');

    const countBeforeRead = await unreadCount(page);
    await panel.getByTestId('notification-mark-read').first().click();
    await expect.poll(() => unreadCount(page)).toBe(countBeforeRead - 1);

    await panel.getByTestId('notification-mark-all').click();
    await expect(page.getByTestId('notification-unread-count')).toHaveCount(0);
    const items = panel.getByTestId('notification-item');
    await expect(items.first()).toBeVisible();
    await expect(panel.getByTestId('notification-item').filter({ hasText: 'คำสั่งซื้อสำเร็จ' }).first()).toHaveAttribute('data-unread', 'false');
  } finally {
    await closeBag(bag);
    await database.close();
  }
});
