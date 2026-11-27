import type { Config } from '../config.js';
import { AnthropicProvider } from './anthropic.js';
import { MockProvider } from './mock.js';
import { OpenAiProvider } from './openai.js';
import { extractedLeadSchema, type ExtractedLead, type LeadInput } from './schema.js';
import { LlmError, type LlmProvider } from './types.js';

export { LlmError, type LlmProvider } from './types.js';

type ProviderConfig = Pick<
  Config,
  | 'LLM_PROVIDER'
  | 'LLM_TIMEOUT_MS'
  | 'OPENAI_API_KEY'
  | 'OPENAI_MODEL'
  | 'OPENAI_BASE_URL'
  | 'ANTHROPIC_API_KEY'
  | 'ANTHROPIC_MODEL'
  | 'ANTHROPIC_BASE_URL'
>;

/**
 * Picks the provider from LLM_PROVIDER. "auto" uses whichever API key is set
 * (OpenAI first) and falls back to the offline mock when none is.
 */
export function createProvider(cfg: ProviderConfig): LlmProvider {
  const timeoutMs = cfg.LLM_TIMEOUT_MS;
  const openai = () =>
    new OpenAiProvider({ apiKey: cfg.OPENAI_API_KEY!, model: cfg.OPENAI_MODEL, baseUrl: cfg.OPENAI_BASE_URL, timeoutMs });
  const anthropic = () =>
    new AnthropicProvider({
      apiKey: cfg.ANTHROPIC_API_KEY!,
      model: cfg.ANTHROPIC_MODEL,
      baseUrl: cfg.ANTHROPIC_BASE_URL,
      timeoutMs,
    });

  switch (cfg.LLM_PROVIDER) {
    case 'mock':
      return new MockProvider();
    case 'openai':
      if (!cfg.OPENAI_API_KEY) throw new Error('LLM_PROVIDER=openai requires OPENAI_API_KEY');
      return openai();
    case 'anthropic':
      if (!cfg.ANTHROPIC_API_KEY) throw new Error('LLM_PROVIDER=anthropic requires ANTHROPIC_API_KEY');
      return anthropic();
    case 'auto':
      if (cfg.OPENAI_API_KEY) return openai();
      if (cfg.ANTHROPIC_API_KEY) return anthropic();
      return new MockProvider();
  }
}

export interface ExtractionResult {
  lead: ExtractedLead;
  raw: unknown;
  provider: LlmProvider['name'];
  model: string;
}

/** Calls the provider and validates its tool-call arguments against the zod contract. */
export async function extractLead(provider: LlmProvider, input: LeadInput): Promise<ExtractionResult> {
  const { args, model } = await provider.extract(input);
  const parsed = extractedLeadSchema.safeParse(args);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`).join('; ');
    // Retryable: LLM output is non-deterministic, a second attempt often succeeds.
    throw new LlmError(`LLM output failed validation: ${issues}`);
  }
  return { lead: parsed.data, raw: args, provider: provider.name, model };
}
