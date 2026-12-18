import { expect, test } from '../../support/fixtures/apiFixtures';
import { testConfig } from '../../index';

// GET /api/admin/catalog-options feeds the Include / Exclude pickers in the back office. It only offers targets that
// the pricing code understands, and only to staff. Uses the seeded back office accounts (docs/test-users.md).

type Option = { value: string; label: string; group: string };

async function optionsFor(api: import('@playwright/test').APIRequestContext, email: string, q?: string) {
  const login = await (await api.post('/api/auth/login', { data: { email, password: testConfig.auth.password } })).json();
  return api.get('/api/admin/catalog-options' + (q === undefined ? '' : `?q=${encodeURIComponent(q)}`), {
    headers: { Authorization: 'Bearer ' + login.accessToken },
  });
}

test('catalog options: a customer is refused, marketing gets the broad choices', async ({ bffRequest: api }) => {
  expect((await optionsFor(api, testConfig.auth.email)).status()).toBe(403);
  const response = await optionsFor(api, 'lab-marketing-001@example.test');
  expect(response.status()).toBe(200);
  const { items } = (await response.json()) as { items: Option[] };
  const values = items.map((option) => option.value);
  expect(values).toEqual(expect.arrayContaining(['all', 'pokemon', 'item', 'type:fire']));
  for (const value of values) expect(value).toMatch(/^(all|item|pokemon|(item|pokemon):[1-9]\d*|(type|category):[a-z0-9-]+)$/);
});

test('catalog options: search finds a Pokémon by name or number, an item category, and a type', async ({ bffRequest: api }) => {
  const find = async (q: string) => ((await (await optionsFor(api, 'lab-marketing-001@example.test', q)).json()) as { items: Option[] }).items;
  expect((await find('pikachu')).map((o) => o.value)).toContain('pokemon:25');
  expect((await find('25')).map((o) => o.value)).toContain('pokemon:25');
  expect((await find('special-balls')).map((o) => o.value)).toContain('category:special-balls');
  expect((await find('fire')).map((o) => o.value)).toContain('type:fire');
  expect(await find('zzzzzz-no-such-thing')).toEqual([]);
  // A wildcard typed by the user is a literal, not "match everything".
  expect((await find('%')).filter((o) => o.group === 'Pokémon')).toEqual([]);
});
