/**
 * Qwen model router — selects the cheapest model that can handle the prompt.
 *
 * Models:
 *   qwen-mt-turbo   — fast translation model; ideal for short, simple prompts
 *   qwen3.5-flash   — smarter reasoning model; used for long / complex / structured prompts
 *
 * Selection is done with a purely local, zero-latency scoring pass —
 * no extra network calls, no DB reads.
 */

export type QwenModel = "qwen-mt-turbo" | "qwen3.5-flash";

export interface QwenRouterResult {
  model: QwenModel;
  score: number;
}

// ── Scoring constants ──────────────────────────────────────────────────────

// Threshold above which we switch to qwen3.5-flash
const COMPLEX_THRESHOLD = 4;

// Technical / domain-specific term patterns (Russian + common abbreviations)
const TECH_TERMS = /\b(API|JSON|REST|GraphQL|SQL|HTML|CSS|JWT|OAuth|SDK|CLI|CI\/CD|DevOps|SaaS|B2B|B2C|KPI|ROI|CRM|ERP|UX|UI|MVP|backend|frontend|алгоритм|архитектур|микросервис|деплой|инфраструктур|нейросет|машинн|обучен|датасет|токен|интерфейс|бизнес-процесс|методологи|концепци|парадигм|аналитик|стратеги|маркетинг|финансов|юридич|медицин|клиническ|фармацевт|инженерн|математическ|статистическ)\b/gi;

// Russian connectors that signal multiple sub-tasks or conditions
const MULTITASK_WORDS = /\b(также|затем|кроме того|при этом|учти|учитывай|обрати внимание|дополнительно|во-первых|во-вторых|в-третьих|далее|после этого|помимо|следующим шагом|одновременно|параллельно|в дополнение|не забудь|важно чтобы|убедись что)\b/gi;

// ── Scorer ─────────────────────────────────────────────────────────────────

export function selectQwenModel(text: string): QwenRouterResult {
  const t = text.trim();
  let score = 0;

  // 1. Raw length — primary signal
  const chars = t.length;
  if      (chars >= 500) score += 5;
  else if (chars >= 250) score += 3;
  else if (chars >= 120) score += 1;

  // 2. Word count — secondary length signal
  const words = t.split(/\s+/).filter(Boolean).length;
  if      (words >= 80) score += 2;
  else if (words >= 40) score += 1;

  // 3. Structural complexity
  if (/```|~~~/.test(t))                         score += 3; // code block
  if (/^\s*\d+\.\s/m.test(t))                    score += 2; // numbered list
  if (/^\s*[-*•]\s/m.test(t))                    score += 2; // bullet list
  if (/\n\s*\n/.test(t))                         score += 1; // multiple paragraphs

  // 4. Multi-task markers
  const multiTaskHits = (t.match(MULTITASK_WORDS) ?? []).length;
  score += Math.min(multiTaskHits, 3);

  // 5. Technical / domain-specific vocabulary
  const techHits = (t.match(TECH_TERMS) ?? []).length;
  score += Math.min(techHits, 3);

  // 6. Number of sentences (many sentences → complex content)
  const sentenceCount = t.split(/[.!?]+/).filter(s => s.trim().length > 8).length;
  if (sentenceCount >= 6) score += 2;
  else if (sentenceCount >= 3) score += 1;

  const model: QwenModel = score >= COMPLEX_THRESHOLD ? "qwen3.5-flash" : "qwen-mt-turbo";
  return { model, score };
}
