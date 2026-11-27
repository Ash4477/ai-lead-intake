import { afterEach, describe, expect, it, vi } from 'vitest';
import { AnthropicProvider } from '../src/llm/anthropic.js';
import { createProvider, extractLead } from '../src/llm/index.js';
import { MockProvider } from '../src/llm/mock.js';
import { OpenAiProvider } from '../src/llm/openai.js';
import { LlmError } from '../src/llm/types.js';

const input = {
  name: 'Sarah Lee',
  email: 'sarah@acme.io',
  source: 'website_form',
  body: "Hi, I'm Sarah from Acme Corp. We need a customer portal rebuilt ASAP, budget around $30k. Can you send a quote?",
};

describe('MockProvider', () => {
  const provider = new MockProvider();

  it('extracts deterministic, schema-valid fields', async () => {
    const a = await extractLead(provider, input);
    const b = await extractLead(provider, input);
    expect(a).toEqual(b);
    expect(a.lead).toMatchObject({
      name: 'Sarah Lee',
      company: 'Acme Corp',
      email: 'sarah@acme.io',
      budget_range: '20k_50k',
      intent: 'purchase',
      urgency: 5,
    });
    expect(a.lead.summary).toBe("Hi, I'm Sarah from Acme Corp.");
  });

  it('flags SEO pitches as low-urgency spam', async () => {
    const { lead } = await extractLead(provider, {
      source: 'email',
      body: 'We can get you backlinks and rank your site #1 on Google, urgent offer!',
    });
    expect(lead).toMatchObject({ intent: 'spam', urgency: 1 });
  });

  it('falls back to the email domain for company and parses k amounts', async () => {
    const { lead } = await extractLead(provider, {
      source: 'email',
      email: 'ops@globex.com',
      body: 'Could we book a demo next week? Budget is 8k.',
    });
    expect(lead).toMatchObject({ company: 'Globex', intent: 'demo_request', urgency: 3, budget_range: '5k_20k' });
  });
});

describe('createProvider', () => {
  const base = {
    LLM_PROVIDER: 'auto' as const,
    LLM_TIMEOUT_MS: 1000,
    OPENAI_MODEL: 'gpt-test',
    OPENAI_BASE_URL: 'https://openai.test/v1',
    ANTHROPIC_MODEL: 'claude-test',
    ANTHROPIC_BASE_URL: 'https://anthropic.test/v1',
  };

  it('uses the mock provider when no API key is set', () => {
    expect(createProvider(base).name).toBe('mock');
  });

  it('auto-selects a provider from available keys', () => {
    expect(createProvider({ ...base, ANTHROPIC_API_KEY: 'a' }).name).toBe('anthropic');
    expect(createProvider({ ...base, OPENAI_API_KEY: 'o', ANTHROPIC_API_KEY: 'a' }).name).toBe('openai');
  });

  it('fails fast when an explicit provider has no key', () => {
    expect(() => createProvider({ ...base, LLM_PROVIDER: 'openai' })).toThrow(/OPENAI_API_KEY/);
  });
});

describe('HTTP providers (fetch mocked)', () => {
  afterEach(() => vi.unstubAllGlobals());

  const stubFetch = (status: number, body: unknown) => {
    const fn = vi.fn(async () => new Response(JSON.stringify(body), { status }));
    vi.stubGlobal('fetch', fn);
    return fn;
  };
  const args = { name: 'Sarah', company: 'Acme', email: 'sarah@acme.io', budget_range: 'unknown', intent: 'purchase', urgency: 3, summary: 'x' };
  const opts = { apiKey: 'k', model: 'm', baseUrl: 'https://llm.test', timeoutMs: 1000 };

  it('OpenAI: forces the record_lead function and parses its arguments', async () => {
    const fetch = stubFetch(200, {
      model: 'm',
      choices: [{ message: { tool_calls: [{ type: 'function', function: { name: 'record_lead', arguments: JSON.stringify(args) } }] } }],
    });
    const res = await new OpenAiProvider(opts).extract(input);
    expect(res.args).toEqual(args);
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    const sent = JSON.parse(init.body as string);
    expect(url).toBe('https://llm.test/chat/completions');
    expect(sent.tool_choice).toEqual({ type: 'function', function: { name: 'record_lead' } });
    expect(sent.tools[0].function.parameters.required).toContain('urgency');
  });

  it('Anthropic: forces tool_use and returns the tool input', async () => {
    const fetch = stubFetch(200, { model: 'm', content: [{ type: 'tool_use', name: 'record_lead', input: args }] });
    const res = await new AnthropicProvider(opts).extract(input);
    expect(res.args).toEqual(args);
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://llm.test/messages');
    expect(JSON.parse(init.body as string).tool_choice).toEqual({ type: 'tool', name: 'record_lead' });
  });

  it('marks 4xx errors as non-retryable and 5xx/429 as retryable', async () => {
    stubFetch(400, { error: 'bad request' });
    const e400 = await new AnthropicProvider(opts).extract(input).catch((e: LlmError) => e);
    expect(e400).toMatchObject({ retryable: false });

    stubFetch(429, { error: 'rate limited' });
    const e429 = await new OpenAiProvider(opts).extract(input).catch((e: LlmError) => e);
    expect(e429).toMatchObject({ retryable: true });
  });
});
