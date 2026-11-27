import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { config } from './config.js';

export const QUEUE_NAME = 'lead-extraction';

export interface LeadJobData {
  leadId: string;
}

export interface LeadQueue {
  enqueue(leadId: string): Promise<void>;
  ping(): Promise<void>;
  close(): Promise<void>;
}

/** BullMQ requires maxRetriesPerRequest = null on connections used by workers. */
export function createRedisConnection(): Redis {
  return new Redis(config.REDIS_URL, { maxRetriesPerRequest: null });
}

export function createLeadQueue(connection: Redis = createRedisConnection()): LeadQueue {
  const queue = new Queue<LeadJobData>(QUEUE_NAME, {
    connection,
    defaultJobOptions: {
      attempts: config.JOB_ATTEMPTS,
      backoff: { type: 'exponential', delay: config.JOB_BACKOFF_MS },
      removeOnComplete: { count: 1000 },
      removeOnFail: { count: 5000 },
    },
  });

  return {
    async enqueue(leadId) {
      // jobId = leadId: BullMQ ignores a second add with the same id, so
      // duplicate intake requests never cause duplicate LLM calls.
      await queue.add('extract', { leadId }, { jobId: leadId });
    },
    async ping() {
      await connection.ping();
    },
    async close() {
      await queue.close();
      await connection.quit();
    },
  };
}
