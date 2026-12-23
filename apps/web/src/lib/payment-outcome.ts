import { ApiError } from './http-client';

// "Uncertain" means money may have moved, so the same reference must be followed instead of paying again.

export function isUncertainTopUp(error: unknown): boolean {
  return (
    !(error instanceof ApiError) ||
    error.status === 0 ||
    error.status >= 500 ||
    error.code === 'TOP_UP_DUPLICATE'
  );
}

export function isUncertainCheckout(error: unknown): boolean {
  return (
    !(error instanceof ApiError) ||
    error.status >= 500 ||
    error.status === 401 ||
    error.code === 'NETWORK_ERROR'
  );
}
