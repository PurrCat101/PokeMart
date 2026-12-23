import {
  AppError,
  validUuid,
  asRecord,
  mapPokemon,
  mapCatalog,
  mapWallet,
  mapAuthUser,
  mapLogin,
  mapRefresh,
  mapKyc,
  mapItem,
  mapItemPage,
  mapItemCategories,
  mapItemInventory,
  mapTopUp,
  validateTopUp,
  validateKycSubmission,
  mapAccountInfo,
  mapInventory,
  mapPurchase,
  mapShipment,
  mapPaymentMethod,
  mapPaymentMethodList,
  validatePaymentMethod,
  mapNotificationPage,
  mapPurchasePage,
  pageParams,
  positivePathId,
  validatePurchase,
  validateCheckout,
  mapCheckout,
} from './contracts.js';
import crypto from 'node:crypto';
import express, { NextFunction, Request, Response as ExpressResponse } from 'express';
import { registry, observeRequest, observeUpstream, countUpstreamFailure } from './metrics.js';
import { installLogShipper } from './log-shipper.js';

const app = express();
const port = Number(process.env.PORT ?? 4001);
const upstreamBase = (process.env.POKEMART_API_BASE_URL ?? 'http://localhost:4000').replace(/\/$/, '');
const serviceName = 'bff';
installLogShipper(serviceName);
const validRequestId = /^[A-Za-z0-9_-]{1,64}$/;
const knownCodes = new Set([
  'CHECKOUT_NOT_FOUND',
  'QUOTE_CHANGED',
  'QUOTE_REQUIRED',
  'COUPON_NOT_BETTER',
  'COUPON_UNAVAILABLE',
  'CLAIM_WINDOW_CLOSED',
  'ADMIN_FORBIDDEN',
  'VERSION_CONFLICT',
  'VERSION_REQUIRED',
  'REQUEST_CONFLICT',
  'CLAIM_NOT_FOUND',
  'INVALID_CLAIM_DECISION',
  'RECEIPT_STATE_CONFLICT',
  'WALLET_ENTRY_NOT_FOUND',
  'VALIDATION_ERROR',
  'UNKNOWN_QUERY_PARAMETER',
  'INVALID_JSON',
  'UNSUPPORTED_MEDIA_TYPE',
  'UNAUTHORIZED',
  'INVALID_CREDENTIALS',
  'INVALID_REFRESH_TOKEN',
  'POKEMON_NOT_FOUND',
  'USER_NOT_FOUND',
  'PURCHASE_NOT_FOUND',
  'POKEMON_NOT_FOR_SALE',
  'ITEM_NOT_FOUND',
  'ITEM_NOT_FOR_SALE',
  'INSUFFICIENT_STOCK',
  'INSUFFICIENT_FUNDS',
  'PURCHASE_DUPLICATE',
  'KYC_LEVEL_REQUIRED',
  'KYC_PENDING_REVIEW',
  'CHECKOUT_ID_CONFLICT',
  'KYC_ALREADY_PENDING',
  'KYC_ALREADY_VERIFIED',
  'TOP_UP_DUPLICATE',
  'TOP_UP_NOT_FOUND',
  'PAYMENT_FAILED',
  'NOTIFICATION_NOT_FOUND',
  'PAYMENT_METHOD_INVALID',
  'PAYMENT_METHOD_REJECTED',
  'PAYMENT_METHOD_REQUIRED',
  'PAYMENT_METHOD_NOT_FOUND',
  'PAYMENT_METHOD_EXPIRED',
]);
const swaggerOrigins = new Set(['http://localhost:8081', 'http://127.0.0.1:8081']);

function log(fields: Record<string, unknown>) {
  console.log(
    JSON.stringify({
      timestamp: new Date().toISOString(),
      service: serviceName,
      environment: process.env.NODE_ENV ?? 'development',
      ...fields,
    }),
  );
}
// `retryable` tells the client whether the same request may be sent again unchanged (transient failures only).
function errorBody(error: AppError, requestId: string) {
  return {
    error: {
      code: error.code,
      message: error.message,
      requestId,
      retryable: error.status === 503,
      details: error.details,
    },
  };
}

// Refresh token cookie (specs/14-auth-sessions.md, section 5). The browser never reads it; only these routes do.
const refreshCookieName = 'pokemart_rt';
const refreshCookieSecure = process.env.AUTH_COOKIE_SECURE === 'true';
const sessionMaxAgeSeconds = Number(process.env.SESSION_MAX_AGE_SECONDS ?? 8 * 60 * 60);
const allowedAuthOrigins = new Set(
  (
    process.env.AUTH_ALLOWED_ORIGINS ??
    'http://localhost:3000,http://127.0.0.1:3000,http://localhost:4003,http://127.0.0.1:4003,http://localhost:4001,http://127.0.0.1:4001'
  )
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean),
);
function readCookie(req: Request, name: string): string | undefined {
  for (const part of (req.header('cookie') ?? '').split(';')) {
    const [key, ...rest] = part.trim().split('=');
    if (key === name) return rest.join('=') || undefined;
  }
  return undefined;
}
function cookieAttributes(maxAge: number): string {
  return [
    'Path=/api/auth',
    'HttpOnly',
    'SameSite=Strict',
    `Max-Age=${maxAge}`,
    ...(refreshCookieSecure ? ['Secure'] : []),
  ].join('; ');
}
function setRefreshCookie(res: ExpressResponse, value: unknown): void {
  if (typeof value !== 'string' || value.length < 20 || value.length > 256)
    throw new AppError(503, 'DEPENDENCY_UNAVAILABLE', 'PokéMart API returned an invalid session response');
  res.append('Set-Cookie', `${refreshCookieName}=${value}; ${cookieAttributes(sessionMaxAgeSeconds)}`);
}
function clearRefreshCookie(res: ExpressResponse): void {
  res.append('Set-Cookie', `${refreshCookieName}=; ${cookieAttributes(0)}`);
}
// Browsers send Origin on cross-site and same-origin POSTs. A present Origin that is not allowed is rejected; a missing one (non-browser client) is allowed.
function requireAllowedOrigin(req: Request): void {
  const origin = req.header('origin');
  if (origin && !allowedAuthOrigins.has(origin))
    throw new AppError(403, 'FORBIDDEN_ORIGIN', 'Request origin is not allowed');
}
async function callUpstream(
  req: Request,
  path: string,
  method = 'GET',
  body?: unknown,
): Promise<globalThis.Response> {
  const timeout = method === 'GET' ? 3000 : 5000;
  const attempts = method === 'GET' ? 2 : 1;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);
    const started = Date.now();
    try {
      const response = await fetch(`${upstreamBase}${path}`, {
        method,
        signal: controller.signal,
        headers: {
          'X-Request-Id': resRequestId(req),
          ...(req.header('if-match') ? { 'If-Match': req.header('if-match')! } : {}),
          ...(req.header('idempotency-key') ? { 'Idempotency-Key': req.header('idempotency-key')! } : {}),
          ...(req.header('authorization') ? { Authorization: req.header('authorization') as string } : {}),
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      observeUpstream(response.status, (Date.now() - started) / 1000);
      log({
        severity: 'info',
        requestId: resRequestId(req),
        upstreamStatus: response.status,
        upstreamDurationMs: Date.now() - started,
      });
      clearTimeout(timer);
      return response;
    } catch {
      clearTimeout(timer);
      countUpstreamFailure();
    }
  }
  throw new AppError(503, 'DEPENDENCY_UNAVAILABLE', 'Catalog service is temporarily unavailable');
}
function resRequestId(req: Request) {
  return (req as any).requestId as string;
}
async function relay(
  req: Request,
  res: ExpressResponse,
  path: string,
  method = 'GET',
  body?: unknown,
  mapResponse?: (payload: unknown) => unknown,
) {
  const upstream = await callUpstream(req, path, method, body);
  const raw = await upstream.text();
  let payload: unknown;
  try {
    payload = raw ? JSON.parse(raw) : undefined;
  } catch {
    throw new AppError(503, 'DEPENDENCY_UNAVAILABLE', 'PokéMart API returned an invalid response');
  }
  const authenticate = upstream.headers.get('www-authenticate');
  if (authenticate) res.setHeader('WWW-Authenticate', authenticate);
  if (upstream.status >= 500) {
    // Keep the upstream's dependency-specific wording (for example the KYC service) when it names one; never leak other 5xx text.
    const known =
      upstream.status === 503 &&
      (payload as any)?.error?.code === 'DEPENDENCY_UNAVAILABLE' &&
      typeof (payload as any)?.error?.message === 'string';
    throw new AppError(
      503,
      'DEPENDENCY_UNAVAILABLE',
      known ? (payload as any).error.message : 'Catalog service is temporarily unavailable',
    );
  }
  if (upstream.status >= 400) {
    const code = (payload as any)?.error?.code;
    if (!knownCodes.has(code)) throw new AppError(500, 'INTERNAL_ERROR', 'An unexpected error occurred');
    // Re-issue the envelope so every public error has the same fields (including retryable) and the BFF request id.
    const details = Array.isArray((payload as any).error.details) ? (payload as any).error.details : [];
    throw new AppError(upstream.status, code, String((payload as any).error.message ?? ''), details);
  }
  if (upstream.headers.get('idempotent-replayed') === 'true') res.setHeader('Idempotent-Replayed', 'true'); // a retried checkout answered from the stored result
  const location = upstream.headers.get('location');
  if (location) res.setHeader('Location', location.replace(/^\/pokemart\/v1\//, '/api/')); // never expose the internal service path
  if (upstream.status < 400 && mapResponse) payload = mapResponse(payload);
  if (upstream.status === 201 && payload && typeof payload === 'object' && 'purchaseId' in payload) {
    res.setHeader('Location', `/api/purchases/${payload.purchaseId}`);
  }
  res.status(upstream.status).send(payload);
}

app.use((req, res, next) => {
  const origin = req.header('origin');
  if (origin && swaggerOrigins.has(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader(
      'Access-Control-Allow-Headers',
      'Authorization, Content-Type, X-Request-Id, If-Match, Idempotency-Key',
    );
    res.setHeader('Access-Control-Expose-Headers', 'X-Request-Id, Location, Idempotent-Replayed');
  }
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});
app.use((req, res, next) => {
  (req as any).requestId = validRequestId.test(req.header('x-request-id') ?? '')
    ? req.header('x-request-id')
    : crypto.randomUUID();
  res.setHeader('X-Request-Id', resRequestId(req));
  const start = Date.now();
  res.on('finish', () => {
    observeRequest(req.method, req.route?.path, res.statusCode, (Date.now() - start) / 1000);
    if (req.route?.path !== '/metrics')
      log({
        severity: 'info',
        requestId: resRequestId(req),
        method: req.method,
        route: req.route?.path ?? req.path,
        statusCode: res.statusCode,
        durationMs: Date.now() - start,
      });
  });
  next();
});
app.use((req, _res, next) =>
  req.method === 'POST' &&
  [
    '/api/auth/login',
    '/api/auth/refresh',
    '/api/auth/logout',
    '/api/purchases',
    '/api/checkouts',
    '/api/wallet/top-ups',
    '/api/wallet/payment-methods',
    '/api/kyc/submissions',
  ].includes(req.path) &&
  !req.is('application/json')
    ? next(new AppError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Content-Type must be application/json'))
    : next(),
);
app.use(express.json({ strict: false }));

app.get('/health', (_req, res) => res.json({ status: 'ok' }));
// Operational endpoint for Prometheus; intentionally not part of the public OpenAPI contract.
app.get('/metrics', async (_req, res) => {
  res.set('Content-Type', registry.contentType);
  res.send(await registry.metrics());
});
app.get('/ready', async (req, res, next) => {
  try {
    const result = await callUpstream(req, '/ready');
    if (result.status !== 200)
      return res.status(503).json({ status: 'not_ready', checks: { pokemartApi: 'unavailable' } });
    return res.json({ status: 'ready', checks: { pokemartApi: 'ok' } });
  } catch (error) {
    next(error);
  }
});
app.post('/api/auth/login', async (req, res, next) => {
  try {
    await relay(req, res, '/pokemart/v1/auth/login', 'POST', req.body, (payload) => {
      const mapped = mapLogin(payload);
      setRefreshCookie(res, asRecord(payload).refreshToken);
      return mapped;
    });
  } catch (error) {
    next(error);
  }
});
app.post('/api/auth/refresh', async (req, res, next) => {
  try {
    requireAllowedOrigin(req);
    const token = readCookie(req, refreshCookieName);
    if (!token)
      throw new AppError(401, 'INVALID_REFRESH_TOKEN', 'The refresh token is not valid. Sign in again.');
    await relay(req, res, '/pokemart/v1/auth/refresh', 'POST', { refreshToken: token }, (payload) => {
      const mapped = mapRefresh(payload);
      const body = asRecord(payload);
      if (typeof body.refreshToken === 'string') setRefreshCookie(res, body.refreshToken); // null on a grace-window answer: keep the cookie as it is
      return mapped;
    });
  } catch (error) {
    if (error instanceof AppError && error.status === 401) clearRefreshCookie(res);
    next(error);
  }
});
app.post('/api/auth/logout', async (req, res, next) => {
  try {
    requireAllowedOrigin(req);
    const token = readCookie(req, refreshCookieName);
    if (token) {
      // Logout always ends with 204 and a cleared cookie, even if the API cannot be reached: the cookie is the client's session.
      try {
        await callUpstream(req, '/pokemart/v1/auth/logout', 'POST', { refreshToken: token });
      } catch {
        log({ severity: 'warn', event: 'logout_upstream_failed', requestId: resRequestId(req) });
      }
    }
    clearRefreshCookie(res);
    res.status(204).end();
  } catch (error) {
    next(error);
  }
});
app.get('/api/auth/me', async (req, res, next) => {
  try {
    await relay(req, res, '/pokemart/v1/auth/me', 'GET', undefined, (payload) => ({
      user: mapAuthUser(asRecord(payload).user),
    }));
  } catch (error) {
    next(error);
  }
});
app.get('/api/account-info', async (req, res, next) => {
  try {
    await relay(req, res, '/pokemart/v1/account-info', 'GET', undefined, mapAccountInfo);
  } catch (error) {
    next(error);
  }
});
app.get('/api/pokemon', async (req, res, next) => {
  try {
    const { limit, offset } = pageParams(req, ['q', 'type', 'inStock']);
    const filters = new URLSearchParams();
    for (const field of ['q', 'type', 'inStock'])
      if (typeof req.query[field] === 'string') filters.set(field, req.query[field] as string);
    await relay(
      req,
      res,
      `/pokemart/v1/catalog/pokemon?limit=${limit}&offset=${offset}${filters.size ? `&${filters}` : ''}`,
      'GET',
      undefined,
      mapCatalog,
    );
  } catch (error) {
    next(error);
  }
});
app.get('/api/items', async (req, res, next) => {
  try {
    const { limit, offset } = pageParams(req, ['q', 'category', 'inStock']);
    const filters = new URLSearchParams();
    for (const field of ['q', 'category', 'inStock'])
      if (typeof req.query[field] === 'string') filters.set(field, req.query[field] as string);
    await relay(
      req,
      res,
      `/pokemart/v1/catalog/items?limit=${limit}&offset=${offset}${filters.size ? `&${filters}` : ''}`,
      'GET',
      undefined,
      mapItemPage,
    );
  } catch (error) {
    next(error);
  }
});
app.get('/api/item-categories', async (req, res, next) => {
  try {
    await relay(req, res, '/pokemart/v1/catalog/item-categories', 'GET', undefined, mapItemCategories);
  } catch (error) {
    next(error);
  }
});
app.get('/api/items/inventory', async (req, res, next) => {
  try {
    await relay(req, res, '/pokemart/v1/items/inventory', 'GET', undefined, mapItemInventory);
  } catch (error) {
    next(error);
  }
});
app.get('/api/items/:id', async (req, res) => {
  positivePathId(req.params.id);
  await relay(req, res, '/pokemart/v1/catalog/items/' + req.params.id, 'GET', undefined, mapItem);
});
app.get('/api/pokemon/:id', async (req, res, next) => {
  try {
    positivePathId(req.params.id);
    await relay(req, res, `/pokemart/v1/catalog/pokemon/${req.params.id}`, 'GET', undefined, mapPokemon);
  } catch (error) {
    next(error);
  }
});
app.get(['/api/wallet/transactions', '/api/wallet/transactions/:id'], async (req, res) => {
  await relay(req, res, '/pokemart/v1' + req.originalUrl.slice(4));
});
app.get('/api/wallet', async (req, res, next) => {
  try {
    await relay(req, res, '/pokemart/v1/wallet', 'GET', undefined, mapWallet);
  } catch (error) {
    next(error);
  }
});
app.get('/api/kyc/status', async (req, res, next) => {
  try {
    await relay(req, res, '/pokemart/v1/kyc/status', 'GET', undefined, mapKyc);
  } catch (error) {
    next(error);
  }
});
app.post('/api/kyc/submissions', async (req, res, next) => {
  try {
    validateKycSubmission(req.body);
    await relay(req, res, '/pokemart/v1/kyc/submissions', 'POST', req.body, mapKyc);
  } catch (error) {
    next(error);
  }
});
app.get('/api/wallet/top-ups/:id', async (req, res, next) => {
  try {
    if (!validUuid.test(req.params.id))
      throw new AppError(400, 'VALIDATION_ERROR', 'Request validation failed', [
        { field: 'id', message: 'must be a UUID' },
      ]);
    await relay(req, res, `/pokemart/v1/wallet/top-ups/${req.params.id}`, 'GET', undefined, mapTopUp);
  } catch (error) {
    next(error);
  }
});
app.get('/api/wallet/payment-methods', async (req, res, next) => {
  try {
    await relay(req, res, '/pokemart/v1/wallet/payment-methods', 'GET', undefined, mapPaymentMethodList);
  } catch (error) {
    next(error);
  }
});
app.delete('/api/wallet/payment-methods/:id', async (req, res, next) => {
  try {
    if (!validUuid.test(req.params.id))
      throw new AppError(400, 'VALIDATION_ERROR', 'Request validation failed', [
        { field: 'id', message: 'must be a UUID' },
      ]);
    await relay(req, res, `/pokemart/v1/wallet/payment-methods/${req.params.id}`, 'DELETE');
  } catch (error) {
    next(error);
  }
});
app.post('/api/wallet/payment-methods', async (req, res, next) => {
  try {
    validatePaymentMethod(req.body);
    await relay(req, res, '/pokemart/v1/wallet/payment-methods', 'POST', req.body, mapPaymentMethod);
  } catch (error) {
    next(error);
  }
});
app.post('/api/wallet/top-ups', async (req, res, next) => {
  try {
    validateTopUp(req.body);
    await relay(req, res, '/pokemart/v1/wallet/top-ups', 'POST', req.body, mapTopUp);
  } catch (error) {
    next(error);
  }
});
app.get('/api/inventory', async (req, res, next) => {
  try {
    await relay(req, res, '/pokemart/v1/inventory', 'GET', undefined, mapInventory);
  } catch (error) {
    next(error);
  }
});
app.get('/api/purchases', async (req, res, next) => {
  try {
    const { limit, offset } = pageParams(req, ['kind']);
    const kind = req.query.kind;
    if (kind !== undefined && kind !== 'POKEMON' && kind !== 'ITEM')
      throw new AppError(400, 'VALIDATION_ERROR', 'Request validation failed', [
        { field: 'kind', message: 'must be POKEMON or ITEM' },
      ]);
    await relay(
      req,
      res,
      `/pokemart/v1/purchases?limit=${limit}&offset=${offset}${kind ? `&kind=${kind}` : ''}`,
      'GET',
      undefined,
      mapPurchasePage,
    );
  } catch (error) {
    next(error);
  }
});
app.get('/api/purchases/:id', async (req, res, next) => {
  try {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(req.params.id))
      throw new AppError(400, 'VALIDATION_ERROR', 'Request validation failed', [
        { field: 'id', message: 'must be a UUID' },
      ]);
    await relay(req, res, `/pokemart/v1/purchases/${req.params.id}`, 'GET', undefined, mapPurchase);
  } catch (error) {
    next(error);
  }
});
app.get('/api/purchases/:id/shipment', async (req, res, next) => {
  try {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(req.params.id))
      throw new AppError(400, 'VALIDATION_ERROR', 'Request validation failed', [
        { field: 'id', message: 'must be a UUID' },
      ]);
    await relay(req, res, `/pokemart/v1/purchases/${req.params.id}/shipment`, 'GET', undefined, mapShipment);
  } catch (error) {
    next(error);
  }
});
// Inbox (specs/13-notifications.md, section 9). Only the owner's rows are reachable; another user's id gets 404.
app.get('/api/notifications', async (req, res, next) => {
  try {
    const { limit, offset } = pageParams(req);
    await relay(
      req,
      res,
      `/pokemart/v1/notifications?limit=${limit}&offset=${offset}`,
      'GET',
      undefined,
      mapNotificationPage,
    );
  } catch (error) {
    next(error);
  }
});
app.post('/api/notifications/read-all', async (req, res, next) => {
  try {
    await relay(req, res, '/pokemart/v1/notifications/read-all', 'POST');
  } catch (error) {
    next(error);
  }
});
app.post('/api/notifications/:id/read', async (req, res, next) => {
  try {
    if (!validUuid.test(req.params.id))
      throw new AppError(400, 'VALIDATION_ERROR', 'Request validation failed', [
        { field: 'id', message: 'must be a UUID' },
      ]);
    await relay(req, res, `/pokemart/v1/notifications/${req.params.id}/read`, 'POST');
  } catch (error) {
    next(error);
  }
});
app.post('/api/purchases', async (req, res, next) => {
  try {
    validatePurchase(req.body);
    await relay(req, res, '/pokemart/v1/purchases', 'POST', req.body, mapPurchase);
  } catch (error) {
    next(error);
  }
});
app.post('/api/checkouts', async (req, res, next) => {
  try {
    validateCheckout(req.body);
    await relay(req, res, '/pokemart/v1/checkouts', 'POST', req.body, mapCheckout);
  } catch (error) {
    next(error);
  }
});
app.get('/api/checkouts/:id', async (req, res) =>
  relay(
    req,
    res,
    '/pokemart/v1/checkouts/' + encodeURIComponent(String(req.params.id)),
    'GET',
    undefined,
    mapCheckout,
  ),
);
app.all(
  [
    '/api/admin/coupon-runs',
    '/api/admin/coupon-runs/:id/retry',
    '/api/admin/catalog-options',
    '/api/admin/promotions/:id/preview',
    '/api/checkout-quotes',
    '/api/promotions',
    '/api/me/coupons',
    '/api/admin/promotions',
    '/api/admin/promotions/:id/publish',
    '/api/admin/promotions/:id/pause',
    '/api/admin/promotions/:id/resume',
    '/api/admin/promotions/:id/edit',
    '/api/membership',
    '/api/loyalty/transactions',
    '/api/admin/membership-policies',
    '/api/purchases/:id/receipt',
    '/api/purchases/:id/accept',
    '/api/purchases/:id/claims',
    '/api/me/claims',
    '/api/me/claims/:id',
    '/api/admin/claims',
    '/api/admin/claims/:id',
    '/api/me/claims/:id/responses',
    '/api/admin/claims/:id/review',
    '/api/admin/claims/:id/request-info',
    '/api/admin/claims/:id/decision',
    '/api/admin/audit-log',
  ],
  async (req, res, next) => {
    if (!['GET', 'POST'].includes(req.method)) return next();
    if (req.method === 'POST' && !req.is('application/json'))
      throw new AppError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Expected JSON');
    await relay(
      req,
      res,
      '/pokemart/v1' + req.originalUrl.slice(4),
      req.method,
      req.method === 'GET' ? undefined : req.body,
    );
  },
);

app.use((error: any, req: Request, res: ExpressResponse, _next: NextFunction) => {
  const appError =
    error instanceof AppError
      ? error
      : error?.type === 'entity.parse.failed'
        ? new AppError(400, 'INVALID_JSON', 'Malformed JSON request body')
        : new AppError(500, 'INTERNAL_ERROR', 'An unexpected error occurred');
  if (!(error instanceof AppError) && error?.type !== 'entity.parse.failed')
    log({ severity: 'error', requestId: resRequestId(req), message: error?.message });
  res.status(appError.status).json(errorBody(appError, resRequestId(req)));
});
app.listen(port, () => log({ severity: 'info', message: `Listening on ${port}` }));
