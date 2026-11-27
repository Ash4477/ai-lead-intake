import { Worker } from 'bullmq';
import { config } from './config.js';
import { pool } from './db.js';
import { PgLeadStore } from './lib/leadsRepo.js';
import { logger } from './lib/logger.js';
import { N8nNotifier } from './lib/n8n.js';
import { createProvider } from './llm/index.js';
import { processLeadJob } from './processor.js';
import { createRedisConnection, QUEUE_NAME, type LeadJobData } from './queue.js';

const store = new PgLeadStore(pool);
const provider = createProvider(config);
const notifier = new N8nNotifier({
  webhookUrl: config.N8N_ALERT_WEBHOOK_URL,
  secret: config.N8N_WEBHOOK_SECRET,
  callbackUrl: `${config.API_PUBLIC_URL}/api/webhooks/n8n`,
});

const worker = new Worker<LeadJobData>(QUEUE_NAME, (job) => processLeadJob({ store, provider, notifier }, job), {
  connection: createRedisConnection(),
  concurrency: config.WORKER_CONCURRENCY,
});

worker.on('completed', (job, outcome) => logger.info({ jobId: job.id, outcome }, 'job completed'));
worker.on('failed', (job, err) =>
  logger.warn({ jobId: job?.id, attempt: job?.attemptsMade, err: err.message }, 'job attempt failed'),
);
worker.on('error', (err) => logger.error({ err }, 'worker error'));

logger.info(
  { provider: provider.name, concurrency: config.WORKER_CONCURRENCY, alerts: Boolean(config.N8N_ALERT_WEBHOOK_URL) },
  'worker started',
);

async function shutdown(signal: string) {
  logger.info({ signal }, 'shutting down worker');
  await worker.close();
  await pool.end();
  process.exit(0);
}
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
