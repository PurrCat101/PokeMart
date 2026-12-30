import { APIRequestContext } from '@playwright/test';
import { expect, test as base } from './databaseFixture';
import { testConfig } from '../../index';
import { newPurchaseId } from '../utils/purchaseId';
import { MySQLConnection } from '../models/MySQL/MySQLConnection';
import { resetRealTestState } from '../utils/resetRealTestState';

import { ShippingMockService } from '../services/shippingMockService';
import { ShippingWorker } from '../../../apps/pokemart-api/src/shipping-worker';

type ApiFixtures = {
  realTestState: void;
  wireMockState: void;
  bffRequest: APIRequestContext;
  shippingMock: ShippingMockService;
  /** A shipping worker against a reset shipping mock in `success` mode. The mock is reset again afterwards. */
  shippingWorker: ShippingWorker;
  testEnvironment: {
    userId: string;
    pokemonId: number;
    pageSize: number;
    walletBalance: number;
    purchaseId: () => string;
  };
};

export const test = base.extend<ApiFixtures>({
  realTestState: [
    async ({}, use, testInfo) => {
      if (testInfo.project.name === 'switch-mock' || testInfo.project.name === 'real-state-setup') {
        await use();
        return;
      }

      const database = new MySQLConnection();
      try {
        await resetRealTestState(database);
        await use();
      } finally {
        await database.close();
      }
    },
    { auto: true },
  ],
  // The mock keeps state (wallet before and after a purchase), so every mock test starts from the beginning.
  wireMockState: [
    async ({ bffRequest }, use, testInfo) => {
      if (testInfo.project.name === 'switch-mock') {
        const response = await bffRequest.post('/__admin/scenarios/reset');
        expect(response.ok()).toBeTruthy();
      }
      await use();
    },
    { auto: true },
  ],
  shippingWorker: async ({ shippingMock }, use) => {
    await shippingMock.reset();
    await shippingMock.setMode('success');
    const worker = new ShippingWorker({
      shippingBaseUrl: testConfig.shippingMockBaseUrl,
      requestTimeoutMs: 1000,
      maxAttempts: 3,
      batchSize: 10,
      backoffBaseMs: 50,
      backoffMaxMs: 200,
    });
    try {
      await use(worker);
    } finally {
      await worker.close();
      await shippingMock.reset();
    }
  },
  shippingMock: async ({ playwright }, use) => {
    const context = await playwright.request.newContext({
      baseURL: testConfig.shippingMockBaseUrl,
    });
    const service = new ShippingMockService(context, testConfig.shippingMockBaseUrl);
    try {
      await use(service);
    } finally {
      await context.dispose();
    }
  },
  bffRequest: async ({ playwright, request }, use, testInfo) => {
    const isWireMock = testInfo.project.name === 'switch-mock';
    const isInternalApi = testInfo.project.name === 'pokeapi';
    const baseURL = isWireMock
      ? testConfig.wiremockBaseUrl
      : isInternalApi
        ? testConfig.pokemartApiBaseUrl
        : testConfig.bffBaseUrl;
    let accessToken = 'wiremock-test-token';
    if (!isWireMock) {
      const loginPath = isInternalApi ? '/pokemart/v1/auth/login' : '/api/auth/login';
      const login = await request.post(loginPath, {
        data: { email: testConfig.auth.email, password: testConfig.auth.password },
      });
      if (!login.ok())
        throw new Error(`Test authentication failed with HTTP ${login.status()}. Check the configured test account.`);
      const body = (await login.json()) as { accessToken?: unknown };
      if (typeof body.accessToken !== 'string')
        throw new Error('Test authentication response did not include an access token.');
      accessToken = body.accessToken;
    }
    const context = await playwright.request.newContext({
      baseURL,
      extraHTTPHeaders: { Authorization: `Bearer ${accessToken}` },
    });
    try {
      await use(context);
    } finally {
      await context.dispose();
    }
  },
  testEnvironment: async ({}, use) => {
    const { userId, pokemonId, pageSize, walletBalance } = testConfig.environments.real;
    await use({ userId, pokemonId, pageSize, walletBalance, purchaseId: newPurchaseId });
  },
});

export { expect };
