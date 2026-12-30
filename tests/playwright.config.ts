import { defineConfig } from '@playwright/test';
import { testConfig } from './index';

export default defineConfig({
  testDir: './testCases',
  timeout: 15_000,
  fullyParallel: false,
  workers: 1,
  reporter: [
    ['list'],
    ['html', { open: 'never' }],
    ...(process.env.QA_ALLURE === '1'
      ? [['allure-playwright', { resultsDir: 'allure-results', detail: false }] as const]
      : []),
    // On GitHub, the job summary shows failed and skipped tests apart.
    ...(process.env.GITHUB_STEP_SUMMARY ? [['./support/reporters/ciSummary.ts'] as const] : []),
  ],
  webServer: process.env.WEB_BASE_URL
    ? undefined
    : {
        command: 'npm --prefix .. run dev',
        url: 'http://localhost:4003',
        reuseExistingServer: !process.env.CI,
        timeout: 120_000,
      },
  projects: [
    {
      name: 'real-state-setup',
      testMatch: ['setup/**/*.setup.ts'],
    },
    {
      // Kills a real container and starts it again. Needs the Docker stack.
      name: 'resilience',
      testMatch: ['resilience/**/*.spec.ts'],
      dependencies: ['real-state-setup'],
      use: { baseURL: testConfig.bffBaseUrl },
    },
    {
      // Switch demo: one spec file, two targets. The mock needs only the WireMock container.
      name: 'switch-mock',
      testMatch: ['switch/**/*.spec.ts'],
      use: { baseURL: testConfig.wiremockBaseUrl },
    },
    {
      name: 'switch-real',
      testMatch: ['switch/**/*.spec.ts'],
      dependencies: ['real-state-setup'],
      use: { baseURL: testConfig.bffBaseUrl },
    },
    {
      name: 'payment',
      testMatch: ['payment/**/*.spec.ts'],
      dependencies: ['real-state-setup'],
      use: { baseURL: testConfig.bffBaseUrl },
    },
    {
      name: 'api',
      testMatch: [
        'auth/**/*.spec.ts',
        'pokemon/**/*.spec.ts',
        'purchases/validation.spec.ts',
        'purchases/read.spec.ts',
      ],
      testIgnore: ['PokeAPI/**'],
      dependencies: ['real-state-setup'],
      use: { baseURL: testConfig.bffBaseUrl },
    },
    {
      name: 'e2e',
      testMatch: [
        'e2e/**/*.spec.ts',
        'purchases/retry.spec.ts',
        'purchases/business-errors.spec.ts',
        'purchases/concurrency.spec.ts',
        'purchases/lifecycle.spec.ts',
        'purchases/transaction.spec.ts',
      ],
      testIgnore: ['**/PokeAPI/**'],
      dependencies: ['real-state-setup'],
      use: { baseURL: testConfig.bffBaseUrl },
    },
    {
      name: 'ui',
      testMatch: ['ui/**/*.spec.ts'],
      use: { baseURL: process.env.WEB_BASE_URL ?? 'http://localhost:4003' },
    },
    {
      // KYC scenarios: every test owns one lab-kyc-* account whose level/status it sets itself.
      name: 'kyc',
      testMatch: ['kyc/**/*.spec.ts'],
      dependencies: ['real-state-setup'],
      use: { baseURL: testConfig.bffBaseUrl },
    },
    {
      // Item order history and item inventory (they use lab-kyc-* accounts, so the KYC service must be up).
      name: 'items',
      testMatch: ['items/**/*.spec.ts'],
      dependencies: ['real-state-setup'],
      use: { baseURL: testConfig.bffBaseUrl },
    },
    {
      name: 'items-ui',
      testMatch: ['ui-items/**/*.spec.ts'],
      dependencies: ['real-state-setup'],
      use: { baseURL: process.env.WEB_BASE_URL ?? 'http://localhost:4003' },
    },
    {
      name: 'kyc-ui',
      testMatch: ['ui-kyc/**/*.spec.ts'],
      dependencies: ['real-state-setup'],
      use: { baseURL: process.env.WEB_BASE_URL ?? 'http://localhost:4003' },
    },
    {
      name: 'pokeapi',
      testMatch: ['PokeAPI/**/*.spec.ts'],
      dependencies: ['real-state-setup'],
      use: { baseURL: testConfig.pokemartApiBaseUrl },
    },
    {
      name: 'shipping',
      testMatch: ['shipping/**/*.spec.ts'],
      dependencies: ['real-state-setup'],
      use: { baseURL: testConfig.bffBaseUrl },
    },
    {
      // Notification lab: outbox, RabbitMQ, inbox and provider mock. Runs in whichever NOTIFY_MODE the stack uses.
      name: 'notifications',
      testMatch: ['notifications/api.spec.ts'],
      dependencies: ['real-state-setup'],
      use: { baseURL: testConfig.bffBaseUrl },
    },
    {
      name: 'notifications-ui',
      testMatch: ['notifications/ui.spec.ts'],
      dependencies: ['real-state-setup'],
      use: { baseURL: process.env.WEB_BASE_URL ?? 'http://localhost:4003' },
    },
    {
      // Metrics tests need only the services. Log and Grafana tests skip themselves unless `make observe` is running.
      name: 'observability',
      testMatch: ['observability/**/*.spec.ts'],
      use: { baseURL: testConfig.bffBaseUrl },
    },
  ],
});
