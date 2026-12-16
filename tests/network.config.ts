import { defineConfig } from '@playwright/test';
import base from './playwright.config';

export default defineConfig({
  testDir: './testCases/network',
  reporter: base.reporter,
  fullyParallel: true,
  workers: 2,
  projects: [{ name: 'network' }],
});
