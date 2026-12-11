import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

function loadEnvironmentFile(): void {
  const environment = process.env.TEST_ENV ?? 'test';
  const path = join(__dirname, 'configs', `.env.${environment}`);
  if (!existsSync(path)) throw new Error(`Unknown test environment "${environment}". Expected ${path}.`);
  for (const line of readFileSync(path, 'utf8').split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Z][A-Z0-9_]*)=(.*)\s*$/);
    if (match && process.env[match[1]] === undefined) process.env[match[1]] = match[2];
  }
}

loadEnvironmentFile();

export const testConfig = {
  environmentName: process.env.TEST_ENV ?? 'test',
  bffBaseUrl: process.env.BFF_BASE_URL ?? 'http://localhost:4001',
  pokemartApiBaseUrl: process.env.POKEMART_API_BASE_URL ?? 'http://localhost:4000',
  wiremockBaseUrl: process.env.WIREMOCK_BASE_URL ?? 'http://localhost:8080',
  kycBaseUrl: process.env.KYC_BASE_URL ?? 'http://localhost:4005',
  paymentMockBaseUrl: process.env.PAYMENT_MOCK_BASE_URL ?? 'http://localhost:4004',
  shippingMockBaseUrl: process.env.SHIPPING_MOCK_BASE_URL ?? 'http://localhost:4002',
  notificationProviderBaseUrl: process.env.NOTIFICATION_PROVIDER_BASE_URL ?? 'http://localhost:4007',
  containerEngine: process.env.CONTAINER_ENGINE ?? 'docker',
  grafanaBaseUrl: process.env.GRAFANA_BASE_URL ?? 'http://localhost:4300',
  auth: {
    email: process.env.AUTH_TEST_EMAIL ?? 'lab-user-001@example.test',
    password: process.env.AUTH_TEST_PASSWORD ?? 'PokeMartLab!2026',
    jwtSecret: process.env.AUTH_JWT_SECRET ?? 'local-only-insecure-pokemart-jwt-secret-change-before-deploy',
  },
  environments: {
    wiremock: {
      userId: process.env.WIREMOCK_USER_ID ?? 'lab-user-001',
      purchaseId: process.env.WIREMOCK_PURCHASE_ID ?? '00000000-0000-4000-8000-000000000001',
      pokemonId: Number(process.env.WIREMOCK_POKEMON_ID ?? 1),
      pageSize: Number(process.env.WIREMOCK_PAGE_SIZE ?? 2),
      walletBalance: Number(process.env.WIREMOCK_WALLET_BALANCE ?? 10000),
    },
    real: {
      userId: process.env.REAL_USER_ID ?? process.env.LAB_USER_ID ?? 'lab-user-001',
      pokemonId: Number(process.env.REAL_POKEMON_ID ?? 1),
      pageSize: Number(process.env.REAL_PAGE_SIZE ?? 2),
      walletBalance: Number(process.env.REAL_WALLET_BALANCE ?? 10000),
      pokemonPrice: Number(process.env.REAL_POKEMON_PRICE ?? 300),
      pokemonStock: Number(process.env.REAL_POKEMON_STOCK ?? 23),
    },
  },
  mysql: {
    host: process.env.MYSQL_HOST ?? 'localhost',
    port: Number(process.env.MYSQL_PORT ?? 3306),
    database: process.env.MYSQL_DATABASE ?? 'pokemart_lab',
    user: process.env.MYSQL_USER ?? 'pokemart_user',
    password: process.env.MYSQL_PASSWORD ?? 'change_me_for_local_development',
  },
};
