import mysql from 'mysql2/promise';
import { randomUUID } from 'node:crypto';
import { kycUsers } from '../../support/data/kycUsers';
import { expect, test } from '../../support/fixtures/apiFixtures';
import { testConfig } from '../../index';
import { pickDateTime } from '../../support/utils/dateTimePicker';
test('member sees half-year progress and own claims without reviewer controls', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('sign-in').click();
  await page.getByTestId('login-email').fill(testConfig.auth.email);
  await page.getByTestId('login-password').fill(testConfig.auth.password);
  await page.getByTestId('login-submit').click();
  await expect(page.getByTestId('wallet-menu-button')).toBeVisible();
  await page.getByTestId('profile-menu-button').click();
  await page.getByTestId('profile-menu-account').click();
  await expect(page).toHaveURL(/\/account$/);
  await expect(page.getByTestId('membership-tier')).toBeVisible();
  await expect(page.getByText(/eligible spend this half-year/i)).toBeVisible();
  await expect(page.getByText('Review claims')).toHaveCount(0);
  await expect(page.getByTestId('account-claims').getByText('No claims.')).toBeVisible();
  // The list refreshes itself when the user returns to the tab, so a customer has no manual refresh button.
  await expect(page.getByText('Refresh list')).toHaveCount(0);
  // Membership is a dashboard, not a setting.
  await page.goto('/settings');
  await expect(page.getByTestId('settings-security')).toBeVisible();
  await expect(page.getByTestId('account-membership')).toHaveCount(0);
});

test('marketing saves a tier campaign with Bangkok dates and different coupon counts', async ({ page }) => {
  const admin = kycUsers['none-item'];
  const pool = mysql.createPool(testConfig.mysql);
  const name = 'UI-' + randomUUID();
  let granted = false;
  try {
    await pool.execute("INSERT INTO admin_roles VALUES (?,'MARKETING')", [admin.userId]);
    granted = true;
    await page.goto('/');
    await page.getByTestId('sign-in').click();
    await page.getByTestId('login-email').fill(admin.email);
    await page.getByTestId('login-password').fill(testConfig.auth.password);
    await page.getByTestId('login-submit').click();
    await expect(page.getByTestId('wallet-menu-button')).toBeVisible();
    await page.goto('/admin/promotions');
    await page.getByRole('button', { name: 'Maybe later' }).click();
    await page.getByLabel('Campaign name').fill(name);
    await page.getByRole('combobox', { name: 'Offer' }).selectOption('TIER');
    await pickDateTime(page, 'campaign-start', '2027-01-01T00:00');
    await pickDateTime(page, 'campaign-end', '2027-02-01T00:00');
    await page.getByLabel('Amount or basis points').fill('50');
    await page.getByLabel('Issue schedule').selectOption('MONTHLY');
    await page.getByLabel('GOLD coupons').fill('5');
    await page.getByRole('button', { name: 'Save draft' }).click();
    await expect(page.getByText(name + ' · DRAFT')).toBeVisible();
    const [records] = await pool.query<mysql.RowDataPacket[]>(
      "SELECT config FROM promotions WHERE config->>'$.name'=?",
      [name],
    );
    expect(records[0].config).toMatchObject({
      startsAt: '2027-01-01T00:00+07:00',
      schedule: 'MONTHLY',
      issueTime: '00:05',
      grants: [1, 2, 5],
    });
  } finally {
    if (granted) await pool.execute('DELETE FROM admin_roles WHERE user_id=?', [admin.userId]);
    await pool.execute("DELETE FROM promotions WHERE config->>'$.name'=?", [name]);
    await pool.end();
  }
});
