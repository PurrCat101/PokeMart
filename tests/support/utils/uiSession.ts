import type { Page } from '@playwright/test';
import { testConfig } from '../../index';
import { expect } from '../fixtures/apiFixtures';

export async function signInThroughHeader(page: Page, email = testConfig.auth.email): Promise<void> {
  await page.getByTestId('sign-in').click();
  await page.getByTestId('login-email').fill(email);
  await page.getByTestId('login-password').fill(testConfig.auth.password);
  await page.getByTestId('login-submit').click();
  await expect(page.getByTestId('login-dialog')).toBeHidden();
}

export async function signOutThroughHeader(page: Page): Promise<void> {
  await page.getByTestId('profile-menu-button').click();
  await page.getByTestId('sign-out').click();
  await expect(page.getByTestId('sign-in')).toBeVisible();
}
