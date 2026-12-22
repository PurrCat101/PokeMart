import { AppError, validUuid } from './shared.js';

const MAX_CHECKOUT_LINES = 20;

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
