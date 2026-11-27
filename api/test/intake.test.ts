import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { FakeQueue, MemoryLeadStore } from './fakes.js';

const SECRET = 'test-secret';
const payload = { name: 'Sarah Lee', email: 'Sarah@Acme.io', source: 'website_form', body: 'Need a quote ASAP.' };

describe('API routes', () => {
  let store: MemoryLeadStore;
  let queue: FakeQueue;
  let app: ReturnType<typeof createApp>;

  beforeEach(() => {
    store = new MemoryLeadStore();
    queue = new FakeQueue();
    app = createApp({ store, queue, webhookSecret: SECRET });
  });

  describe('POST /api/leads/intake', () => {
    it('stores the raw lead, enqueues a job and returns 202 with the id', async () => {
      const res = await request(app).post('/api/leads/intake').send(payload).expect(202);
      expect(res.body).toMatchObject({ status: 'queued', duplicate: false });
      expect(queue.enqueued).toEqual([res.body.id]);
      expect(store.leads.get(res.body.id)).toMatchObject({ raw_email: 'sarah@acme.io', raw_body: payload.body });
    });

    it('rejects invalid payloads with 400 and does not enqueue', async () => {
      const res = await request(app).post('/api/leads/intake').send({ email: 'nope', body: '' }).expect(400);
      expect(res.body.error).toBe('validation_error');
      expect(queue.enqueued).toHaveLength(0);
    });

    it('rejects malformed JSON with 400', async () => {
      await request(app).post('/api/leads/intake').set('content-type', 'application/json').send('{bad').expect(400);
    });

    it('is idempotent for identical payloads once processing has started', async () => {
      const first = await request(app).post('/api/leads/intake').send(payload).expect(202);
      await store.markProcessing(first.body.id);
      const second = await request(app).post('/api/leads/intake').send(payload).expect(200);
      expect(second.body).toMatchObject({ id: first.body.id, duplicate: true });
      expect(queue.enqueued).toHaveLength(1);
    });

    it('honours the Idempotency-Key header', async () => {
      const a = await request(app).post('/api/leads/intake').set('Idempotency-Key', 'msg-1').send(payload);
      const b = await request(app)
        .post('/api/leads/intake')
        .set('Idempotency-Key', 'msg-1')
        .send({ ...payload, body: 'different body' });
      expect(b.body.id).toBe(a.body.id);
      expect(store.leads.size).toBe(1);
    });

    it('returns 503 when Redis is unavailable and re-enqueues on retry', async () => {
      queue.fail = true;
      const failed = await request(app).post('/api/leads/intake').send(payload).expect(503);
      queue.fail = false;
      const retried = await request(app).post('/api/leads/intake').send(payload).expect(200);
      expect(retried.body.id).toBe(failed.body.id);
      expect(queue.enqueued).toEqual([failed.body.id]);
    });
  });

  describe('GET /api/leads', () => {
    it('lists leads with counts and filters by status', async () => {
      const { body: a } = await request(app).post('/api/leads/intake').send(payload);
      await request(app).post('/api/leads/intake').send({ ...payload, body: 'Another one' });
      await store.markProcessing(a.id);

      const all = await request(app).get('/api/leads').expect(200);
      expect(all.body.total).toBe(2);
      expect(all.body.counts).toEqual({ queued: 1, processing: 1 });

      const filtered = await request(app).get('/api/leads?status=processing').expect(200);
      expect(filtered.body.items.map((l: { id: string }) => l.id)).toEqual([a.id]);
    });

    it('validates filter values', async () => {
      await request(app).get('/api/leads?status=bogus').expect(400);
    });

    it('returns a single lead with its job runs, or 404', async () => {
      const { body } = await request(app).post('/api/leads/intake').send(payload);
      const res = await request(app).get(`/api/leads/${body.id}`).expect(200);
      expect(res.body).toMatchObject({ id: body.id, job_runs: [] });
      await request(app).get('/api/leads/not-a-uuid').expect(404);
      await request(app).get('/api/leads/00000000-0000-4000-8000-000000000000').expect(404);
    });
  });

  describe('POST /api/webhooks/n8n', () => {
    it('requires the shared secret header', async () => {
      await request(app).post('/api/webhooks/n8n').send({}).expect(401);
      await request(app).post('/api/webhooks/n8n').set('x-webhook-secret', 'wrong').send({}).expect(401);
    });

    it('records the alert result for an extracted lead', async () => {
      const { body } = await request(app).post('/api/leads/intake').send(payload);
      const webhook = (leadId: string) =>
        request(app)
          .post('/api/webhooks/n8n')
          .set('x-webhook-secret', SECRET)
          .send({ leadId, alertStatus: 'sent', channels: ['slack', 'email'] });

      await webhook(body.id).expect(409); // not extracted yet

      await store.saveExtraction(body.id, {
        lead: { name: 'Sarah', company: null, email: null, budget_range: 'unknown', intent: 'purchase', urgency: 5, summary: 's' },
        raw: {},
        provider: 'mock',
        model: 'mock',
      });
      const res = await webhook(body.id).expect(200);
      expect(res.body).toMatchObject({ status: 'notified', alert_status: 'sent' });
      expect(store.leads.get(body.id)?.alert_channels).toEqual(['slack', 'email']);
    });
  });

  it('GET /api/health reports dependency status', async () => {
    await request(app).get('/api/health').expect(200, { status: 'ok', db: 'ok', redis: 'ok' });
    queue.fail = true;
    const res = await request(app).get('/api/health').expect(503);
    expect(res.body).toMatchObject({ status: 'degraded', redis: 'down' });
  });
});
