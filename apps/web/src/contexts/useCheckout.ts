import { useState } from 'react';
import type { AuthUser, CartItem } from '../types/api';
import { lineKey } from '../lib/cart';
import { submitCheckout } from '../lib/checkout';

export function useCheckout(
  user: AuthUser | null,
  cart: CartItem[],
  saveCart: (items: CartItem[]) => void,
  refreshAfterCheckout: () => Promise<void>,
) {
  // null = the cart shows its list. Set to the lines being reviewed in the review-and-pay step.
  const [checkoutLines, setCheckoutLines] = useState<CartItem[] | null>(null);
  const [purchaseVersion, setPurchaseVersion] = useState(0);
  const executeCheckout = async (
    lines: CartItem[],
    onProgress: (current: number, total: number, itemName: string) => void,
    quote?: { quoteId: string; couponCode?: string },
  ) => {
    if (!user) throw new Error('Please sign in');
    const { completed, errors } = await submitCheckout(user.userId, lines, onProgress, quote);
    await refreshAfterCheckout();
    if (completed.length > 0) setPurchaseVersion((n) => n + 1);

    // Remove successfully purchased lines from the bag (a no-op for "Buy now" lines)
    if (completed.length > 0) {
      const failedKeys = new Set(errors.map((e) => e.key));
      const boughtKeys = new Set(lines.map(lineKey).filter((k) => !failedKeys.has(k)));
      saveCart(cart.filter((c) => !boughtKeys.has(lineKey(c))));
    }

    return { completed, errors };
  };

  return { checkoutLines, setCheckoutLines, purchaseVersion, executeCheckout };
}
