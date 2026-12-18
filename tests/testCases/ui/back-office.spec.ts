import mysql from 'mysql2/promise';
import { randomUUID } from 'node:crypto';
import type { Page } from '@playwright/test';
import { expect, test } from '../../support/fixtures/apiFixtures';
import { testConfig } from '../../index';
import { pickDateTime } from '../../support/utils/dateTimePicker';

// The back office lives on its own pages under /admin (specs/18-back-office.md). What a person sees depends on the
// role in admin_roles. The accounts are seeded: lab-marketing-001 (MARKETING) and lab-admin-001 (ADMIN). lab-user-001
// is a plain customer.

async function signIn(page: Page, email: string) {
  await page.goto('/');
  await page.getByTestId('sign-in').click();
  await page.getByTestId('login-email').fill(email);
  await page.getByTestId('login-password').fill(testConfig.auth.password);
  await page.getByTestId('login-submit').click();
  await expect(page.getByTestId('wallet-menu-button')).toBeVisible();
  await dismissVerificationPrompt(page);
}

/** Accounts at KYC level 0 get a one-time prompt that covers the page. It appears a moment after the page loads. */
async function dismissVerificationPrompt(page: Page) {
  await page.getByRole('button', { name: 'Maybe later' }).click({ timeout: 3_000 }).catch(() => undefined);
}

async function openAdmin(page: Page, path: string) {
  await page.goto(path);
  await dismissVerificationPrompt(page);
}

test('BO-001 a customer has no back office link and /admin says no access', async ({ page }) => {
  await signIn(page, testConfig.auth.email);
  await page.getByTestId('profile-menu-button').click();
  await expect(page.getByTestId('profile-menu-settings')).toBeVisible();
  await expect(page.getByTestId('profile-menu-back-office')).toHaveCount(0);
  await openAdmin(page, '/admin/promotions');
  await expect(page.getByTestId('admin-forbidden')).toBeVisible();
  await expect(page.getByTestId('admin-shell')).toHaveCount(0);
});

test('BO-002 marketing manages promotions and coupon runs but is not offered claims', async ({ page }) => {
  await signIn(page, 'lab-marketing-001@example.test');
  await page.getByTestId('profile-menu-button').click();
  await expect(page.getByTestId('profile-menu-back-office')).toBeVisible();
  await openAdmin(page, '/admin/promotions');
  await expect(page.getByTestId('admin-role')).toHaveText('MARKETING');
  await expect(page.getByTestId('admin-nav-promotions')).toBeVisible();
  await expect(page.getByTestId('admin-nav-coupon-runs')).toBeVisible();
  await expect(page.getByTestId('admin-nav-claims')).toHaveCount(0);

  await page.getByTestId('admin-nav-coupon-runs').click();
  await expect(page).toHaveURL(/\/admin\/coupon-runs$/);
  await expect(page.getByRole('button', { name: 'Refresh runs' })).toBeVisible();

  await openAdmin(page, '/admin/claims');
  await expect(page.getByTestId('admin-claims-forbidden')).toBeVisible();
});

test('BO-003 an admin also sees the claims queue', async ({ page }) => {
  await signIn(page, 'lab-admin-001@example.test');
  await openAdmin(page, '/admin');
  await expect(page).toHaveURL(/\/admin\/promotions$/);
  await expect(page.getByTestId('admin-role')).toHaveText('ADMIN');
  await page.getByTestId('admin-nav-claims').click();
  await expect(page).toHaveURL(/\/admin\/claims$/);
  await expect(page.getByText('Review claims')).toBeVisible();
});

test('BO-004 include and exclude are searchable multi-selects joined with OR', async ({ page }) => {
  test.setTimeout(45_000);
  const name = 'UI-BO-' + randomUUID();
  const pool = mysql.createPool(testConfig.mysql);
  try {
    await signIn(page, 'lab-marketing-001@example.test');
    await openAdmin(page, '/admin/promotions');
    await page.getByLabel('Campaign name').fill(name);
    await pickDateTime(page, 'campaign-start', '2027-01-01T00:00');
    await pickDateTime(page, 'campaign-end', '2027-02-01T00:00');
    await page.getByLabel('Amount or basis points').fill('50');

    const include = page.getByTestId('campaign-include');
    const exclude = page.getByTestId('campaign-exclude');
    // The form starts with "Everything" included. Replace it with two different kinds of target (OR).
    await include.getByRole('button', { name: 'Remove Everything' }).click();
    await include.getByRole('combobox').fill('pika');
    await include.getByRole('option', { name: 'pikachu · Pokémon #25' }).click();
    await include.getByRole('combobox').fill('fire');
    await include.getByRole('option', { name: 'Pokémon type: fire' }).click();
    await expect(include.getByTestId('campaign-include-chip')).toHaveCount(2);

    // A picked target is not offered again, and Enter picks the highlighted option instead of submitting the form.
    await include.getByRole('combobox').fill('fire');
    await expect(include.getByRole('option', { name: 'Pokémon type: fire' })).toHaveCount(0);
    await include.getByRole('combobox').fill('');

    await exclude.getByRole('combobox').fill('special-balls');
    await expect(exclude.getByRole('option', { name: 'Item category: special-balls' })).toBeVisible();
    await exclude.getByRole('combobox').press('Enter');
    await expect(exclude.getByTestId('campaign-exclude-chip')).toHaveCount(1);

    await page.getByRole('button', { name: 'Save draft' }).click();
    await expect(page.getByText(name + ' · DRAFT')).toBeVisible();
    const [records] = await pool.query<mysql.RowDataPacket[]>("SELECT config FROM promotions WHERE config->>'$.name'=?", [name]);
    expect(records[0].config).toMatchObject({ include: ['pokemon:25', 'type:fire'], exclude: ['category:special-balls'] });
  } finally {
    await pool.execute("DELETE FROM promotions WHERE config->>'$.name'=?", [name]);
    await pool.end();
  }
});

test('BO-005 a campaign needs at least one include target', async ({ page }) => {
  await signIn(page, 'lab-marketing-001@example.test');
  await openAdmin(page, '/admin/promotions');
  await page.getByLabel('Campaign name').fill('UI-BO-empty-' + randomUUID());
  await pickDateTime(page, 'campaign-start', '2027-01-01T00:00');
  await pickDateTime(page, 'campaign-end', '2027-02-01T00:00');
  await page.getByLabel('Amount or basis points').fill('50');
  await page.getByTestId('campaign-include').getByRole('button', { name: 'Remove Everything' }).click();
  await page.getByRole('button', { name: 'Save draft' }).click();
  await expect(page.getByText('Choose at least one product, type or category to include.')).toBeVisible();
});

test('BO-006 the date picker applies only on Apply, and the form is split into New campaign and Campaigns tabs', async ({ page }) => {
  await signIn(page, 'lab-marketing-001@example.test');
  await openAdmin(page, '/admin/promotions');
  await expect(page.getByRole('tab', { name: 'New campaign' })).toHaveAttribute('aria-selected', 'true');

  const start = page.getByTestId('campaign-start');
  await expect(start.getByTestId('campaign-start-value')).toHaveText('Choose date and time');

  // Cancel throws the draft away.
  await start.getByTestId('campaign-start-trigger').click();
  await start.getByRole('textbox').fill('2027-03-05 09:30');
  await start.getByTestId('campaign-start-cancel').click();
  await expect(start.getByTestId('campaign-start-value')).toHaveText('Choose date and time');

  // Choosing a day and time changes nothing until Apply.
  await start.getByTestId('campaign-start-trigger').click();
  await start.getByRole('textbox').fill('2027-03-05 09:30');
  await expect(start.getByTestId('campaign-start-value')).toHaveText('Choose date and time');
  await start.getByTestId('campaign-start-apply').click();
  await expect(start.getByTestId('campaign-start-value')).toHaveText('5 Mar 2027, 09:30');

  // A malformed value cannot be applied.
  await start.getByTestId('campaign-start-trigger').click();
  await start.getByRole('textbox').fill('05/03/2027');
  await expect(start.getByTestId('campaign-start-apply')).toBeDisabled();
  await start.getByTestId('campaign-start-cancel').click();

  // The end must come after the start.
  await page.getByLabel('Campaign name').fill('UI-BO-dates-' + randomUUID());
  await page.getByLabel('Amount or basis points').fill('50');
  await pickDateTime(page, 'campaign-end', '2027-03-01T00:00');
  await page.getByRole('button', { name: 'Save draft' }).click();
  await expect(page.getByText('The end must be after the start.')).toBeVisible();

  await page.getByRole('tab', { name: /^Campaigns/ }).click();
  await expect(page.getByTestId('promotion-list')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Save draft' })).toHaveCount(0);
});
