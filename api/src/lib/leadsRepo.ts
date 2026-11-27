import type { Queryable } from '../db.js';
import type { ExtractionResult } from '../llm/index.js';

export const LEAD_STATUSES = ['queued', 'processing', 'extracted', 'notified', 'failed'] as const;
export type LeadStatus = (typeof LEAD_STATUSES)[number];
export type AlertStatus = 'sent' | 'skipped' | 'failed';

export interface Lead {
  id: string;
  source: string;
  raw_name: string | null;
  raw_email: string | null;
  raw_body: string;
  status: LeadStatus;
  name: string | null;
  company: string | null;
  email: string | null;
  budget_range: string | null;
  intent: string | null;
  urgency: number | null;
  summary: string | null;
  extracted: unknown;
  llm_provider: string | null;
  llm_model: string | null;
  alert_status: AlertStatus | null;
  alert_channels: string[] | null;
  alerted_at: string | null;
  last_error: string | null;
  created_at: string;
  updated_at: string;
}

export interface JobRun {
  id: string;
  job_id: string;
  attempt: number;
  status: 'running' | 'succeeded' | 'failed';
  error: string | null;
  started_at: string;
  finished_at: string | null;
  duration_ms: number | null;
}

export interface NewLead {
  source: string;
  name: string | null;
  email: string | null;
  body: string;
  dedupeKey: string;
}

export interface LeadFilters {
  status?: LeadStatus;
  intent?: string;
  minUrgency?: number;
  q?: string;
  limit: number;
  offset: number;
}

export interface LeadList {
  items: Lead[];
  total: number;
  counts: Record<string, number>;
}

/** Persistence boundary used by routes and the worker (swapped for a fake in tests). */
export interface LeadStore {
  create(lead: NewLead): Promise<{ lead: Lead; duplicate: boolean }>;
  get(id: string): Promise<(Lead & { job_runs: JobRun[] }) | null>;
  list(filters: LeadFilters): Promise<LeadList>;
  markProcessing(id: string): Promise<void>;
  saveExtraction(id: string, result: ExtractionResult): Promise<Lead>;
  recordFailure(id: string, error: string, final: boolean): Promise<void>;
  recordAlert(id: string, alert: { status: AlertStatus; channels: string[] }): Promise<Lead | null>;
  startJobRun(leadId: string, jobId: string, attempt: number): Promise<string>;
  finishJobRun(runId: string, status: 'succeeded' | 'failed', error?: string): Promise<void>;
  ping(): Promise<void>;
}

export class PgLeadStore implements LeadStore {
  constructor(private readonly db: Queryable) {}

  async create(lead: NewLead) {
    // ON CONFLICT DO NOTHING + fallback SELECT makes intake idempotent under concurrency.
    const inserted = await this.db.query<Lead>(
      `INSERT INTO leads (source, raw_name, raw_email, raw_body, dedupe_key)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (dedupe_key) DO NOTHING
       RETURNING *`,
      [lead.source, lead.name, lead.email, lead.body, lead.dedupeKey],
    );
    if (inserted.rows[0]) return { lead: inserted.rows[0], duplicate: false };
    const existing = await this.db.query<Lead>('SELECT * FROM leads WHERE dedupe_key = $1', [lead.dedupeKey]);
    return { lead: existing.rows[0], duplicate: true };
  }

  async get(id: string) {
    const { rows } = await this.db.query<Lead>('SELECT * FROM leads WHERE id = $1', [id]);
    if (!rows[0]) return null;
    const runs = await this.db.query<JobRun>(
      `SELECT id, job_id, attempt, status, error, started_at, finished_at, duration_ms
       FROM job_runs WHERE lead_id = $1 ORDER BY started_at DESC`,
      [id],
    );
    return { ...rows[0], job_runs: runs.rows };
  }

  async list(f: LeadFilters): Promise<LeadList> {
    const where: string[] = [];
    const params: unknown[] = [];
    // Each condition receives its own placeholder name, e.g. "$2".
    const add = (value: unknown, sql: (p: string) => string) => {
      params.push(value);
      where.push(sql(`$${params.length}`));
    };
    if (f.status) add(f.status, (p) => `status = ${p}`);
    if (f.intent) add(f.intent, (p) => `intent = ${p}`);
    if (f.minUrgency) add(f.minUrgency, (p) => `urgency >= ${p}`);
    if (f.q) {
      add(`%${f.q}%`, (p) => `(raw_body ILIKE ${p} OR coalesce(name, raw_name, '') ILIKE ${p} OR coalesce(company, '') ILIKE ${p})`);
    }
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';

    const [items, total, counts] = await Promise.all([
      this.db.query<Lead>(
        `SELECT * FROM leads ${whereSql} ORDER BY created_at DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
        [...params, f.limit, f.offset],
      ),
      this.db.query<{ count: string }>(`SELECT count(*) FROM leads ${whereSql}`, params),
      this.db.query<{ status: string; count: string }>('SELECT status, count(*) FROM leads GROUP BY status'),
    ]);
    return {
      items: items.rows,
      total: Number(total.rows[0].count),
      counts: Object.fromEntries(counts.rows.map((r) => [r.status, Number(r.count)])),
    };
  }

  async markProcessing(id: string) {
    await this.db.query(
      `UPDATE leads SET status = 'processing', updated_at = now()
       WHERE id = $1 AND status IN ('queued', 'processing', 'failed')`,
      [id],
    );
  }

  async saveExtraction(id: string, r: ExtractionResult) {
    const { lead } = r;
    const { rows } = await this.db.query<Lead>(
      `UPDATE leads SET
         status = 'extracted', name = $2, company = $3, email = $4, budget_range = $5,
         intent = $6, urgency = $7, summary = $8, extracted = $9, llm_provider = $10,
         llm_model = $11, last_error = NULL, updated_at = now()
       WHERE id = $1
       RETURNING *`,
      [id, lead.name, lead.company, lead.email, lead.budget_range, lead.intent, lead.urgency, lead.summary,
        JSON.stringify(r.raw), r.provider, r.model],
    );
    return rows[0];
  }

  async recordFailure(id: string, error: string, final: boolean) {
    await this.db.query(
      `UPDATE leads SET last_error = $2, status = CASE WHEN $3 THEN 'failed' ELSE status END, updated_at = now()
       WHERE id = $1`,
      [id, error.slice(0, 2000), final],
    );
  }

  async recordAlert(id: string, alert: { status: AlertStatus; channels: string[] }) {
    const { rows } = await this.db.query<Lead>(
      `UPDATE leads SET status = 'notified', alert_status = $2, alert_channels = $3,
         alerted_at = CASE WHEN $2 = 'sent' THEN now() ELSE alerted_at END, updated_at = now()
       WHERE id = $1 AND status IN ('extracted', 'notified')
       RETURNING *`,
      [id, alert.status, alert.channels],
    );
    return rows[0] ?? null;
  }

  async startJobRun(leadId: string, jobId: string, attempt: number) {
    const { rows } = await this.db.query<{ id: string }>(
      `INSERT INTO job_runs (lead_id, job_id, attempt, status) VALUES ($1, $2, $3, 'running') RETURNING id`,
      [leadId, jobId, attempt],
    );
    return rows[0].id;
  }

  async finishJobRun(runId: string, status: 'succeeded' | 'failed', error?: string) {
    await this.db.query(
      `UPDATE job_runs SET status = $2, error = $3, finished_at = now(),
         duration_ms = (extract(epoch FROM now() - started_at) * 1000)::int
       WHERE id = $1`,
      [runId, status, error?.slice(0, 2000) ?? null],
    );
  }

  async ping() {
    await this.db.query('SELECT 1');
  }
}
