import { z } from 'zod';

export const INTENTS = ['purchase', 'demo_request', 'partnership', 'support', 'job_application', 'spam', 'other'] as const;
export const BUDGET_RANGES = ['unknown', 'under_5k', '5k_20k', '20k_50k', 'over_50k'] as const;

/** Name of the function/tool the model is forced to call. */
export const TOOL_NAME = 'record_lead';
export const TOOL_DESCRIPTION =
  'Record the structured details of an inbound sales lead extracted from a raw message.';

const nullableText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => (v ? v : null));

/**
 * Runtime contract for LLM output. Anything the model returns is parsed through
 * this schema before it touches the database; failures trigger a job retry.
 */
export const extractedLeadSchema = z.object({
  name: nullableText(200),
  company: nullableText(200),
  // A malformed email or budget is not worth a retry: degrade to null / "unknown".
  email: z.string().trim().toLowerCase().pipe(z.email()).nullable().catch(null),
  budget_range: z.enum(BUDGET_RANGES).catch('unknown'),
  intent: z.enum(INTENTS),
  // Models occasionally return "4" instead of 4; coerce, then enforce the range.
  urgency: z.coerce.number().int().min(1).max(5),
  summary: z.string().trim().min(1).max(500),
});

export type ExtractedLead = z.infer<typeof extractedLeadSchema>;

/** JSON Schema given to the LLM as the tool's parameters (OpenAI) / input_schema (Anthropic). */
export const extractedLeadJsonSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    name: { type: ['string', 'null'], description: 'Full name of the person, or null if unknown.' },
    company: { type: ['string', 'null'], description: 'Company or organisation name, or null if unknown.' },
    email: { type: ['string', 'null'], description: 'Contact email address, or null if none.' },
    budget_range: {
      type: 'string',
      enum: [...BUDGET_RANGES],
      description: 'Stated or clearly implied budget in USD. Use "unknown" if not mentioned.',
    },
    intent: { type: 'string', enum: [...INTENTS], description: 'Primary reason for reaching out.' },
    urgency: {
      type: 'integer',
      minimum: 1,
      maximum: 5,
      description: '1 = no time pressure, 3 = within weeks, 5 = needs response today / blocking issue.',
    },
    summary: { type: 'string', description: 'One or two sentence summary for a sales rep (max 300 chars).' },
  },
  required: ['name', 'company', 'email', 'budget_range', 'intent', 'urgency', 'summary'],
} as const;

export const SYSTEM_PROMPT = [
  'You are a lead qualification assistant for a B2B software agency.',
  'Read the inbound message and call the record_lead tool exactly once with the extracted fields.',
  'Only use information present in the message or its metadata; use null or "unknown" rather than guessing.',
  'Classify obvious marketing or SEO pitches as spam with urgency 1.',
].join(' ');

export interface LeadInput {
  name?: string | null;
  email?: string | null;
  source: string;
  body: string;
}

export function buildUserPrompt(input: LeadInput): string {
  return [
    `Source: ${input.source}`,
    `Sender name (as submitted): ${input.name ?? 'n/a'}`,
    `Sender email (as submitted): ${input.email ?? 'n/a'}`,
    '--- message ---',
    input.body,
  ].join('\n');
}
