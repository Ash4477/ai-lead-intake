import { randomUUID } from 'node:crypto';
import type { JobRun, Lead, LeadFilters, LeadStore, NewLead } from '../src/lib/leadsRepo.js';
import type { ExtractionResult } from '../src/llm/index.js';
import type { LeadQueue } from '../src/queue.js';

/** In-memory LeadStore mirroring the SQL semantics closely enough for route/worker tests. */
export class MemoryLeadStore implements LeadStore {
  leads = new Map<string, Lead>();
  runs = new Map<string, JobRun & { lead_id: string }>();
  private byKey = new Map<string, string>();

  async create(input: NewLead) {
    const existingId = this.byKey.get(input.dedupeKey);
    if (existingId) return { lead: this.leads.get(existingId)!, duplicate: true };
    const now = new Date().toISOString();
    const lead: Lead = {
      id: randomUUID(),
      source: input.source,
      raw_name: input.name,
      raw_email: input.email,
      raw_body: input.body,
      status: 'queued',
      name: null,
      company: null,
      email: null,
      budget_range: null,
      intent: null,
      urgency: null,
      summary: null,
      extracted: null,
      llm_provider: null,
      llm_model: null,
      alert_status: null,
      alert_channels: null,
      alerted_at: null,
      last_error: null,
      created_at: now,
      updated_at: now,
    };
    this.leads.set(lead.id, lead);
    this.byKey.set(input.dedupeKey, lead.id);
    return { lead, duplicate: false };
  }

  async get(id: string) {
    const lead = this.leads.get(id);
    if (!lead) return null;
    const job_runs = [...this.runs.values()].filter((r) => r.lead_id === id);
    return { ...lead, job_runs };
  }

  async list(f: LeadFilters) {
    let items = [...this.leads.values()];
    if (f.status) items = items.filter((l) => l.status === f.status);
    if (f.intent) items = items.filter((l) => l.intent === f.intent);
    if (f.minUrgency) items = items.filter((l) => (l.urgency ?? 0) >= f.minUrgency!);
    const counts: Record<string, number> = {};
    for (const l of this.leads.values()) counts[l.status] = (counts[l.status] ?? 0) + 1;
    return { items: items.slice(f.offset, f.offset + f.limit), total: items.length, counts };
  }

  private patch(id: string, patch: Partial<Lead>) {
    const lead = this.leads.get(id)!;
    const updated = { ...lead, ...patch, updated_at: new Date().toISOString() };
    this.leads.set(id, updated);
    return updated;
  }

  async markProcessing(id: string) {
    const lead = this.leads.get(id);
    if (lead && ['queued', 'processing', 'failed'].includes(lead.status)) this.patch(id, { status: 'processing' });
  }

  async saveExtraction(id: string, r: ExtractionResult) {
    return this.patch(id, {
      ...r.lead,
      status: 'extracted',
      extracted: r.raw,
      llm_provider: r.provider,
      llm_model: r.model,
      last_error: null,
    });
  }

  async recordFailure(id: string, error: string, final: boolean) {
    const lead = this.leads.get(id)!;
    this.patch(id, { last_error: error, status: final ? 'failed' : lead.status });
  }

  async recordAlert(id: string, alert: { status: 'sent' | 'skipped' | 'failed'; channels: string[] }) {
    const lead = this.leads.get(id);
    if (!lead || !['extracted', 'notified'].includes(lead.status)) return null;
    return this.patch(id, { status: 'notified', alert_status: alert.status, alert_channels: alert.channels });
  }

  async startJobRun(leadId: string, jobId: string, attempt: number) {
    const id = String(this.runs.size + 1);
    this.runs.set(id, {
      id,
      lead_id: leadId,
      job_id: jobId,
      attempt,
      status: 'running',
      error: null,
      started_at: new Date().toISOString(),
      finished_at: null,
      duration_ms: null,
    });
    return id;
  }

  async finishJobRun(runId: string, status: 'succeeded' | 'failed', error?: string) {
    const run = this.runs.get(runId)!;
    this.runs.set(runId, { ...run, status, error: error ?? null, finished_at: new Date().toISOString(), duration_ms: 0 });
  }

  async ping() {}
}

export class FakeQueue implements LeadQueue {
  enqueued: string[] = [];
  fail = false;
  async enqueue(leadId: string) {
    if (this.fail) throw new Error('redis down');
    this.enqueued.push(leadId);
  }
  async ping() {
    if (this.fail) throw new Error('redis down');
  }
  async close() {}
}
