import express, { Request, Response } from 'express';
import { config } from './config.js';
import { log } from './log.js';
import { installLogShipper } from './log-shipper.js';
import { Consumer } from './consumer.js';
import { runRelay } from './relay.js';
import { keepConnected } from './rabbit.js';
import { registry } from './metrics.js';

installLogShipper('notification-service');

const consumer = new Consumer();
const app = express();

app.get('/health', (_req: Request, res: Response) => res.json({ status: 'ok', mode: config.mode }));
app.get('/ready', (_req: Request, res: Response) => {
  const ready = consumer.ready;
  res.status(ready ? 200 : 503).json({ consuming: ready, breaker: consumer.breakerState, mode: config.mode });
});
app.get('/metrics', async (_req: Request, res: Response) => {
  res.setHeader('Content-Type', registry.contentType);
  res.send(await registry.metrics());
});

app.listen(config.port, () => log({ action: 'start', mode: config.mode, port: config.port, ttlSeconds: Object.fromEntries(Object.entries(config.ttlMsByType).map(([type, ms]) => [type, ms / 1000])) }));

// Both loops run for the life of the process and reconnect on their own.
void runRelay();
void keepConnected('consumer', (connection) => consumer.run(connection));
