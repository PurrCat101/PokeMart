import { AppError, validUuid } from './shared.js';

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
