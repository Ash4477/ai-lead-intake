import { UnrecoverableError } from 'bullmq';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MockProvider } from '../src/llm/mock.js';
import { LlmError, type LlmProvider } from '../src/llm/types.js';
import type { AlertNotifier } from '../src/lib/n8n.js';
import { processLeadJob } from '../src/processor.js';
import { MemoryLeadStore } from './fakes.js';

describe('processLeadJob', () => {
  let store: MemoryLeadStore;
  let notifier: AlertNotifier & { notify: ReturnType<typeof vi.fn> };
  let leadId: string;

  const job = (attemptsMade = 0) => ({ id: leadId, data: { leadId }, attemptsMade, opts: { attempts: 3 } });

  beforeEach(async () => {
    store = new MemoryLeadStore();
    notifier = { notify: vi.fn(async () => true) };
    const { lead } = await store.create({
      source: 'website_form',
      name: 'Sarah Lee',
      email: 'sarah@acme.io',
      body: 'Our checkout is down, need help urgently. Budget $10k.',
      dedupeKey: 'k1',
    });
    leadId = lead.id;
  });

  it('extracts, persists and triggers the n8n alert', async () => {
    const outcome = await processLeadJob({ store, provider: new MockProvider(), notifier }, job());
    expect(outcome).toBe('notified');
    const lead = await store.get(leadId);
    expect(lead).toMatchObject({ status: 'extracted', intent: 'support', urgency: 5, budget_range: '5k_20k', llm_provider: 'mock' });
    expect(lead?.job_runs).toMatchObject([{ attempt: 1, status: 'succeeded' }]);
    expect(notifier.notify).toHaveBeenCalledWith(expect.objectContaining({ id: leadId, urgency: 5 }));
  });

  it('records a failed attempt but keeps the lead retryable on invalid LLM output', async () => {
    const bad: LlmProvider = { name: 'mock', extract: async () => ({ args: { urgency: 99 }, model: 'x' }) };
    await expect(processLeadJob({ store, provider: bad, notifier }, job(0))).rejects.toBeInstanceOf(LlmError);
    const lead = await store.get(leadId);
    expect(lead?.status).toBe('processing');
    expect(lead?.last_error).toMatch(/validation/);
    expect(lead?.job_runs[0]).toMatchObject({ status: 'failed' });
  });

  it('marks the lead failed on the last attempt', async () => {
    const flaky: LlmProvider = { name: 'mock', extract: async () => Promise.reject(new LlmError('HTTP 503')) };
    await expect(processLeadJob({ store, provider: flaky, notifier }, job(2))).rejects.toThrow('HTTP 503');
    expect((await store.get(leadId))?.status).toBe('failed');
  });

  it('gives up immediately on non-retryable errors', async () => {
    const broken: LlmProvider = { name: 'mock', extract: async () => Promise.reject(new LlmError('HTTP 401', false)) };
    await expect(processLeadJob({ store, provider: broken, notifier }, job(0))).rejects.toBeInstanceOf(UnrecoverableError);
    expect((await store.get(leadId))?.status).toBe('failed');
  });

  it('does not call the LLM again when retrying after an alert failure', async () => {
    const provider = new MockProvider();
    const spy = vi.spyOn(provider, 'extract');
    notifier.notify.mockRejectedValueOnce(new Error('n8n webhook responded 502'));

    await expect(processLeadJob({ store, provider, notifier }, job(0))).rejects.toThrow(/502/);
    expect((await store.get(leadId))?.status).toBe('extracted');

    await expect(processLeadJob({ store, provider, notifier }, job(1))).resolves.toBe('notified');
    expect(spy).toHaveBeenCalledTimes(1);
    expect(notifier.notify).toHaveBeenCalledTimes(2);
  });

  it('skips leads n8n has already handled', async () => {
    await processLeadJob({ store, provider: new MockProvider(), notifier }, job());
    await store.recordAlert(leadId, { status: 'sent', channels: ['slack'] });
    await expect(processLeadJob({ store, provider: new MockProvider(), notifier }, job())).resolves.toBe('skipped');
  });
});
