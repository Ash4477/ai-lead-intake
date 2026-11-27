import { createApp } from './app.js';
import { config } from './config.js';
import { pool } from './db.js';
import { PgLeadStore } from './lib/leadsRepo.js';
import { logger } from './lib/logger.js';
import { migrate } from './migrate.js';
import { createLeadQueue } from './queue.js';

if (config.N8N_WEBHOOK_SECRET === 'change-me' && config.NODE_ENV === 'production') {
  logger.warn('N8N_WEBHOOK_SECRET is using the default value; set a real secret');
}

await migrate();

const queue = createLeadQueue();
const app = createApp({
  store: new PgLeadStore(pool),
  queue,
  webhookSecret: config.N8N_WEBHOOK_SECRET,
  corsOrigin: config.CORS_ORIGIN,
});

const server = app.listen(config.PORT, () => logger.info({ port: config.PORT }, 'api listening'));

async function shutdown(signal: string) {
  logger.info({ signal }, 'shutting down api');
  server.close();
  await queue.close();
  await pool.end();
  process.exit(0);
}
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
