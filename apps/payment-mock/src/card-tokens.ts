import { createHmac, randomBytes } from 'node:crypto';

// Fixed lab fixtures. The mock can resolve a token after a restart without storing card numbers.
const TEST_CARDS: Record<string, { fingerprint: string; brand: string; decline: boolean }> = {
  '4242424242424242': { fingerprint: 'a1', brand: 'visa', decline: false },
  '5555555555554444': { fingerprint: 'b2', brand: 'mastercard', decline: false },
  '4000000000000002': { fingerprint: 'c3', brand: 'visa', decline: true },
};

function signature(payload: string) {
  return createHmac('sha256', process.env.MOCK_CARD_KEY ?? 'pokemart-local-fixtures')
    .update(payload)
    .digest('hex')
    .slice(0, 24);
}
export function issueCard(number: string) {
  const card = TEST_CARDS[number];
  if (!card) return;
  const payload = card.fingerprint + randomBytes(10).toString('hex');
  return {
    id: 'pm_' + payload + signature(payload),
    object: 'payment_method',
    brand: card.brand,
    last4: number.slice(-4),
    fingerprint: card.fingerprint,
  };
}
export function resolveCard(id: string) {
  if (!/^pm_[a-f0-9]{46}$/.test(id)) return;
  const payload = id.slice(3, 25);
  if (signature(payload) !== id.slice(25)) return;
  return Object.values(TEST_CARDS).find((card) => card.fingerprint === payload.slice(0, 2));
}
