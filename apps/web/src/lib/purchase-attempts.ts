import type { CartItem, CheckoutLineRequest } from '../types/api';
import { lineKey } from './cart';
import type { KeyValueStore } from './safe-storage';

export type Quote = { quoteId: string; couponCode?: string };
type Attempt = { checkoutId: string; lines: CheckoutLineRequest[]; quote?: Quote };

const MESSAGES = {
  unreadable:
    'Your browser did not let us read saved orders, so nothing was sent. Check My orders before buying again, then allow site storage and retry.',
  corrupt: 'The saved record of an earlier order is damaged. Check My orders before buying again.',
  unwritable:
    'Your browser could not save the order reference, so nothing was sent. Allow site storage or free up space, then try again.',
};

export class CheckoutStorageError extends Error {
  constructor(readonly reason: keyof typeof MESSAGES) {
    super(MESSAGES[reason]);
    this.name = 'CheckoutStorageError';
  }
}

// Orders that are finished but whose saved record the browser refused to delete.
const settledInMemory = new Set<string>();

function isAttempt(value: unknown): value is Attempt {
  const attempt = value as Attempt | null;
  return (
    !!attempt &&
    typeof attempt.checkoutId === 'string' &&
    Array.isArray(attempt.lines) &&
    attempt.lines.length > 0 &&
    attempt.lines.every((line) => !!line && Number.isInteger(line.quantity) && line.quantity > 0) &&
    (attempt.quote === undefined || typeof attempt.quote?.quoteId === 'string')
  );
}

// Only one unresolved order per account and bag. A new quote must never replace
// the payload of an order whose response was lost (spec 17).
export class PurchaseAttempts {
  constructor(private storage: KeyValueStore) {}
  private key(owner: string, cart: CartItem[]) {
    return JSON.stringify(['pokemart.checkout.v1', owner, cart.map((l) => [lineKey(l), l.quantity]).sort()]);
  }
  pending(owner: string, cart: CartItem[]): Attempt | null {
    let raw: string | null;
    try {
      raw = this.storage.getItem(this.key(owner, cart));
    } catch {
      throw new CheckoutStorageError('unreadable');
    }
    if (raw === null) return null;
    let value: unknown;
    try {
      value = JSON.parse(raw);
    } catch {
      throw new CheckoutStorageError('corrupt');
    }
    if (!isAttempt(value)) throw new CheckoutStorageError('corrupt');
    return settledInMemory.has(value.checkoutId) ? null : value;
  }
  begin(owner: string, cart: CartItem[], quote?: Quote) {
    const existing = this.pending(owner, cart);
    if (existing) return { ...existing, isRetry: true };
    const lines = cart.map((l) =>
      l.kind === 'pokemon'
        ? { pokemonId: l.item.pokemon.id, quantity: l.quantity }
        : { itemId: l.item.id, quantity: l.quantity },
    );
    const attempt = { checkoutId: crypto.randomUUID(), lines, quote };
    try {
      this.storage.setItem(this.key(owner, cart), JSON.stringify(attempt));
    } catch {
      throw new CheckoutStorageError('unwritable');
    }
    return { ...attempt, isRetry: false };
  }
  settle(owner: string, cart: CartItem[], id: string) {
    if (this.pending(owner, cart)?.checkoutId !== id) return;
    try {
      this.storage.removeItem(this.key(owner, cart));
    } catch {
      settledInMemory.add(id);
    }
  }
  /** Drops a damaged record. Only call this after the user says they have checked their orders. */
  discard(owner: string, cart: CartItem[]) {
    this.storage.removeItem(this.key(owner, cart));
  }
}
