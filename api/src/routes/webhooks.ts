import { timingSafeEqual } from 'node:crypto';
import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import type { LeadStore } from '../lib/leadsRepo.js';
import { SECRET_HEADER } from '../lib/n8n.js';

const n8nResultSchema = z.object({
  leadId: z.uuid(),
  alertStatus: z.enum(['sent', 'skipped', 'failed']),
  channels: z.array(z.string().max(50)).max(10).default([]),
  executionId: z.string().max(100).optional(),
});

function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

export function requireSharedSecret(secret: string): RequestHandler {
  return (req, res, next) => {
    const provided = req.header(SECRET_HEADER);
    if (!provided || !safeEqual(provided, secret)) {
      res.status(401).json({ error: 'unauthorized' });
      return;
    }
    next();
  };
}

/** n8n reports the outcome of the alert workflow back here. */
export function webhooksRouter(deps: { store: LeadStore; secret: string }): Router {
  const router = Router();

  router.post('/n8n', requireSharedSecret(deps.secret), async (req, res) => {
    const result = n8nResultSchema.parse(req.body);
    const lead = await deps.store.recordAlert(result.leadId, { status: result.alertStatus, channels: result.channels });
    if (!lead) {
      res.status(409).json({ error: 'lead_not_ready', message: 'Lead not found or not yet extracted.' });
      return;
    }
    res.json({ ok: true, id: lead.id, status: lead.status, alert_status: lead.alert_status });
  });

  return router;
}
