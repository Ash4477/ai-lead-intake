import type { Lead } from './leadsRepo.js';

export const SECRET_HEADER = 'x-webhook-secret';

export interface AlertNotifier {
  /** Returns false when alerting is not configured. Throws on delivery failure. */
  notify(lead: Lead): Promise<boolean>;
}

/** Posts an extracted lead to the n8n alert workflow's Webhook trigger. */
export class N8nNotifier implements AlertNotifier {
  constructor(
    private readonly opts: { webhookUrl?: string; secret: string; callbackUrl: string; timeoutMs?: number },
  ) {}

  async notify(lead: Lead): Promise<boolean> {
    if (!this.opts.webhookUrl) return false;
    const res = await fetch(this.opts.webhookUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json', [SECRET_HEADER]: this.opts.secret },
      body: JSON.stringify({
        leadId: lead.id,
        source: lead.source,
        name: lead.name,
        company: lead.company,
        email: lead.email,
        budget_range: lead.budget_range,
        intent: lead.intent,
        urgency: lead.urgency,
        summary: lead.summary,
        created_at: lead.created_at,
        callbackUrl: this.opts.callbackUrl,
      }),
      signal: AbortSignal.timeout(this.opts.timeoutMs ?? 10_000),
    });
    if (!res.ok) throw new Error(`n8n webhook responded ${res.status}`);
    return true;
  }
}
