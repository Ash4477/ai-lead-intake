# AI Lead Intake Automation

![AI Lead Intake turning inbound messages into prioritised leads](https://www.adilferoze.tech/previews/ai-lead-intake.webp)

Inbound leads arrive as messy free text (contact forms, emails, LinkedIn DMs). This project turns them into
structured, prioritised records and alerts sales when something is hot:

1. A form, an email inbox (via n8n) or any client `POST`s the raw message to the API.
2. The API stores it in **PostgreSQL** and enqueues a **BullMQ** job on **Redis**, responding `202` immediately.
3. A worker calls an **LLM with function/tool calling** (OpenAI or Anthropic, or an offline mock) to extract
   `name, company, email, budget_range, intent, urgency (1-5), summary`, validates the output with **zod**,
   and writes it to Postgres. Failures retry with exponential backoff; every attempt is logged in `job_runs`.
4. The worker triggers an **n8n** workflow that sends Slack + email alerts for urgency >= 4 and reports the
   result back to the API through an authenticated webhook.
5. A **Vue 3** dashboard shows the pipeline live: status pills, urgency, filters, and a side-by-side view of the
   raw message vs. the extracted JSON.

## Architecture

```mermaid
flowchart LR
  subgraph Sources
    F[Website form] 
    M[IMAP inbox]
    C[Any HTTP client]
  end
  subgraph n8n
    W1[Workflow: Email and Form Sources]
    W2[Workflow: Alerts<br/>IF urgency >= 4 -> Slack + Email]
  end
  F --> W1
  M --> W1
  W1 -- POST /api/leads/intake --> API
  C -- POST /api/leads/intake --> API
  UI[Vue dashboard] -- GET /api/leads, POST intake --> API

  API[Express API] -- insert lead --> PG[(PostgreSQL<br/>leads, job_runs)]
  API -- enqueue job, jobId = leadId --> R[(Redis / BullMQ)]
  R --> WK[Worker]
  WK -- tool call --> LLM{{OpenAI / Anthropic / mock}}
  WK -- zod-validated fields --> PG
  WK -- POST lead + x-webhook-secret --> W2
  W2 -- POST /api/webhooks/n8n + x-webhook-secret --> API
```

Lead lifecycle: `queued -> processing -> extracted -> notified` (or `failed` after the last retry).

## Repository layout

```
api/                  Express API + BullMQ worker (TypeScript, Node 20+)
  migrations/         Plain SQL migrations (applied automatically when the API starts)
  src/app.ts          Express app factory (dependencies injected, so it is testable)
  src/routes/         /api/leads, /api/webhooks/n8n
  src/llm/            Provider interface, OpenAI + Anthropic tool calling, mock, zod schema
  src/processor.ts    Job logic: extract -> persist -> notify (idempotent per step)
  src/worker.ts       BullMQ worker entry point
  test/               vitest + supertest
web/                  Vue 3 + Vite + TypeScript dashboard
n8n/                  Importable workflow exports
docker-compose.yml    postgres:16, redis:7, n8n, api, worker, web
```

## Running it

### With Docker (everything)

```bash
cp .env.example .env          # optional: add OPENAI_API_KEY or ANTHROPIC_API_KEY
docker compose up --build
```

| Service   | URL                          |
|-----------|------------------------------|
| Dashboard | http://localhost:8080        |
| API       | http://localhost:3000/api/health |
| n8n       | http://localhost:5678        |

Then set up n8n once:

1. Open n8n, create the owner account.
2. **Credentials -> New -> Header Auth**: name `x-webhook-secret`, value = `N8N_WEBHOOK_SECRET` from `.env`
   (default `change-me`). Call it "Lead Intake Secret".
3. **Workflows -> Import from file** -> `n8n/lead-alerts.workflow.json`.
   - Select "Lead Intake Secret" on the *Lead Alert Webhook* node and the *Report result to API* node.
   - Add Slack and SMTP credentials to the notification nodes (or disable those two nodes for a demo).
   - **Activate** the workflow. Its production URL is `http://n8n:5678/webhook/lead-alert` inside compose.
4. Optionally import `n8n/lead-intake-sources.workflow.json` (IMAP trigger + n8n Form trigger that both POST into
   `/api/leads/intake`), add IMAP credentials and activate it.

Without n8n configured, leads still get extracted; they simply stay in `extracted` status.

### Without Docker (local Postgres and Redis)

```bash
cp .env.example .env
cd api && npm install && npm run dev          # API on :3000, runs migrations on start
cd api && npm run dev:worker                  # in a second terminal
cd web && npm install && npm run dev          # dashboard on :5173 (proxies /api to :3000)
```

### Tests and checks

```bash
cd api && npm test            # vitest: schema, providers, processor, routes, n8n workflow files
cd api && npm run typecheck && npm run build
cd web && npm run build       # vue-tsc + vite build
```

Tests need no network, Redis or Postgres: routes and the worker run against an in-memory store and
fake queue, and HTTP calls to LLM providers are mocked.

## API

| Method | Path | Description |
|--------|------|-------------|
| `POST` | `/api/leads/intake` | Body `{ name?, email?, body, source? }`, optional `Idempotency-Key` header. Returns `202 { id, status: "queued" }`, or `200 { duplicate: true }` for a repeat. |
| `GET`  | `/api/leads` | Query `status, intent, minUrgency, q, limit, offset`. Returns `{ items, total, counts }`. |
| `GET`  | `/api/leads/:id` | Lead plus its `job_runs`. |
| `POST` | `/api/webhooks/n8n` | Header `x-webhook-secret`. Body `{ leadId, alertStatus: sent/skipped/failed, channels[] }`. |
| `GET`  | `/api/health` | `{ status, db, redis }`, `503` if a dependency is down. |

```bash
curl -X POST localhost:3000/api/leads/intake -H 'content-type: application/json' -d '{
  "name": "Sarah Lee", "email": "sarah@acme.io", "source": "website_form",
  "body": "Hi, I am Sarah from Acme Corp. We need a new storefront ASAP, budget around $30k. Can you send a quote?"
}'
```

## Environment variables

See [`.env.example`](.env.example) for the full list with defaults.

| Variable | Purpose |
|----------|---------|
| `DATABASE_URL`, `REDIS_URL` | Connections (compose overrides them with service hostnames). |
| `LLM_PROVIDER` | `auto` (default), `openai`, `anthropic` or `mock`. `auto` falls back to `mock` with no key. |
| `OPENAI_API_KEY`, `OPENAI_MODEL` | OpenAI Chat Completions with a forced function call. |
| `ANTHROPIC_API_KEY`, `ANTHROPIC_MODEL` | Anthropic Messages API with forced `tool_use`. |
| `JOB_ATTEMPTS`, `JOB_BACKOFF_MS`, `WORKER_CONCURRENCY` | Retry and throughput tuning. |
| `N8N_ALERT_WEBHOOK_URL` | n8n Webhook trigger URL the worker posts extracted leads to. Empty disables alerts. |
| `N8N_WEBHOOK_SECRET` | Shared secret for the `x-webhook-secret` header, both directions. |
| `API_PUBLIC_URL` | Base URL n8n uses to call the API back. |

## Interview demo script (about 5 minutes)

1. **Architecture (1 min).** Show the Mermaid diagram. One sentence per box: the API only accepts and enqueues,
   the worker does the slow and flaky LLM work, n8n owns notifications so non-engineers can change them.
2. **Happy path (1 min).** In the dashboard click *Urgent buyer*, then *Send to intake*. Watch the pill go
   `queued -> processing -> extracted -> notified`. Open the drawer: raw text on the left, the LLM's tool-call
   arguments on the right, the attempt in *Job runs*. Show the Slack message / n8n execution.
3. **Low-priority path.** Send *Demo request*: urgency 2, n8n takes the false branch and reports `skipped`.
   Send *Spam*: classified `spam` with urgency 1.
4. **Idempotency.** Submit the same payload twice with curl: the second call returns `200 duplicate: true`
   with the same id and no new job.
5. **Resilience.** Stop n8n (`docker compose stop n8n`) and submit a lead. The lead stays `extracted` and the
   drawer shows failed attempts with growing gaps (exponential backoff). Start n8n again within ~30 seconds: the
   next attempt only redoes the notification, never the LLM call.
6. **Code tour.** `api/src/llm/schema.ts` (zod contract + JSON schema given to the model),
   `api/src/llm/openai.ts` / `anthropic.ts` (forced tool choice), `api/src/processor.ts` (retry semantics),
   `api/migrations/001_init.sql`. Run `npm test` live.

## Design decisions

**Why a queue.** LLM calls take seconds, get rate-limited and sometimes fail. Doing them inside the HTTP
request would make intake slow and lossy. The API writes the raw lead first (so nothing is lost), enqueues a
job and returns `202`. Workers scale horizontally with `WORKER_CONCURRENCY` or more replicas, and Redis
absorbs bursts.

**Idempotency.** Forms get double-submitted and n8n/IMAP may deliver the same email twice. Intake dedupes on
the `Idempotency-Key` header (e.g. the email's Message-ID) or a SHA-256 of `source + email + body`, enforced
by a `UNIQUE` constraint with `INSERT ... ON CONFLICT DO NOTHING`, so it is safe under concurrency. The BullMQ
`jobId` is the lead id, so re-enqueueing never creates a second job. Inside the job each step checks state:
an already-extracted lead skips the LLM and only retries the notification, and a `notified` lead is skipped.

**Retries.** Jobs retry up to `JOB_ATTEMPTS` times with exponential backoff (2s, 4s, 8s, ...). Errors are
classified: 5xx, 429, timeouts and invalid model output are retryable; other 4xx responses (bad key, bad
request) throw BullMQ's `UnrecoverableError` and fail immediately instead of burning retries. Every attempt is
written to `job_runs` with its error and duration, and the lead only becomes `failed` after the last attempt.

**Schema validation of LLM output.** Tool calling makes the model return JSON in the right shape most of the
time, not always. The same contract exists twice: as JSON Schema sent to the model and as a zod schema that
parses the response (a test keeps them in sync). Hard failures (unknown intent, urgency outside 1-5, empty
summary) trigger a retry. Soft fields degrade gracefully: a malformed email becomes `null` and an odd budget
becomes `unknown`. Nothing unvalidated reaches the database; the raw tool arguments are also stored in
`extracted` for auditing.

**Pluggable providers.** `LlmProvider` has one method that returns raw tool arguments. OpenAI and Anthropic
are thin `fetch` clients (no SDK lock-in), and the deterministic mock lets the whole system run and be tested
offline while going through the exact same validation path.

**Plain SQL.** Two tables and a dozen queries do not need an ORM. `pg` with parameterised queries and
numbered migration files keeps the data model obvious and reviewable.

## Not included yet

Auth for the dashboard and intake endpoint (it would sit behind an API gateway or session auth), a dead-letter
view with a "retry" button, and per-tenant configuration.
