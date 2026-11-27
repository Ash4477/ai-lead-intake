import { buildUserPrompt, extractedLeadJsonSchema, SYSTEM_PROMPT, TOOL_DESCRIPTION, TOOL_NAME, type LeadInput } from './schema.js';
import { LlmError, postJson, type LlmProvider, type ToolCallResult } from './types.js';

interface OpenAiChatResponse {
  model: string;
  choices: Array<{
    message: { tool_calls?: Array<{ type: string; function: { name: string; arguments: string } }> };
  }>;
}

/** OpenAI Chat Completions with a forced function (tool) call. */
export class OpenAiProvider implements LlmProvider {
  readonly name = 'openai' as const;

  constructor(
    private readonly opts: { apiKey: string; model: string; baseUrl: string; timeoutMs: number },
  ) {}

  async extract(input: LeadInput): Promise<ToolCallResult> {
    const data = (await postJson(
      `${this.opts.baseUrl}/chat/completions`,
      { authorization: `Bearer ${this.opts.apiKey}` },
      {
        model: this.opts.model,
        temperature: 0,
        messages: [
          { role: 'system', content: SYSTEM_PROMPT },
          { role: 'user', content: buildUserPrompt(input) },
        ],
        tools: [
          {
            type: 'function',
            function: { name: TOOL_NAME, description: TOOL_DESCRIPTION, parameters: extractedLeadJsonSchema },
          },
        ],
        tool_choice: { type: 'function', function: { name: TOOL_NAME } },
      },
      this.opts.timeoutMs,
    )) as OpenAiChatResponse;

    const call = data.choices?.[0]?.message?.tool_calls?.find((c) => c.function?.name === TOOL_NAME);
    if (!call) throw new LlmError('OpenAI response did not include a record_lead tool call');

    try {
      return { args: JSON.parse(call.function.arguments), model: data.model ?? this.opts.model };
    } catch {
      throw new LlmError('OpenAI returned tool arguments that are not valid JSON');
    }
  }
}
