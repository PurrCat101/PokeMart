import { randomUUID } from 'node:crypto';
import { RowDataPacket } from 'mysql2';
import type { APIRequestContext } from '@playwright/test';
import { expect, test as base } from './apiFixtures';
import { testConfig } from '../../index';
import { Bag, closeBag, newCheckoutId, openBag, state } from '../utils/checkoutBag';
import { MySQLConnection } from '../models/MySQL/MySQLConnection';

// Coupon boundaries and abuse: what a customer (or a careless campaign) could do to get more discount than the shop
// meant to give. Every test ends by checking money: the wallet, the promotion_uses rows and the grants, never only
// the HTTP status. Campaigns are made and published by the seeded marketing account (docs/test-users.md).

export type Json = Record<string, any>;
export type Reply = { status: number; json: Json };

export type Lab = {
  bag: Bag;
  lines: (quantities?: [number, number]) => { pokemonId: number; quantity: number }[];
  /** Draft + publish a campaign and return its id. `over` replaces fields of the default CODE campaign on pokemon #1. */
  live: (over?: Json) => Promise<{ id: string; code: string; name: string }>;
  config: (over?: Json) => Json;
  staff: (version?: number, extra?: Record<string, string>) => Record<string, string>;
  move: (id: string, action: string, version: number) => Promise<Reply>;
  quote: (lines: Json[], couponCode?: string) => Promise<Reply>;
  checkout: (body: Json) => Promise<Reply>;
  buy: (quoteId: string, couponCode?: string, quantities?: [number, number]) => Promise<Reply>;
  uses: (promotionId: string) => Promise<number>;
  database: MySQLConnection;
};

export const at = (offsetMs: number) => new Date(Date.now() + offsetMs).toISOString();
const reply = async (response: Awaited<ReturnType<APIRequestContext['post']>>): Promise<Reply> => ({
  status: response.status(),
  json: await response.json().catch(() => ({})),
});

export const test = base.extend<{ lab: Lab }>({
  lab: async ({ bffRequest: api, testEnvironment, database }, use) => {
    const bag = await openBag(testEnvironment);
    const created: string[] = [];
    const login = await (await api.post('/api/auth/login', { data: { email: 'lab-marketing-001@example.test', password: testConfig.auth.password } })).json();
    const staff = (version?: number, extra: Record<string, string> = {}) => ({
      Authorization: 'Bearer ' + login.accessToken,
      'Idempotency-Key': randomUUID(),
      ...(version === undefined ? {} : { 'If-Match': String(version) }),
      ...extra,
    });
    const config = (over: Json = {}): Json => {
      const code = 'AB' + randomUUID().slice(0, 8).toUpperCase();
      return {
        name: code, mode: 'CODE', code, kind: 'FIXED', value: 3, priority: 1, minimum: 0,
        include: ['pokemon:' + bag.ids[0]], exclude: [], startsAt: at(-60_000), endsAt: at(600_000), ...over,
      };
    };
    const lines = (quantities: [number, number] = [1, 1]) => bag.ids.map((pokemonId, i) => ({ pokemonId, quantity: quantities[i] }));
    const lab: Lab = {
      bag, database, lines, config, staff,
      live: async (over = {}) => {
        const data = config(over);
        const draft = await reply(await api.post('/api/admin/promotions', { headers: staff(), data }));
        expect(draft.status, JSON.stringify(draft.json)).toBe(200);
        created.push(draft.json.id);
        const published = await lab.move(draft.json.id, 'publish', 1);
        expect(published.status, JSON.stringify(published.json)).toBe(200);
        return { id: draft.json.id, code: data.code ?? '', name: data.name };
      },
      move: async (id, action, version) => reply(await api.post(`/api/admin/promotions/${id}/${action}`, { headers: staff(version), data: {} })),
      quote: async (quoteLines, couponCode) => reply(await api.post('/api/checkout-quotes', { data: { lines: quoteLines, couponCode } })),
      checkout: async (data) => reply(await api.post('/api/checkouts', { data })),
      buy: async (quoteId, couponCode, quantities) =>
        lab.checkout({ checkoutId: newCheckoutId(bag), lines: lines(quantities), couponCode, quoteId }),
      uses: async (promotionId) => {
        const [rows] = await database.query<RowDataPacket[]>('SELECT COUNT(*) n FROM promotion_uses WHERE promotion_id=?', [promotionId]);
        return Number(rows[0].n);
      },
    };
    try {
      await use(lab);
    } finally {
      for (const id of created) {
        await database.query('DELETE FROM promotion_uses WHERE promotion_id=?', [id]);
        await database.query('DELETE FROM coupon_grants WHERE promotion_id=?', [id]);
        await database.query('DELETE FROM promotions WHERE id=?', [id]);
      }
      await database.query('DELETE FROM checkout_quotes WHERE user_id=?', [bag.userId]);
      await closeBag(bag);
    }
  },
});

export { expect };

export const unchanged = async (bag: Bag, before: Awaited<ReturnType<typeof state>>) => {
  const now = await state(bag);
  expect(now.balance).toBe(before.balance);
  expect(now.stock).toEqual(before.stock);
  expect(now.purchases).toBe(0);
};

export async function grantFor(lab: Lab, api: APIRequestContext, name: string) {
  const coupons = async () => ((await (await api.get('/api/me/coupons')).json()).items as Json[]).filter((c) => c.name === name);
  await expect.poll(async () => (await coupons()).length, { timeout: 15_000 }).toBeGreaterThan(0);
  const [grant] = await coupons();
  return grant as { code: string };
}

