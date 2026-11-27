-- Leads captured from any channel (form, email, n8n, API).
CREATE TABLE leads (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source         text        NOT NULL,
  raw_name       text,
  raw_email      text,
  raw_body       text        NOT NULL,
  -- Idempotency: either the client's Idempotency-Key or a hash of the payload.
  dedupe_key     text        NOT NULL UNIQUE,

  status         text        NOT NULL DEFAULT 'queued'
                 CHECK (status IN ('queued', 'processing', 'extracted', 'notified', 'failed')),

  -- Structured fields extracted by the LLM (validated with zod before insert).
  name           text,
  company        text,
  email          text,
  budget_range   text,
  intent         text,
  urgency        smallint CHECK (urgency BETWEEN 1 AND 5),
  summary        text,
  extracted      jsonb,
  llm_provider   text,
  llm_model      text,

  -- Alerting, reported back by n8n.
  alert_status   text CHECK (alert_status IN ('sent', 'skipped', 'failed')),
  alert_channels text[],
  alerted_at     timestamptz,

  last_error     text,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX leads_status_idx     ON leads (status);
CREATE INDEX leads_intent_idx     ON leads (intent);
CREATE INDEX leads_created_at_idx ON leads (created_at DESC);

-- One row per worker attempt, so retries and failures are auditable.
CREATE TABLE job_runs (
  id           bigserial PRIMARY KEY,
  lead_id      uuid        NOT NULL REFERENCES leads (id) ON DELETE CASCADE,
  job_id       text        NOT NULL,
  attempt      integer     NOT NULL,
  status       text        NOT NULL CHECK (status IN ('running', 'succeeded', 'failed')),
  error        text,
  started_at   timestamptz NOT NULL DEFAULT now(),
  finished_at  timestamptz,
  duration_ms  integer
);

CREATE INDEX job_runs_lead_id_idx ON job_runs (lead_id, started_at DESC);
