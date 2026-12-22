import type { Request } from 'express';
export class AppError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details: unknown[] = [],
  ) {
    super(message);
  }
}
export type JsonRecord = Record<string, unknown>;
export const validUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export function asRecord(value: unknown): JsonRecord {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new AppError(503, 'DEPENDENCY_UNAVAILABLE', 'PokéMart API returned an invalid response');
  return value as JsonRecord;
}
export function mapPokemon(value: unknown) {
  const pokemon = asRecord(value);
  if (
    typeof pokemon.id !== 'number' ||
    typeof pokemon.name !== 'string' ||
    !Array.isArray(pokemon.types) ||
    typeof pokemon.price !== 'number' ||
    typeof pokemon.stock !== 'number'
  ) {
    throw new AppError(503, 'DEPENDENCY_UNAVAILABLE', 'PokéMart API returned an invalid catalog response');
  }
  return {
    pokemon: { id: pokemon.id, name: pokemon.name, types: pokemon.types, spriteUrl: pokemon.spriteUrl },
    listing: {
      price: pokemon.price,
      availableStock: pokemon.stock,
      ...(typeof pokemon.requiredKycLevel === 'number' ? { requiredKycLevel: pokemon.requiredKycLevel } : {}),
    },
  };
}
export function mapCatalog(value: unknown) {
  const page = asRecord(value);
  if (
    typeof page.count !== 'number' ||
    typeof page.limit !== 'number' ||
    typeof page.offset !== 'number' ||
    !Array.isArray(page.results)
  ) {
    throw new AppError(503, 'DEPENDENCY_UNAVAILABLE', 'PokéMart API returned an invalid catalog page');
  }
  return {
    totalCount: page.count,
    page: { limit: page.limit, offset: page.offset },
    items: page.results.map(mapPokemon),
  };
}
export function mapWallet(value: unknown) {
  const wallet = asRecord(value);
  if (typeof wallet.userId !== 'string' || typeof wallet.balance !== 'number') {
    throw new AppError(503, 'DEPENDENCY_UNAVAILABLE', 'PokéMart API returned an invalid wallet');
  }
  return { wallet: { userId: wallet.userId, balance: wallet.balance } };
}
export function mapAuthUser(value: unknown) {
  const user = asRecord(value);
  if (
    typeof user.userId !== 'string' ||
    typeof user.email !== 'string' ||
    typeof user.displayName !== 'string'
  ) {
    throw new AppError(503, 'DEPENDENCY_UNAVAILABLE', 'PokéMart API returned an invalid user profile');
  }
  return { userId: user.userId, email: user.email, displayName: user.displayName };
}
export function mapLogin(value: unknown) {
  const result = asRecord(value);
  const user = mapAuthUser(result.user);
  if (
    typeof result.accessToken !== 'string' ||
    result.tokenType !== 'Bearer' ||
    typeof result.expiresIn !== 'number'
  ) {
    throw new AppError(503, 'DEPENDENCY_UNAVAILABLE', 'PokéMart API returned an invalid login response');
  }
  return { accessToken: result.accessToken, tokenType: result.tokenType, expiresIn: result.expiresIn, user };
}
// Refresh/rotate responses: the access token is always present; refreshToken is null for a grace-window answer (the cookie already holds the successor).
export function mapRefresh(value: unknown) {
  const result = asRecord(value);
  if (
    typeof result.accessToken !== 'string' ||
    result.tokenType !== 'Bearer' ||
    typeof result.expiresIn !== 'number'
  ) {
    throw new AppError(503, 'DEPENDENCY_UNAVAILABLE', 'PokéMart API returned an invalid refresh response');
  }
  return { accessToken: result.accessToken, tokenType: result.tokenType, expiresIn: result.expiresIn };
}
export function mapKyc(value: unknown) {
  const kyc = asRecord(value);
  if (
    ![0, 1, 2].includes(kyc.level as number) ||
    typeof kyc.status !== 'string' ||
    typeof kyc.updatedAt !== 'string'
  )
    throw new AppError(503, 'DEPENDENCY_UNAVAILABLE', 'PokéMart API returned an invalid KYC status');
  return { level: kyc.level, status: kyc.status, updatedAt: kyc.updatedAt };
}
export function mapItem(value: unknown) {
  const item = asRecord(value);
  if (
    typeof item.id !== 'number' ||
    typeof item.name !== 'string' ||
    typeof item.price !== 'number' ||
    typeof item.stock !== 'number' ||
    typeof item.requiredKycLevel !== 'number'
  )
    throw new AppError(503, 'DEPENDENCY_UNAVAILABLE', 'PokéMart API returned an invalid item');
  return {
    item: {
      id: item.id,
      name: item.name,
      category: (item.category as string | null) ?? null,
      spriteUrl: (item.spriteUrl as string | null) ?? null,
    },
    listing: { price: item.price, availableStock: item.stock, requiredKycLevel: item.requiredKycLevel },
  };
}
export function mapItemPage(value: unknown) {
  const page = asRecord(value);
  if (
    typeof page.count !== 'number' ||
    typeof page.limit !== 'number' ||
    typeof page.offset !== 'number' ||
    !Array.isArray(page.results)
  )
    throw new AppError(503, 'DEPENDENCY_UNAVAILABLE', 'PokéMart API returned an invalid item page');
  return {
    totalCount: page.count,
    page: { limit: page.limit, offset: page.offset },
    items: page.results.map(mapItem),
  };
}
export function mapItemCategories(value: unknown) {
  const body = asRecord(value);
  if (!Array.isArray(body.categories) || body.categories.some((c) => typeof c !== 'string'))
    throw new AppError(503, 'DEPENDENCY_UNAVAILABLE', 'PokéMart API returned invalid item categories');
  return { categories: body.categories };
}
export function mapItemInventory(value: unknown) {
  const inventory = asRecord(value);
  if (!Array.isArray(inventory.results))
    throw new AppError(503, 'DEPENDENCY_UNAVAILABLE', 'PokéMart API returned an invalid item inventory');
  return {
    items: inventory.results.map((value) => {
      const item = asRecord(value);
      if (
        typeof item.itemId !== 'number' ||
        typeof item.name !== 'string' ||
        typeof item.quantity !== 'number'
      ) {
        throw new AppError(
          503,
          'DEPENDENCY_UNAVAILABLE',
          'PokéMart API returned an invalid item inventory entry',
        );
      }
      return { item: { id: item.itemId, name: item.name }, quantity: item.quantity };
    }),
  };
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
export function validateTopUp(body: unknown) {
  if (!body || typeof body !== 'object' || Array.isArray(body))
    throw new AppError(400, 'VALIDATION_ERROR', 'Request validation failed', [
      { field: 'body', message: 'must be an object' },
    ]);
  const value = body as Record<string, unknown>;
  if (Object.keys(value).some((field) => !['topUpId', 'amount', 'paymentMethodId', 'card'].includes(field)))
    throw new AppError(400, 'VALIDATION_ERROR', 'Request validation failed', [
      { field: 'body', message: 'contains unknown fields' },
    ]);
  if (value.card !== undefined) {
    // A one-time card: the number is sent once to pay and is not kept unless save is true. The CVC is never sent.
    const card = value.card as Record<string, unknown>;
    if (value.paymentMethodId !== undefined)
      throw new AppError(400, 'VALIDATION_ERROR', 'Request validation failed', [
        { field: 'card', message: 'send either paymentMethodId or card, not both' },
      ]);
    if (
      !card ||
      typeof card !== 'object' ||
      Array.isArray(card) ||
      Object.keys(card).some((field) => !['cardNumber', 'expMonth', 'expYear', 'save'].includes(field))
    )
      throw new AppError(400, 'VALIDATION_ERROR', 'Request validation failed', [
        { field: 'card', message: 'expects cardNumber, expMonth, expYear and save' },
      ]);
    if (typeof card.cardNumber !== 'string' || !/^\d{13,19}$/.test(card.cardNumber))
      throw new AppError(400, 'VALIDATION_ERROR', 'Request validation failed', [
        { field: 'card.cardNumber', message: 'must be 13 to 19 digits' },
      ]);
    if (
      typeof card.expMonth !== 'number' ||
      !Number.isInteger(card.expMonth) ||
      card.expMonth < 1 ||
      card.expMonth > 12
    )
      throw new AppError(400, 'VALIDATION_ERROR', 'Request validation failed', [
        { field: 'card.expMonth', message: 'must be an integer from 1 to 12' },
      ]);
    if (
      typeof card.expYear !== 'number' ||
      !Number.isInteger(card.expYear) ||
      card.expYear < 2000 ||
      card.expYear > 2100
    )
      throw new AppError(400, 'VALIDATION_ERROR', 'Request validation failed', [
        { field: 'card.expYear', message: 'must be a year from 2000 to 2100' },
      ]);
    if (typeof card.save !== 'boolean')
      throw new AppError(400, 'VALIDATION_ERROR', 'Request validation failed', [
        { field: 'card.save', message: 'must be true or false' },
      ]);
  }
  if (typeof value.topUpId !== 'string' || !validUuid.test(value.topUpId))
    throw new AppError(400, 'VALIDATION_ERROR', 'Request validation failed', [
      { field: 'topUpId', message: 'must be a UUID' },
    ]);
  if (
    value.paymentMethodId !== undefined &&
    (typeof value.paymentMethodId !== 'string' || !validUuid.test(value.paymentMethodId))
  )
    throw new AppError(400, 'VALIDATION_ERROR', 'Request validation failed', [
      { field: 'paymentMethodId', message: 'must be a UUID' },
    ]);
  if (
    typeof value.amount !== 'number' ||
    !Number.isInteger(value.amount) ||
    value.amount < 1 ||
    value.amount > 10000
  )
    throw new AppError(400, 'VALIDATION_ERROR', 'Request validation failed', [
      { field: 'amount', message: 'must be an integer from 1 to 10000' },
    ]);
}
export function validateKycSubmission(body: unknown) {
  if (!body || typeof body !== 'object' || Array.isArray(body))
    throw new AppError(400, 'VALIDATION_ERROR', 'Request validation failed', [
      { field: 'body', message: 'must be an object' },
    ]);
  const value = body as Record<string, unknown>;
  const fields = ['fullName', 'nationalId', 'dateOfBirth', 'phone', 'address'];
  if (Object.keys(value).some((field) => !fields.includes(field)))
    throw new AppError(400, 'VALIDATION_ERROR', 'Request validation failed', [
      { field: 'body', message: 'contains unknown fields' },
    ]);
  const missing = fields.filter((field) => typeof value[field] !== 'string');
  if (missing.length)
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      'Request validation failed',
      missing.map((field) => ({ field, message: 'must be a string' })),
    );
}
export function mapAccountInfo(value: unknown) {
  const account = asRecord(value);
  const user = mapAuthUser(account.user);
  const wallet = asRecord(account.wallet);
  if (typeof wallet.userId !== 'string' || typeof wallet.balance !== 'number')
    throw new AppError(503, 'DEPENDENCY_UNAVAILABLE', 'PokéMart API returned invalid account information');
  // kyc is null when the KYC service is down; sign-in and wallet display must keep working.
  return {
    user,
    wallet: { userId: wallet.userId, balance: wallet.balance },
    kyc: account.kyc === null || account.kyc === undefined ? null : mapKyc(account.kyc),
  };
}
export function mapInventory(value: unknown) {
  const inventory = asRecord(value);
  if (!Array.isArray(inventory.results))
    throw new AppError(503, 'DEPENDENCY_UNAVAILABLE', 'PokéMart API returned an invalid inventory');
  return {
    items: inventory.results.map((value) => {
      const item = asRecord(value);
      if (
        typeof item.pokemonId !== 'number' ||
        typeof item.name !== 'string' ||
        typeof item.quantity !== 'number'
      ) {
        throw new AppError(503, 'DEPENDENCY_UNAVAILABLE', 'PokéMart API returned an invalid inventory item');
      }
      return { pokemon: { id: item.pokemonId, name: item.name }, quantity: item.quantity };
    }),
  };
}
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
// Inbox item as the client sees it. The internal row has the same fields, so this only checks the shape.
export function mapNotification(value: unknown) {
  const item = asRecord(value);
  if (
    typeof item.id !== 'string' ||
    typeof item.type !== 'string' ||
    typeof item.title !== 'string' ||
    typeof item.body !== 'string' ||
    typeof item.createdAt !== 'string'
  ) {
    throw new AppError(503, 'DEPENDENCY_UNAVAILABLE', 'PokéMart API returned an invalid notification');
  }
  return {
    id: item.id,
    type: item.type,
    title: item.title,
    body: item.body,
    referenceId: item.referenceId,
    itemCount: typeof item.itemCount === 'number' ? item.itemCount : 1,
    createdAt: item.createdAt,
    readAt: typeof item.readAt === 'string' ? item.readAt : null,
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
// Shape only. Whether the card is valid or accepted is decided by the payment provider, which answers with a specific code.
export function validatePaymentMethod(body: unknown) {
  if (!body || typeof body !== 'object' || Array.isArray(body))
    throw new AppError(400, 'VALIDATION_ERROR', 'Request validation failed', [
      { field: 'body', message: 'must be an object' },
    ]);
  const value = body as Record<string, unknown>;
  if (Object.keys(value).some((field) => !['cardNumber', 'expMonth', 'expYear'].includes(field)))
    throw new AppError(400, 'VALIDATION_ERROR', 'Request validation failed', [
      { field: 'body', message: 'contains unknown fields' },
    ]);
  if (typeof value.cardNumber !== 'string' || !/^\d{13,19}$/.test(value.cardNumber))
    throw new AppError(400, 'VALIDATION_ERROR', 'Request validation failed', [
      { field: 'cardNumber', message: 'must be 13 to 19 digits' },
    ]);
  if (
    typeof value.expMonth !== 'number' ||
    !Number.isInteger(value.expMonth) ||
    value.expMonth < 1 ||
    value.expMonth > 12
  )
    throw new AppError(400, 'VALIDATION_ERROR', 'Request validation failed', [
      { field: 'expMonth', message: 'must be an integer from 1 to 12' },
    ]);
  if (
    typeof value.expYear !== 'number' ||
    !Number.isInteger(value.expYear) ||
    value.expYear < 2000 ||
    value.expYear > 2100
  )
    throw new AppError(400, 'VALIDATION_ERROR', 'Request validation failed', [
      { field: 'expYear', message: 'must be a year from 2000 to 2100' },
    ]);
}

export function mapNotificationPage(value: unknown) {
  const page = asRecord(value);
  if (
    typeof page.count !== 'number' ||
    typeof page.unreadCount !== 'number' ||
    typeof page.limit !== 'number' ||
    typeof page.offset !== 'number' ||
    !Array.isArray(page.results)
  ) {
    throw new AppError(503, 'DEPENDENCY_UNAVAILABLE', 'PokéMart API returned an invalid notification page');
  }
  // Same shape as the purchase history page (totalCount, page, items), plus unreadCount.
  return {
    totalCount: page.count,
    unreadCount: page.unreadCount,
    page: { limit: page.limit, offset: page.offset },
    items: page.results.map(mapNotification),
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
export function pageParams(req: Request, extraAllowed: string[] = []): { limit: number; offset: number } {
  const allowed = new Set(['limit', 'offset', ...extraAllowed]);
  const unknown = Object.keys(req.query).find((key) => !allowed.has(key));
  if (unknown)
    throw new AppError(400, 'UNKNOWN_QUERY_PARAMETER', 'Unknown query parameter', [
      { field: unknown, message: 'is not supported' },
    ]);
  const parse = (value: unknown, field: string, fallback: number, minimum: number, maximum?: number) => {
    if (value === undefined) return fallback;
    if (typeof value !== 'string' || !/^(0|[1-9]\d*)$/.test(value))
      throw new AppError(400, 'VALIDATION_ERROR', 'Request validation failed', [
        { field, message: 'must be an integer' },
      ]);
    const result = Number(value);
    if (result < minimum || (maximum !== undefined && result > maximum))
      throw new AppError(400, 'VALIDATION_ERROR', 'Request validation failed', [
        { field, message: `must be between ${minimum} and ${maximum ?? 'infinity'}` },
      ]);
    return result;
  };
  return {
    limit: parse(req.query.limit, 'limit', 20, 1, 100),
    offset: parse(req.query.offset, 'offset', 0, 0),
  };
}
export function positivePathId(value: string) {
  if (!/^[1-9]\d*$/.test(value))
    throw new AppError(400, 'VALIDATION_ERROR', 'Request validation failed', [
      { field: 'id', message: 'must be a positive integer' },
    ]);
}
export function validatePurchase(body: unknown) {
  if (!body || typeof body !== 'object' || Array.isArray(body))
    throw new AppError(400, 'VALIDATION_ERROR', 'Request validation failed', [
      { field: 'body', message: 'must be an object' },
    ]);
  const value = body as Record<string, unknown>;
  if (
    Object.keys(value).some(
      (field) =>
        !['purchaseId', 'quoteId', 'couponCode'].includes(field) &&
        field !== 'pokemonId' &&
        field !== 'itemId' &&
        field !== 'quantity',
    )
  )
    throw new AppError(400, 'VALIDATION_ERROR', 'Request validation failed', [
      { field: 'body', message: 'contains unknown fields' },
    ]);
  if (typeof value.purchaseId !== 'string' || !validUuid.test(value.purchaseId))
    throw new AppError(400, 'VALIDATION_ERROR', 'Request validation failed', [
      { field: 'purchaseId', message: 'must be a UUID' },
    ]);
  if (value.pokemonId !== undefined && value.itemId !== undefined)
    throw new AppError(400, 'VALIDATION_ERROR', 'Request validation failed', [
      { field: 'body', message: 'provide either pokemonId or itemId, not both' },
    ]);
  // Exactly one product id; with neither, report the Pokémon field (the original contract).
  const productField = value.itemId !== undefined ? 'itemId' : 'pokemonId';
  for (const [field, maximum] of [
    [productField, undefined],
    ['quantity', 99],
  ] as const) {
    if (
      typeof value[field] !== 'number' ||
      !Number.isInteger(value[field]) ||
      (value[field] as number) < 1 ||
      (maximum && (value[field] as number) > maximum)
    )
      throw new AppError(400, 'VALIDATION_ERROR', 'Request validation failed', [
        {
          field,
          message: maximum ? `must be an integer from 1 to ${maximum}` : 'must be a positive integer',
        },
      ]);
  }
}
const MAX_CHECKOUT_LINES = 20;
// A checkout line is a purchase without an id: the server creates the purchase ids, the client sends one checkoutId.
export function validateCheckout(body: unknown) {
  const invalid = (field: string, message: string) =>
    new AppError(400, 'VALIDATION_ERROR', 'Request validation failed', [{ field, message }]);
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw invalid('body', 'must be an object');
  const value = body as Record<string, unknown>;
  if (
    Object.keys(value).some(
      (field) => !['checkoutId', 'quoteId', 'couponCode'].includes(field) && field !== 'lines',
    )
  )
    throw invalid('body', 'contains unknown fields');
  if (typeof value.checkoutId !== 'string' || !validUuid.test(value.checkoutId))
    throw invalid('checkoutId', 'must be a UUID');
  if (!Array.isArray(value.lines) || value.lines.length < 1 || value.lines.length > MAX_CHECKOUT_LINES)
    throw invalid('lines', `must be an array of 1 to ${MAX_CHECKOUT_LINES} lines`);
  value.lines.forEach((line, index) => {
    const field = (name: string) => `lines[${index}]${name === 'body' ? '' : `.${name}`}`;
    if (!line || typeof line !== 'object' || Array.isArray(line))
      throw invalid(field('body'), 'must be an object');
    const item = line as Record<string, unknown>;
    if (Object.keys(item).some((key) => key !== 'pokemonId' && key !== 'itemId' && key !== 'quantity'))
      throw invalid(field('body'), 'contains unknown fields');
    if (item.pokemonId !== undefined && item.itemId !== undefined)
      throw invalid(field('body'), 'provide either pokemonId or itemId, not both');
    const productField = item.itemId !== undefined ? 'itemId' : 'pokemonId';
    for (const [name, maximum] of [
      [productField, undefined],
      ['quantity', 99],
    ] as const) {
      if (
        typeof item[name] !== 'number' ||
        !Number.isInteger(item[name]) ||
        (item[name] as number) < 1 ||
        (maximum && (item[name] as number) > maximum)
      )
        throw invalid(
          field(name),
          maximum ? `must be an integer from 1 to ${maximum}` : 'must be a positive integer',
        );
    }
  });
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
