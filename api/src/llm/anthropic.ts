import { buildUserPrompt, extractedLeadJsonSchema, SYSTEM_PROMPT, TOOL_DESCRIPTION, TOOL_NAME, type LeadInput } from './schema.js';
import { LlmError, postJson, type LlmProvider, type ToolCallResult } from './types.js';

interface AnthropicMessageResponse {
  model: string;
  content: Array<{ type: string; name?: string; input?: unknown }>;
}

/** Anthropic Messages API with a forced tool_use block. */
export class AnthropicProvider implements LlmProvider {
  readonly name = 'anthropic' as const;

  constructor(
    private readonly opts: { apiKey: string; model: string; baseUrl: string; timeoutMs: number },
  ) {}

  async extract(input: LeadInput): Promise<ToolCallResult> {
    const data = (await postJson(
      `${this.opts.baseUrl}/messages`,
      { 'x-api-key': this.opts.apiKey, 'anthropic-version': '2023-06-01' },
      {
        model: this.opts.model,
        max_tokens: 1024,
        temperature: 0,
        system: SYSTEM_PROMPT,
        tools: [{ name: TOOL_NAME, description: TOOL_DESCRIPTION, input_schema: extractedLeadJsonSchema }],
        tool_choice: { type: 'tool', name: TOOL_NAME },
        messages: [{ role: 'user', content: buildUserPrompt(input) }],
      },
      this.opts.timeoutMs,
    )) as AnthropicMessageResponse;

    const block = data.content?.find((b) => b.type === 'tool_use' && b.name === TOOL_NAME);
    if (!block) throw new LlmError('Anthropic response did not include a record_lead tool_use block');
    return { args: block.input, model: data.model ?? this.opts.model };
  }
}
