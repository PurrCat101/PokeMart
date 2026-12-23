import { AppError, asRecord } from './shared.js';
import { mapKyc } from './kyc-mappers.js';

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
