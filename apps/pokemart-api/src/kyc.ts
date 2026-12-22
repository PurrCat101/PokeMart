import { AppError } from './ledger.js';
import { Row, pool, log } from './http-support.js';
const kycBaseUrl = (process.env.KYC_BASE_URL ?? 'http://localhost:4005').replace(/\/$/, '');
const kycApiKey = process.env.KYC_API_KEY ?? 'local-only-kyc-key';
const kycTimeoutMs = Number(process.env.KYC_REQUEST_TIMEOUT_MS ?? 2000);
// level: 0 = not verified, 1 = basic, 2 = full
export type Kyc = { level: number; status: string; updatedAt: string };
// KYC is an internal HTTP service with its own data. Never call it inside a database transaction.
export async function fetchKyc(userId: string): Promise<Kyc> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), kycTimeoutMs);
  try {
    const response = await fetch(`${kycBaseUrl}/kyc/v1/users/${encodeURIComponent(userId)}`, {
      signal: controller.signal,
      headers: { Authorization: `Bearer ${kycApiKey}` },
    });
    if (response.status === 404) return { level: 0, status: 'ACTIVE', updatedAt: new Date().toISOString() };
    if (!response.ok) throw new Error(`kyc status ${response.status}`);
    const body = (await response.json()) as Row;
    if (![0, 1, 2].includes(body.level as number) || typeof body.status !== 'string')
      throw new Error('kyc invalid body');
    return {
      level: body.level as number,
      status: body.status,
      updatedAt: String(body.updatedAt ?? new Date().toISOString()),
    };
  } catch (error) {
    log({ severity: 'warn', message: 'KYC service call failed', reason: (error as Error).message });
    throw new AppError(503, 'DEPENDENCY_UNAVAILABLE', 'KYC service is temporarily unavailable');
  } finally {
    clearTimeout(timer);
  }
}
// Pre-fetches the caller's KYC level only when the listing needs one, so NONE-level products keep working while
// KYC is down (fail closed only above NONE). The failure is deferred so earlier checks (duplicate, 404, not-for-sale)
// keep their documented order; call the returned function at the KYC step inside the transaction.
export async function prefetchKyc(
  listingSql: string,
  listingId: number,
  userId: string,
): Promise<() => Kyc | null> {
  const [rows] = await pool.query(listingSql, [listingId]);
  const required = Number((rows as Row[])[0]?.required ?? 0);
  // Every purchase looks the account up, because an account under review cannot buy anything. Level-0 listings
  // still fail open when KYC is down (nothing to enforce); listings above 0 fail closed. Errors are deferred so
  // earlier checks (duplicate, 404, not-for-sale) keep their documented order.
  try {
    const kyc = await fetchKyc(userId);
    return () => kyc;
  } catch (error) {
    return required === 0
      ? () => null
      : () => {
          throw error;
        };
  }
}
export function assertKyc(kyc: Kyc | null, required: number, label: string) {
  if (kyc?.status === 'PENDING_REVIEW')
    throw new AppError(
      403,
      'KYC_PENDING_REVIEW',
      'Your identity verification is under review. Purchases are unavailable until it is approved.',
    );
  if (required === 0) return;
  if (!kyc || kyc.status !== 'ACTIVE' || kyc.level < required)
    throw new AppError(403, 'KYC_LEVEL_REQUIRED', `This ${label} requires a higher verification level`, [
      { required, current: kyc?.level ?? 0 },
    ]);
}
export async function submitKyc(userId: string, body: unknown): Promise<Kyc> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), kycTimeoutMs);
  try {
    const response = await fetch(`${kycBaseUrl}/kyc/v1/users/${encodeURIComponent(userId)}/submissions`, {
      method: 'POST',
      signal: controller.signal,
      headers: { Authorization: `Bearer ${kycApiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const payload = (await response.json().catch(() => ({}))) as Row;
    if (response.status === 400 && payload.error?.code === 'validation_error')
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        'Request validation failed',
        Array.isArray(payload.error.details) ? payload.error.details : [],
      );
    if (response.status === 409 && payload.error?.code === 'already_pending')
      throw new AppError(409, 'KYC_ALREADY_PENDING', 'A verification request is already under review');
    if (response.status === 409 && payload.error?.code === 'already_verified')
      throw new AppError(409, 'KYC_ALREADY_VERIFIED', 'This account is already verified');
    if (response.status !== 202 || ![0, 1, 2].includes(payload.level) || typeof payload.status !== 'string')
      throw new Error(`kyc submission ${response.status}`);
    return {
      level: payload.level as number,
      status: payload.status,
      updatedAt: String(payload.updatedAt ?? new Date().toISOString()),
    };
  } catch (error) {
    if (error instanceof AppError) throw error;
    log({ severity: 'warn', message: 'KYC submission failed', reason: (error as Error).message });
    throw new AppError(503, 'DEPENDENCY_UNAVAILABLE', 'KYC service is temporarily unavailable');
  } finally {
    clearTimeout(timer);
  }
}
