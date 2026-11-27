import { existsSync } from 'node:fs';
import { z } from 'zod';

// Local dev convenience: load .env (api/ or repo root). Real env vars always win.
if (!process.env.VITEST) {
  const envFile = ['.env', '../.env'].find((p) => existsSync(p));
  if (envFile) process.loadEnvFile(envFile);
}

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(3000),
  LOG_LEVEL: z.string().default('info'),
  DATABASE_URL: z.string().default('postgres://leads:leads@localhost:5432/leads'),
  REDIS_URL: z.string().default('redis://localhost:6379'),
  CORS_ORIGIN: z.string().default('*'),

  LLM_PROVIDER: z.enum(['auto', 'openai', 'anthropic', 'mock']).default('auto'),
  LLM_TIMEOUT_MS: z.coerce.number().int().positive().default(30_000),
  OPENAI_API_KEY: z.string().optional(),
  OPENAI_MODEL: z.string().default('gpt-4o-mini'),
  OPENAI_BASE_URL: z.string().default('https://api.openai.com/v1'),
  ANTHROPIC_API_KEY: z.string().optional(),
  ANTHROPIC_MODEL: z.string().default('claude-sonnet-4-5'),
  ANTHROPIC_BASE_URL: z.string().default('https://api.anthropic.com/v1'),

  JOB_ATTEMPTS: z.coerce.number().int().min(1).default(5),
  JOB_BACKOFF_MS: z.coerce.number().int().min(100).default(2_000),
  WORKER_CONCURRENCY: z.coerce.number().int().min(1).default(4),

  // Where the worker sends extracted leads (n8n "Webhook" trigger URL). Empty = skip alerts.
  N8N_ALERT_WEBHOOK_URL: z.string().optional(),
  // Shared secret used in both directions between this service and n8n.
  N8N_WEBHOOK_SECRET: z.string().min(1).default('change-me'),
  // Public URL of this API as seen from n8n, used to tell n8n where to call back.
  API_PUBLIC_URL: z.string().default('http://localhost:3000'),
});

export type Config = z.infer<typeof envSchema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  // Treat empty strings from .env files as "unset".
  const cleaned = Object.fromEntries(
    Object.entries(env).filter(([, v]) => v !== undefined && v !== ''),
  );
  return envSchema.parse(cleaned);
}

export const config = loadConfig();
