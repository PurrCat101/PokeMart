import { expect, test } from '../../support/fixtures/apiFixtures';

test('shop prices increase with ball and healing strength and agree across catalog reads', async ({ bffRequest }) => {
  const response = await bffRequest.get('/api/items?limit=50');
  expect(response.ok()).toBeTruthy();
  const { items } = await response.json();
  const prices = new Map<string, number>();
  for (const { item, listing } of items) {
    expect(listing.price).toBeGreaterThan(0);
    prices.set(item.name, listing.price);
  }
  for (const sequence of [
    ['poke-ball', 'great-ball', 'ultra-ball', 'master-ball'],
    ['potion', 'super-potion', 'hyper-potion', 'max-potion', 'full-restore'],
    ['revive', 'max-revive'],
    ['ether', 'max-ether', 'elixir', 'max-elixir'],
  ]) {
    let previous = 0;
    for (const name of sequence) {
      const price = prices.get(name);
      expect(price, name).toBeGreaterThan(previous);
      previous = price!;
    }
  }
  for (const id of [1, 6, 17]) {
    const { item, listing } = await (await bffRequest.get('/api/items/' + id)).json();
    expect(listing.price).toBe(prices.get(item.name));
  }
});
