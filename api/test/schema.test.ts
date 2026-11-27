import { describe, expect, it } from 'vitest';
import { extractLead, LlmError, type LlmProvider } from '../src/llm/index.js';
import { extractedLeadJsonSchema, extractedLeadSchema } from '../src/llm/schema.js';

const valid = {
  name: 'Sarah Lee',
  company: 'Acme Corp',
  email: 'Sarah@Acme.io ',
  budget_range: '20k_50k',
  intent: 'purchase',
  urgency: 4,
  summary: 'Wants a customer portal rebuilt before Q3 launch.',
};

describe('extractedLeadSchema', () => {
  it('accepts a well-formed tool call and normalises the email', () => {
    const out = extractedLeadSchema.parse(valid);
    expect(out.email).toBe('sarah@acme.io');
    expect(out.urgency).toBe(4);
  });

  it('coerces numeric strings for urgency', () => {
    expect(extractedLeadSchema.parse({ ...valid, urgency: '5' }).urgency).toBe(5);
  });

  it.each([0, 6, 2.5, 'high'])('rejects urgency %s', (urgency) => {
    expect(extractedLeadSchema.safeParse({ ...valid, urgency }).success).toBe(false);
  });

  it('rejects unknown intents and empty summaries', () => {
    expect(extractedLeadSchema.safeParse({ ...valid, intent: 'curious' }).success).toBe(false);
    expect(extractedLeadSchema.safeParse({ ...valid, summary: '   ' }).success).toBe(false);
  });

  it('degrades a malformed email and budget instead of failing', () => {
    const out = extractedLeadSchema.parse({ ...valid, email: 'not-an-email', budget_range: 'lots' });
    expect(out.email).toBeNull();
    expect(out.budget_range).toBe('unknown');
  });

  it('maps missing/empty optional text fields to null', () => {
    const { name: _n, company: _c, email: _e, ...rest } = valid;
    const out = extractedLeadSchema.parse({ ...rest, name: '' });
    expect(out).toMatchObject({ name: null, company: null, email: null });
  });

  it('keeps the JSON schema sent to the LLM in sync with the zod schema', () => {
    const zodKeys = Object.keys(extractedLeadSchema.shape).sort();
    expect(Object.keys(extractedLeadJsonSchema.properties).sort()).toEqual(zodKeys);
    expect([...extractedLeadJsonSchema.required].sort()).toEqual(zodKeys);
  });
});

describe('extractLead', () => {
  const providerReturning = (args: unknown): LlmProvider => ({
    name: 'mock',
    extract: async () => ({ args, model: 'test-model' }),
  });

  it('returns validated data plus the raw tool arguments', async () => {
    const res = await extractLead(providerReturning(valid), { source: 'test', body: 'hi' });
    expect(res.lead.intent).toBe('purchase');
    expect(res.raw).toEqual(valid);
    expect(res.model).toBe('test-model');
  });

  it('throws a retryable LlmError describing invalid fields', async () => {
    const err = await extractLead(providerReturning({ ...valid, urgency: 9, intent: 'x' }), {
      source: 'test',
      body: 'hi',
    }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(LlmError);
    expect((err as LlmError).retryable).toBe(true);
    expect((err as LlmError).message).toMatch(/urgency/);
    expect((err as LlmError).message).toMatch(/intent/);
  });
});
