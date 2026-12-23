import { AppError, asRecord } from './shared.js';

// One purchase shape for both kinds. The upstream says which product it is by carrying pokemonId/pokemonName
// or itemId/itemName; `kind` is derived from that, so an upstream without a `kind` field still maps.
export function mapPurchase(value: unknown) {
  const purchase = asRecord(value);
  const isPokemon = typeof purchase.pokemonId === 'number' && typeof purchase.pokemonName === 'string';
  const isItem = typeof purchase.itemId === 'number' && typeof purchase.itemName === 'string';
  if (
    typeof purchase.id !== 'string' ||
    isPokemon === isItem ||
    typeof purchase.quantity !== 'number' ||
    typeof purchase.unitPrice !== 'number' ||
    typeof purchase.totalPrice !== 'number' ||
    typeof purchase.createdAt !== 'string'
  ) {
    throw new AppError(503, 'DEPENDENCY_UNAVAILABLE', 'PokéMart API returned an invalid purchase');
  }
  return {
    purchaseId: purchase.id,
    kind: isPokemon ? 'POKEMON' : 'ITEM',
    ...(isPokemon
      ? { pokemon: { id: purchase.pokemonId, name: purchase.pokemonName } }
      : { item: { id: purchase.itemId, name: purchase.itemName } }),
    quantity: purchase.quantity,
    pricing: {
      ...(purchase.discountAmount
        ? { discountAmount: purchase.discountAmount, netAmount: purchase.netAmount }
        : {}),
      unitPrice: purchase.unitPrice,
      totalPrice: purchase.totalPrice,
    },
    createdAt: purchase.createdAt,
    ...(typeof purchase.checkoutId === 'string' ? { checkoutId: purchase.checkoutId } : {}),
  };
}

export function mapShipment(value: unknown) {
  const shipment = asRecord(value);
  if (
    typeof shipment.purchaseId !== 'string' ||
    typeof shipment.orderStatus !== 'string' ||
    typeof shipment.processingStatus !== 'string' ||
    typeof shipment.deliveryStatus !== 'string' ||
    typeof shipment.attemptCount !== 'number' ||
    typeof shipment.createdAt !== 'string' ||
    typeof shipment.updatedAt !== 'string'
  ) {
    throw new AppError(503, 'DEPENDENCY_UNAVAILABLE', 'PokéMart API returned an invalid shipment status');
  }
  return {
    purchaseId: shipment.purchaseId,
    orderStatus: shipment.orderStatus,
    processingStatus: shipment.processingStatus,
    deliveryStatus: shipment.deliveryStatus,
    trackingNumber: (shipment.trackingNumber as string | null) ?? null,
    attemptCount: shipment.attemptCount,
    lastError: (shipment.lastError as string | null) ?? null,
    createdAt: shipment.createdAt,
    updatedAt: shipment.updatedAt,
  };
}

export function mapPurchasePage(value: unknown) {
  const page = asRecord(value);
  if (
    typeof page.count !== 'number' ||
    typeof page.limit !== 'number' ||
    typeof page.offset !== 'number' ||
    !Array.isArray(page.results)
  ) {
    throw new AppError(503, 'DEPENDENCY_UNAVAILABLE', 'PokéMart API returned an invalid purchase page');
  }
  return {
    totalCount: page.count,
    page: { limit: page.limit, offset: page.offset },
    items: page.results.map(mapPurchase),
  };
}

export function mapCheckout(value: unknown) {
  const checkout = asRecord(value);
  if (typeof checkout.checkoutId !== 'string' || !Array.isArray(checkout.purchases))
    throw new AppError(503, 'DEPENDENCY_UNAVAILABLE', 'PokéMart API returned an invalid checkout');
  return {
    ...(checkout.summary ? { summary: checkout.summary } : {}),
    checkoutId: checkout.checkoutId,
    purchases: checkout.purchases.map(mapPurchase),
  };
}
