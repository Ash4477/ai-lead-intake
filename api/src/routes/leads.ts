import { createHash } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { LEAD_STATUSES, type LeadStore } from '../lib/leadsRepo.js';
import { logger } from '../lib/logger.js';
import type { LeadQueue } from '../queue.js';

export const intakeSchema = z.object({
  name: z.string().trim().max(200).optional(),
  email: z.string().trim().toLowerCase().max(320).pipe(z.email()).optional(),
  body: z.string().trim().min(1).max(20_000),
  source: z.string().trim().min(1).max(50).default('api'),
});

const listQuerySchema = z.object({
  status: z.enum(LEAD_STATUSES).optional(),
  intent: z.string().max(50).optional(),
  minUrgency: z.coerce.number().int().min(1).max(5).optional(),
  q: z.string().trim().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

const idSchema = z.uuid();

/** Client-supplied Idempotency-Key wins; otherwise identical payloads dedupe to one lead. */
export function dedupeKey(input: z.infer<typeof intakeSchema>, idempotencyKey?: string): string {
  if (idempotencyKey) return `key:${idempotencyKey.slice(0, 200)}`;
  const hash = createHash('sha256')
    .update([input.source, input.email ?? '', input.body].join('\u0000'))
    .digest('hex');
  return `sha256:${hash}`;
}

export function leadsRouter(deps: { store: LeadStore; queue: LeadQueue }): Router {
  const router = Router();

  router.post('/intake', async (req, res) => {
    const input = intakeSchema.parse(req.body);
    const { lead, duplicate } = await deps.store.create({
      source: input.source,
      name: input.name ?? null,
      email: input.email ?? null,
      body: input.body,
      dedupeKey: dedupeKey(input, req.header('idempotency-key')),
    });

    // Re-enqueue duplicates that are still queued: covers a previous enqueue failure.
    // Safe because the BullMQ jobId is the lead id.
    if (!duplicate || lead.status === 'queued') {
      try {
        await deps.queue.enqueue(lead.id);
      } catch (err) {
        logger.error({ err, leadId: lead.id }, 'failed to enqueue lead');
        res.status(503).json({ error: 'queue_unavailable', id: lead.id, message: 'Lead saved; retry the request to enqueue it.' });
        return;
      }
    }

    res.status(duplicate ? 200 : 202).json({ id: lead.id, status: lead.status, duplicate });
  });

  router.get('/', async (req, res) => {
    const filters = listQuerySchema.parse(req.query);
    res.json(await deps.store.list(filters));
  });

  router.get('/:id', async (req, res) => {
    const id = idSchema.safeParse(req.params.id);
    const lead = id.success ? await deps.store.get(id.data) : null;
    if (!lead) {
      res.status(404).json({ error: 'not_found' });
      return;
    }
    res.json(lead);
  });

  return router;
}
