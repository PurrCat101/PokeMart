import { AppError, asRecord } from './shared.js';

export function mapWallet(value: unknown) {
  const wallet = asRecord(value);
  if (typeof wallet.userId !== 'string' || typeof wallet.balance !== 'number') {
    throw new AppError(503, 'DEPENDENCY_UNAVAILABLE', 'PokéMart API returned an invalid wallet');
  }
  return { wallet: { userId: wallet.userId, balance: wallet.balance } };
}

export function mapTopUp(value: unknown) {
  const t = asRecord(value);
  if (
    typeof t.topUpId !== 'string' ||
    typeof t.amount !== 'number' ||
    typeof t.status !== 'string' ||
    typeof t.createdAt !== 'string' ||
    typeof t.updatedAt !== 'string'
  )
    throw new AppError(503, 'DEPENDENCY_UNAVAILABLE', 'PokéMart API returned an invalid top-up');
  return {
    topUpId: t.topUpId,
    amount: t.amount,
    status: t.status,
    createdAt: t.createdAt,
    updatedAt: t.updatedAt,
  };
}

export function mapPaymentMethod(value: unknown) {
  const m = asRecord(value);
  if (
    typeof m.id !== 'string' ||
    typeof m.brand !== 'string' ||
    typeof m.last4 !== 'string' ||
    typeof m.expMonth !== 'number' ||
    typeof m.expYear !== 'number' ||
    typeof m.createdAt !== 'string'
  )
    throw new AppError(503, 'DEPENDENCY_UNAVAILABLE', 'PokéMart API returned an invalid payment method');
  return {
    id: m.id,
    brand: m.brand,
    last4: m.last4,
    expMonth: m.expMonth,
    expYear: m.expYear,
    createdAt: m.createdAt,
  };
}

export function mapPaymentMethodList(value: unknown) {
  const page = asRecord(value);
  if (typeof page.count !== 'number' || !Array.isArray(page.items))
    throw new AppError(503, 'DEPENDENCY_UNAVAILABLE', 'PokéMart API returned an invalid payment method list');
  return { count: page.count, items: page.items.map(mapPaymentMethod) };
}
