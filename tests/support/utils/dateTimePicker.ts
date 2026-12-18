import type { Page } from '@playwright/test';

/**
 * Sets a back office date picker. `testId` is `campaign-start` or `campaign-end`; `value` is Bangkok time as
 * `YYYY-MM-DDTHH:mm`. The picker changes nothing until Apply is pressed, so this presses it.
 */
export async function pickDateTime(page: Page, testId: 'campaign-start' | 'campaign-end', value: string) {
  await page.getByTestId(`${testId}-trigger`).click();
  await page.getByTestId(`${testId}-popover`).getByRole('textbox').fill(value.replace('T', ' '));
  await page.getByTestId(`${testId}-apply`).click();
}
