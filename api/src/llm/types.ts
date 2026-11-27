import type { LeadInput } from './schema.js';

/** Raw (unvalidated) tool-call arguments returned by a provider. */
export interface ToolCallResult {
  args: unknown;
  model: string;
}

export interface LlmProvider {
  readonly name: 'openai' | 'anthropic' | 'mock';
  extract(input: LeadInput): Promise<ToolCallResult>;
}

export class LlmError extends Error {
  constructor(
    message: string,
    readonly retryable = true,
  ) {
    super(message);
    this.name = 'LlmError';
  }
}

export async function postJson(
  url: string,
  headers: Record<string, string>,
  body: unknown,
  timeoutMs: number,
): Promise<unknown> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    // 4xx (except rate limits / timeouts) means our request is wrong: retrying won't help.
    const retryable = res.status === 408 || res.status === 429 || res.status >= 500;
    throw new LlmError(`LLM HTTP ${res.status}: ${text.slice(0, 300)}`, retryable);
  }
  return res.json();
}
