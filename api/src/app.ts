import cors from 'cors';
import express, { type ErrorRequestHandler } from 'express';
import { ZodError } from 'zod';
import type { LeadStore } from './lib/leadsRepo.js';
import { logger } from './lib/logger.js';
import type { LeadQueue } from './queue.js';
import { leadsRouter } from './routes/leads.js';
import { webhooksRouter } from './routes/webhooks.js';

export interface AppDeps {
  store: LeadStore;
  queue: LeadQueue;
  webhookSecret: string;
  corsOrigin?: string;
}

// Express 5 forwards rejected promises from async handlers to the error handler.
export function createApp(deps: AppDeps) {
  const app = express();
  app.disable('x-powered-by');
  app.use(cors({ origin: deps.corsOrigin ?? '*' }));
  app.use(express.json({ limit: '256kb' }));

  app.get('/api/health', async (_req, res) => {
    const check = async (fn: () => Promise<void>) =>
      fn().then(
        () => 'ok' as const,
        () => 'down' as const,
      );
    const [db, redis] = await Promise.all([check(() => deps.store.ping()), check(() => deps.queue.ping())]);
    const ok = db === 'ok' && redis === 'ok';
    res.status(ok ? 200 : 503).json({ status: ok ? 'ok' : 'degraded', db, redis });
  });

  app.use('/api/leads', leadsRouter(deps));
  app.use('/api/webhooks', webhooksRouter({ store: deps.store, secret: deps.webhookSecret }));

  app.use((_req, res) => {
    res.status(404).json({ error: 'not_found' });
  });

  const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
    if (err instanceof ZodError) {
      const issues = err.issues.map((i) => ({ path: i.path, message: i.message }));
      res.status(400).json({ error: 'validation_error', issues });
      return;
    }
    if (err?.type === 'entity.parse.failed') {
      res.status(400).json({ error: 'invalid_json' });
      return;
    }
    logger.error({ err }, 'unhandled error');
    res.status(500).json({ error: 'internal_error' });
  };
  app.use(errorHandler);

  return app;
}
