import { commerceRoutes } from './commerce-routes.js';
import { registerWalletRoutes } from './wallet-routes.js';
import { registry, observeRequest } from './metrics.js';
import { installLogShipper } from './log-shipper.js';
import express, { NextFunction, Request, Response } from 'express';
import { AppError } from './ledger.js';
import { validUuid } from './checkout-contract.js';
import { Row, pool } from './db.js';
import { serviceName, log } from './logger.js';
import { requestId, userId, isDuplicateEntry } from './http-support.js';
import { authenticate, registerAuthRoutes } from './auth/index.js';
import { registerCatalogRoutes } from './catalog-routes.js';
import { registerPurchaseRoutes } from './purchase-routes.js';
import { registerInboxRoutes } from './inbox-routes.js';
import { registerAccountRoutes } from './account-routes.js';
const port = Number(process.env.PORT ?? 4000);
installLogShipper(serviceName);
const paymentBaseUrl = (process.env.PAYMENT_BASE_URL ?? 'http://localhost:4004').replace(/\/$/, '');
const app = express();

function errorBody(error: AppError, id: string) {
  return { error: { code: error.code, message: error.message, requestId: id, details: error.details } };
}
app.use((req, res, next) => {
  const id = requestId(req);
  res.locals.requestId = id;
  res.setHeader('X-Request-Id', id);
  const start = Date.now();
  res.on('finish', () => {
    observeRequest(req.method, req.route?.path, res.statusCode, (Date.now() - start) / 1000);
    if (req.route?.path !== '/metrics')
      log({
        severity: 'info',
        requestId: id,
        method: req.method,
        route: req.route?.path ?? req.path,
        statusCode: res.statusCode,
        durationMs: Date.now() - start,
      });
  });
  next();
});
app.use((req, res, next) => {
  const origin = req.header('origin');
  if (origin === 'http://localhost:8081' || origin === 'http://127.0.0.1:8081') {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-Request-Id');
    res.setHeader('Access-Control-Expose-Headers', 'X-Request-Id, Location');
  }
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});
app.use((req, _res, next) => {
  if (
    req.method === 'POST' &&
    [
      '/pokemart/v1/auth/login',
      '/pokemart/v1/purchases',
      '/pokemart/v1/wallet/top-ups',
      '/pokemart/v1/kyc/submissions',
    ].includes(req.path) &&
    !req.is('application/json')
  )
    return next(new AppError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Content-Type must be application/json'));
  next();
});
app.use(express.json({ strict: false }));

app.get('/health', (_req, res) => res.json({ status: 'ok' }));
// Operational endpoint for Prometheus; intentionally not part of the OpenAPI contract.
app.get('/metrics', async (_req, res) => {
  res.set('Content-Type', registry.contentType);
  res.send(await registry.metrics());
});
app.get('/ready', async (_req, res) => {
  try {
    await pool.query('SELECT 1');
    const [rows] = await pool.query(
      'SELECT COUNT(*) AS count FROM listings WHERE pokemon_source_id IS NOT NULL',
    );
    const [userRows] = await pool.query('SELECT COUNT(*) AS count FROM users');
    if (Number((rows as Row[])[0].count) === 0 || Number((userRows as Row[])[0].count) === 0) {
      return res.status(503).json({ status: 'not_ready', checks: { mysql: 'uninitialized' } });
    }
    return res.json({ status: 'ready', checks: { mysql: 'ok' } });
  } catch {
    return res.status(503).json({ status: 'not_ready', checks: { mysql: 'unavailable' } });
  }
});

registerAuthRoutes(app);
registerAccountRoutes(app);
registerCatalogRoutes(app);
registerPurchaseRoutes(app);
registerInboxRoutes(app);
registerWalletRoutes(app, pool, authenticate, userId, validUuid, isDuplicateEntry, paymentBaseUrl);

app.use('/pokemart/v1', commerceRoutes(pool, authenticate));

app.use((error: Error & { type?: string }, req: Request, res: Response, _next: NextFunction) => {
  const appError =
    error instanceof AppError
      ? error
      : error?.type === 'entity.parse.failed'
        ? new AppError(400, 'INVALID_JSON', 'Malformed JSON request body')
        : new AppError(500, 'INTERNAL_ERROR', 'An unexpected error occurred');
  if (!(error instanceof AppError) && error?.type !== 'entity.parse.failed')
    log({ severity: 'error', requestId: res.locals.requestId, message: error?.message });
  if (appError.code === 'UNAUTHORIZED') res.setHeader('WWW-Authenticate', 'Bearer');
  res.status(appError.status).json(errorBody(appError, res.locals.requestId ?? requestId(req)));
});

app.listen(port, () => log({ severity: 'info', message: `Listening on ${port}` }));
