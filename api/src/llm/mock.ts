import type { LeadInput } from './schema.js';
import type { LlmProvider, ToolCallResult } from './types.js';

const INTENT_RULES: Array<[RegExp, string]> = [
  [/\b(seo|backlinks?|guest post|rank (?:you|your site)|crypto)\b/i, 'spam'],
  [/\b(resume|cv|job|position|hiring|apply)\b/i, 'job_application'],
  [/\b(bug|broken|error|not working|outage|down)\b/i, 'support'],
  [/\b(partner(ship)?|resell|white[- ]label|collaborat)/i, 'partnership'],
  [/\b(demo|walk ?through|call|meeting)\b/i, 'demo_request'],
  [/\b(quote|pricing|price|buy|purchase|proposal|budget|hire you|build)\b/i, 'purchase'],
];

const URGENCY_RULES: Array<[RegExp, number]> = [
  [/\b(asap|urgent(ly)?|immediately|today|emergency|outage|down)\b/i, 5],
  [/\b(this week|tomorrow|by friday|deadline)\b/i, 4],
  [/\b(this month|next week|soon)\b/i, 3],
  [/\b(next month|next quarter|q[1-4])\b/i, 2],
];

function parseAmount(text: string): number | null {
  const m = text.match(/\$\s?(\d[\d,]*(?:\.\d+)?)\s*(k|m)?\b/i) ?? text.match(/\b(\d[\d,]*)\s*(k)\s*(?:usd|dollars|budget)?\b/i);
  if (!m) return null;
  const base = Number(m[1].replace(/,/g, ''));
  const mult = m[2]?.toLowerCase() === 'm' ? 1_000_000 : m[2]?.toLowerCase() === 'k' ? 1_000 : 1;
  return Number.isFinite(base) ? base * mult : null;
}

function budgetRange(amount: number | null): string {
  if (amount === null) return 'unknown';
  if (amount < 5_000) return 'under_5k';
  if (amount < 20_000) return '5k_20k';
  if (amount < 50_000) return '20k_50k';
  return 'over_50k';
}

const FREE_MAIL = new Set(['gmail.com', 'yahoo.com', 'hotmail.com', 'outlook.com', 'icloud.com', 'proton.me']);

function guessCompany(body: string, email: string | null): string | null {
  // "from Acme Corp", "at Globex Inc." -> up to three capitalised words, not crossing punctuation.
  const m = body.match(/\b(?:at|from|with)\s+([A-Z][\w&-]*(?:\s+[A-Z][\w&-]*){0,2})/);
  if (m) return m[1];
  const domain = email?.split('@')[1]?.toLowerCase();
  if (domain && !FREE_MAIL.has(domain)) {
    const label = domain.split('.')[0];
    return label.charAt(0).toUpperCase() + label.slice(1);
  }
  return null;
}

function summarize(body: string): string {
  const clean = body.replace(/\s+/g, ' ').trim();
  const firstSentence = clean.match(/^.*?[.!?](\s|$)/)?.[0]?.trim() ?? clean;
  return firstSentence.length > 280 ? `${firstSentence.slice(0, 277)}...` : firstSentence || '(empty message)';
}

/**
 * Deterministic, offline stand-in for an LLM. It returns tool-call arguments in
 * exactly the shape a real model would, so the rest of the pipeline (zod
 * validation, persistence, alerting) is exercised identically.
 */
export class MockProvider implements LlmProvider {
  readonly name = 'mock' as const;

  async extract(input: LeadInput): Promise<ToolCallResult> {
    const text = `${input.body}`;
    const emailInBody = text.match(/[\w.+-]+@[\w-]+\.[\w.-]+/)?.[0] ?? null;
    const email = input.email || emailInBody;
    const intent = INTENT_RULES.find(([re]) => re.test(text))?.[1] ?? 'other';
    const urgency = intent === 'spam' ? 1 : (URGENCY_RULES.find(([re]) => re.test(text))?.[1] ?? 2);

    return {
      model: 'mock-heuristic-v1',
      args: {
        name: input.name || null,
        company: guessCompany(text, email ?? null),
        email,
        budget_range: budgetRange(parseAmount(text)),
        intent,
        urgency,
        summary: summarize(text),
      },
    };
  }
}
