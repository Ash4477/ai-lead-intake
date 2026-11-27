export type LeadStatus = 'queued' | 'processing' | 'extracted' | 'notified' | 'failed';

export const STATUSES: LeadStatus[] = ['queued', 'processing', 'extracted', 'notified', 'failed'];
export const INTENTS = ['purchase', 'demo_request', 'partnership', 'support', 'job_application', 'spam', 'other'];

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
  extracted: Record<string, unknown> | null;
  llm_provider: string | null;
  llm_model: string | null;
  alert_status: 'sent' | 'skipped' | 'failed' | null;
  alert_channels: string[] | null;
  last_error: string | null;
  created_at: string;
  updated_at: string;
}

export interface JobRun {
  id: string;
  attempt: number;
  status: 'running' | 'succeeded' | 'failed';
  error: string | null;
  started_at: string;
  duration_ms: number | null;
}

export interface LeadDetail extends Lead {
  job_runs: JobRun[];
}

export interface LeadList {
  items: Lead[];
  total: number;
  counts: Partial<Record<LeadStatus, number>>;
}

export interface LeadFilters {
  status?: string;
  intent?: string;
  q?: string;
}

export interface IntakePayload {
  name?: string;
  email?: string;
  source: string;
  body: string;
}

const BASE = import.meta.env.VITE_API_URL ?? '';

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    headers: { 'content-type': 'application/json', ...init?.headers },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const detail = body.issues?.map((i: { path: string[]; message: string }) => `${i.path.join('.')}: ${i.message}`).join(', ');
    throw new Error(detail || body.message || body.error || `HTTP ${res.status}`);
  }
  return body as T;
}

export const api = {
  listLeads(filters: LeadFilters) {
    const params = new URLSearchParams(
      Object.entries(filters).filter((e): e is [string, string] => Boolean(e[1])),
    );
    return request<LeadList>(`/api/leads?${params}`);
  },
  getLead(id: string) {
    return request<LeadDetail>(`/api/leads/${id}`);
  },
  submitLead(payload: IntakePayload) {
    return request<{ id: string; status: LeadStatus; duplicate: boolean }>('/api/leads/intake', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },
};
