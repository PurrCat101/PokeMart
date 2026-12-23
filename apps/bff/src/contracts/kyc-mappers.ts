import { AppError, asRecord } from './shared.js';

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
