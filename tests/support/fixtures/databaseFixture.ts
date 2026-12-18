import { test as base } from '@playwright/test';
import { MySQLConnection } from '../models/MySQL/MySQLConnection';

/**
 * A MySQL connection for the test, closed afterwards. Use it instead of `new MySQLConnection()` in a beforeEach plus
 * `close()` in an afterEach. Kept apart from apiFixtures so browser-only specs can use it without the API fixtures.
 */
export const test = base.extend<{ database: MySQLConnection }>({
  database: async ({}, use) => {
    const database = new MySQLConnection();
    try { await use(database); }
    finally { await database.close(); }
  },
});

export { expect } from '@playwright/test';
