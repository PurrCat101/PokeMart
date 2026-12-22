import { api, ApiError, errorReference, request } from './api';
import { PurchaseAttempts } from './purchase-attempts';
import { browserStorage } from './safe-storage';
import { lineName, lineRequiredKyc, lineKey, verificationNameTh } from './cart';
import type { CartItem, CheckoutFailure, CheckoutReceipt, CheckoutResponse } from '../types/api';
async function resolveCheckout(attempt: ReturnType<PurchaseAttempts['begin']>, onSubmit: () => void) {
  if (attempt.isRetry) {
    try {
      return await request<CheckoutResponse>('/api/checkouts/' + encodeURIComponent(attempt.checkoutId));
    } catch (e) {
      if (!(e instanceof ApiError && e.code === 'CHECKOUT_NOT_FOUND')) throw e;
    }
  }
  onSubmit();
  return api.createCheckout(attempt.checkoutId, attempt.lines, attempt.quote);
}
// Buys the whole bag in one request, so it is all-or-nothing: either every line is bought, or none is and the
// wallet, stock and inventory are untouched. One checkoutId per bag is kept across uncertain tries, so a retry
// after a lost answer gets the stored result back instead of buying the bag twice.
export async function submitCheckout(
  owner: string,
  lines: CartItem[],
  onProgress: (current: number, total: number, itemName: string) => void,
  quote?: { quoteId: string; couponCode?: string },
) {
  const completed: CheckoutReceipt[] = [];
  const errors: CheckoutFailure[] = [];
  onProgress(1, 1, 'your cart');

  let checking = false;
  let id = '';
  try {
    const attempt = new PurchaseAttempts(browserStorage('local')).begin(owner, lines, quote);
    id = attempt.checkoutId;
    checking = attempt.isRetry;
    const result = await resolveCheckout(attempt, () => {
      checking = false;
    });
    // The server returns one purchase per line, in the order of the bag it first received.
    result.purchases.forEach((purchase, i) => {
      const line =
        lines.find((l) =>
          purchase.kind === 'POKEMON'
            ? l.kind === 'pokemon' && l.item.pokemon.id === purchase.pokemon?.id
            : l.kind === 'item' && l.item.id === purchase.item?.id,
        ) ?? lines[i];
      completed.push({
        purchaseId: purchase.purchaseId,
        kind: line.kind,
        name:
          (line.kind === 'pokemon' ? purchase.pokemon?.name : purchase.item?.name.replaceAll('-', ' ')) ??
          lineName(line),
        quantity: purchase.quantity,
        totalPrice: purchase.pricing.netAmount ?? purchase.pricing.totalPrice,
      });
    });
  } catch (checkoutErr) {
    // A 5xx, a timeout or a lost connection can mean the whole bag was bought. Only a clear rejection frees the id.
    const uncertain =
      checking ||
      (!!id &&
        (!(checkoutErr instanceof ApiError) ||
          checkoutErr.status >= 500 ||
          checkoutErr.status === 401 ||
          checkoutErr.code === 'NETWORK_ERROR'));

    const message =
      checkoutErr instanceof ApiError && checkoutErr.code === 'KYC_LEVEL_REQUIRED'
        ? `ต้อง${verificationNameTh(Math.max(...lines.map(lineRequiredKyc)))}ก่อนจึงจะซื้อได้`
        : checkoutErr instanceof Error && checkoutErr.message
          ? checkoutErr.message
          : 'Order rejected by server.';

    lines.forEach((line) =>
      errors.push({
        key: lineKey(line),
        name: lineName(line),
        error: message,
        reference: errorReference(checkoutErr),
        uncertain,
      }),
    );
  }

  if (id && !errors.some((e) => e.uncertain)) {
    try {
      new PurchaseAttempts(browserStorage('local')).settle(owner, lines, id);
    } catch {
      console.warn('Could not clear saved checkout');
    }
  }
  return { completed, errors };
}
