import { UnrecoverableError } from 'bullmq';
import { extractLead, LlmError, type LlmProvider } from './llm/index.js';
import type { AlertNotifier } from './lib/n8n.js';
import type { Lead, LeadStore } from './lib/leadsRepo.js';
import type { LeadJobData } from './queue.js';

export interface ProcessorDeps {
  store: LeadStore;
  provider: LlmProvider;
  notifier: AlertNotifier;
}

/** The subset of a BullMQ Job the processor needs (keeps it unit-testable). */
export interface JobLike {
  id?: string;
  data: LeadJobData;
  attemptsMade: number;
  opts: { attempts?: number };
}

export type ProcessOutcome = 'notified' | 'extracted' | 'skipped';

/**
 * extract (LLM tool call + zod) -> persist -> trigger n8n alert workflow.
 * Each step is idempotent so BullMQ retries are safe: a lead that was already
 * extracted on a previous attempt only retries the notification step.
 */
export async function processLeadJob(deps: ProcessorDeps, job: JobLike): Promise<ProcessOutcome> {
  const { store, provider, notifier } = deps;
  const { leadId } = job.data;
  const attempt = job.attemptsMade + 1;
  const maxAttempts = job.opts.attempts ?? 1;

  const existing = await store.get(leadId);
  if (!existing) throw new UnrecoverableError(`Lead ${leadId} not found`);
  if (existing.status === 'notified') return 'skipped';

  const runId = await store.startJobRun(leadId, job.id ?? leadId, attempt);
  let lead: Lead = existing;
  try {
    if (lead.status !== 'extracted') {
      await store.markProcessing(leadId);
      const result = await extractLead(provider, {
        name: lead.raw_name,
        email: lead.raw_email,
        source: lead.source,
        body: lead.raw_body,
      });
      lead = await store.saveExtraction(leadId, result);
    }
    const sent = await notifier.notify(lead);
    await store.finishJobRun(runId, 'succeeded');
    return sent ? 'notified' : 'extracted';
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const retryable = !(err instanceof LlmError && !err.retryable);
    const final = !retryable || attempt >= maxAttempts;
    // If extraction succeeded and only alerting failed, keep the extracted data visible.
    await store.recordFailure(leadId, message, final && lead.status !== 'extracted');
    await store.finishJobRun(runId, 'failed', message);
    if (!retryable) throw new UnrecoverableError(message);
    throw err;
  }
}
