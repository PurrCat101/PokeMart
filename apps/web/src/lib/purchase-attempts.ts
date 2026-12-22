import type { CartItem, CheckoutLineRequest } from '../types/api';
import { lineKey } from './cart';

export type Quote = { quoteId: string; couponCode?: string };
type Attempt = { checkoutId: string; lines: CheckoutLineRequest[]; quote?: Quote };

// Only one unresolved order per account and bag. A new quote must never replace
// the payload of an order whose response was lost (spec 17).
export class PurchaseAttempts {
  constructor(private storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>) {}
  private key(owner: string, cart: CartItem[]) {
    return JSON.stringify(['pokemart.checkout.v1', owner, cart.map((l) => [lineKey(l), l.quantity]).sort()]);
  }
  pending(owner: string, cart: CartItem[]): Attempt | null {
    const raw = this.storage.getItem(this.key(owner, cart));
    if (!raw) return null;
    const value = JSON.parse(raw);
    if (!value || typeof value.checkoutId !== 'string' || !Array.isArray(value.lines))
      throw new Error('Invalid saved checkout. Check My orders before trying again.');
    return value;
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
    this.storage.setItem(this.key(owner, cart), JSON.stringify(attempt));
    return { ...attempt, isRetry: false };
  }
  settle(owner: string, cart: CartItem[], id: string) {
    if (this.pending(owner, cart)?.checkoutId === id) this.storage.removeItem(this.key(owner, cart));
  }
}
