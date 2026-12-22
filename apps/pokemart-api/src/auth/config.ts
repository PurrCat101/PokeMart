// Session settings (specs/14-auth-sessions.md, section 7). Defaults are the lab values; tests may backdate rows instead of changing these.
export const jwtSecret = process.env.AUTH_JWT_SECRET ?? '';
if (!jwtSecret || Buffer.byteLength(jwtSecret) < 32) {
  throw new Error('AUTH_JWT_SECRET must be configured with at least 32 bytes');
}
function positiveSeconds(name: string, fallback: number): number {
  const value = Number(process.env[name] ?? fallback);
  if (!Number.isInteger(value) || value < 1) throw new Error(`${name} must be a positive integer`);
  return value;
}
export const accessTokenLifetimeSeconds = positiveSeconds('ACCESS_TOKEN_TTL_SECONDS', 15 * 60);
export const refreshIdleTtlSeconds = positiveSeconds('REFRESH_IDLE_TTL_SECONDS', 30 * 60);
export const sessionMaxAgeSeconds = positiveSeconds('SESSION_MAX_AGE_SECONDS', 8 * 60 * 60);
export const refreshReuseGraceMs = Number(process.env.REFRESH_REUSE_GRACE_MS ?? 10000);
if (!Number.isInteger(refreshReuseGraceMs) || refreshReuseGraceMs < 0)
  throw new Error('REFRESH_REUSE_GRACE_MS must be a non-negative integer');
