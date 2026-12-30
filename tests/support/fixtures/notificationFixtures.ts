import { APIRequestContext } from '@playwright/test';
import { test as base } from './apiFixtures';
import { testConfig } from '../../index';
import { NotificationProviderService } from '../services/notificationProvider';
import * as lab from '../utils/notificationLab';

type NotificationFixtures = {
  /**
   * The notification provider mock, reset and with every earlier event already handled, so a test can count sends from
   * zero. Put back to `success` mode afterwards.
   */
  provider: NotificationProviderService;
};

export const test = base.extend<NotificationFixtures>({
  provider: async ({ playwright, database }, use) => {
    const context: APIRequestContext = await playwright.request.newContext({
      baseURL: testConfig.notificationProviderBaseUrl,
    });
    const provider = new NotificationProviderService(context);
    try {
      await provider.reset();
      // Earlier suites may still have events on the way. Let them finish before the test starts counting.
      await lab.waitUntilQuiet(database, provider);
      // Reset again: the sentinel of waitUntilQuiet is itself counted by the provider.
      await provider.reset();
      await use(provider);
    } finally {
      await provider.setMode('success');
      await context.dispose();
    }
  },
});

export { expect } from './apiFixtures';
