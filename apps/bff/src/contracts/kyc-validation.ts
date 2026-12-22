import { AppError } from './shared.js';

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
