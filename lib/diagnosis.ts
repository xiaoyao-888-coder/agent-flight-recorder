import type { AgentTrace } from "./types";
import { traceTotals } from "./types";
import type { Finding } from "./findings";
import { fmtCost, fmtDuration, fmtTokens, truncate } from "./format";

/**
 * AI root-cause diagnosis on top of the rule-based findings.
 * Pure helpers (prompt building, response parsing, cost estimate) so they
 * can be unit-tested and reused by the API route and the sample generator.
 */

export interface DiagnosisEvidence {
  /** 1-based step number the claim is anchored to. */
  step: number;
  claim: string;
}

export interface AiDiagnosis {
  rootCause: string;
  evidence: DiagnosisEvidence[];
  suggestedFix: string;
  /** 0..1 */
  confidence: number;
}

export interface DiagnosisResult {
  diagnosis: AiDiagnosis;
  model: string;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  /** True for the precomputed sample diagnoses shown to guests. */
  example?: boolean;
}

/** Amazon Nova Lite on-demand list price (Bedrock, checked 2026-12). */
export const NOVA_LITE_INPUT_USD_PER_1M = 0.06;
export const NOVA_LITE_OUTPUT_USD_PER_1M = 0.24;

export function diagnosisCostUsd(inputTokens: number, outputTokens: number): number {
  return (
    (inputTokens * NOVA_LITE_INPUT_USD_PER_1M +
      outputTokens * NOVA_LITE_OUTPUT_USD_PER_1M) /
    1_000_000
  );
}

const MAX_STEPS_IN_PROMPT = 120;
const MAX_VALUE_CHARS = 240;
const MAX_PROMPT_CHARS = 24_000;

function compactValue(value: unknown): string {
  if (value === undefined) return "";
  let text: string;
  try {
    text = typeof value === "string" ? value : JSON.stringify(value) ?? "";
  } catch {
    text = String(value);
  }
  return truncate(text.replace(/\s+/g, " ").trim(), MAX_VALUE_CHARS);
}

/**
 * Build the diagnosis prompt: a compact, size-capped rendering of the trace
 * plus the rule-based findings. Step numbers are 1-based to match the UI.
 */
export function buildDiagnosisPrompt(trace: AgentTrace, findings: Finding[]): string {
  const totals = traceTotals(trace);
  const lines: string[] = [
    `Run "${trace.name}" (format: ${trace.sourceFormat}, outcome: ${trace.outcome})`,
    `Totals: ${totals.steps} steps (${totals.toolCalls} tool, ${totals.llmCalls} LLM), ` +
      `${fmtDuration(totals.durationMs)}, ${fmtTokens(totals.totalTokens)} tokens, ` +
      `${fmtCost(totals.costUsd)}${totals.costEstimated ? " (estimated)" : ""}, ${totals.errors} error(s).`,
    "",
    "Steps (1-based):",
  ];

  const steps = trace.steps.slice(0, MAX_STEPS_IN_PROMPT);
  let rendered = 0;
  let renderedChars = lines.join("\n").length;
  for (const s of steps) {
    if (renderedChars > MAX_PROMPT_CHARS - 2_000) break;
    const parts = [
      `#${s.index + 1} [${s.kind}] ${s.name}`,
      fmtDuration(s.durationMs),
    ];
    if (s.inputTokens || s.outputTokens) {
      parts.push(`${fmtTokens(s.inputTokens)}→${fmtTokens(s.outputTokens)} tok`);
    }
    if (s.costUsd > 0) parts.push(fmtCost(s.costUsd));
    let line = parts.join(" · ");
    const input = compactValue(s.input);
    const output = compactValue(s.output);
    if (input) line += `\n    in: ${input}`;
    if (output) line += `\n    out: ${output}`;
    if (s.error) line += `\n    ERROR: ${truncate(s.error, MAX_VALUE_CHARS)}`;
    lines.push(line);
    rendered += 1;
    renderedChars += line.length + 1;
  }
  if (trace.steps.length > rendered) {
    lines.push(`… ${trace.steps.length - rendered} more steps omitted`);
  }

  lines.push("", "Rule-based findings already detected:");
  if (findings.length === 0) {
    lines.push("- none");
  } else {
    for (const f of findings) {
      lines.push(`- [${f.severity}] ${f.title} — ${f.evidence}`);
    }
  }

  return truncate(lines.join("\n"), MAX_PROMPT_CHARS);
}

export const DIAGNOSIS_SYSTEM_PROMPT = [
  "You are an expert at debugging AI agent runs. You are given one agent run trace",
  "(numbered steps with tool calls, model calls, errors, tokens and cost) plus",
  "rule-based findings a static analyzer already detected.",
  "",
  "Diagnose the ROOT CAUSE of what went wrong (or, for a healthy run, why it",
  "recovered / what to watch). Rules:",
  "- Every claim must be anchored to specific step numbers from the trace.",
  "- Do not repeat the rule-based findings as your answer; explain the underlying",
  "  mechanism that produced them (e.g. why the agent could not see the error,",
  "  what state it was missing, which guardrail was absent).",
  "- The suggested fix must be concrete and implementable (a code, prompt, or",
  "  tool-contract change), not generic advice like 'add better error handling'.",
  "- If the trace does not support a confident conclusion, say so and lower the",
  "  confidence instead of inventing details.",
  "",
  "Reply with ONLY a JSON object, no markdown fences, in exactly this shape:",
  '{"root_cause": "2-4 sentences",',
  ' "evidence": [{"step": <1-based step number>, "claim": "what this step proves"}],',
  ' "suggested_fix": "2-4 sentences, concrete",',
  ' "confidence": <number 0..1>}',
  "Use 2-5 evidence items. Step numbers must exist in the trace.",
].join("\n");

/**
 * Parse and validate the model's JSON reply defensively: tolerate markdown
 * fences and surrounding prose, clamp confidence, drop evidence pointing at
 * steps that do not exist. Returns null when nothing usable is there.
 */
export function parseDiagnosisResponse(text: string, stepCount: number): AiDiagnosis | null {
  if (!text) return null;
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return null;

  let raw: unknown;
  try {
    raw = JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;

  const rootCause = typeof obj.root_cause === "string" ? obj.root_cause.trim() : "";
  const suggestedFix =
    typeof obj.suggested_fix === "string" ? obj.suggested_fix.trim() : "";
  if (!rootCause || !suggestedFix) return null;

  const evidence: DiagnosisEvidence[] = [];
  if (Array.isArray(obj.evidence)) {
    for (const item of obj.evidence) {
      if (!item || typeof item !== "object") continue;
      const e = item as Record<string, unknown>;
      const step = typeof e.step === "number" ? Math.round(e.step) : NaN;
      const claim = typeof e.claim === "string" ? e.claim.trim() : "";
      if (!claim || !Number.isFinite(step) || step < 1 || step > stepCount) continue;
      evidence.push({ step, claim: truncate(claim, 400) });
      if (evidence.length >= 5) break;
    }
  }
  if (evidence.length === 0) return null;

  const confRaw = typeof obj.confidence === "number" ? obj.confidence : 0.5;
  const confidence = Math.min(1, Math.max(0, confRaw));

  return {
    rootCause: truncate(rootCause, 1200),
    evidence,
    suggestedFix: truncate(suggestedFix, 1200),
    confidence,
  };
}
