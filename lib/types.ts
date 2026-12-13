export type StepKind = "llm" | "tool" | "agent" | "chain" | "retriever" | "other";

export type TraceFormat = "blackbox" | "langsmith" | "langfuse" | "otlp";

export type TraceOutcome = "success" | "failed" | "unknown";

export interface TraceStep {
  /** Stable id within the trace. */
  id: string;
  /** Zero-based position in the normalized step list. */
  index: number;
  kind: StepKind;
  /** Tool name, model name, or span name. */
  name: string;
  /** Nesting depth derived from parent relationships (0 = top level). */
  depth: number;
  /** Epoch milliseconds, when the source format recorded it. */
  startedAt?: number;
  durationMs: number;
  inputTokens: number;
  outputTokens: number;
  /** USD. Estimated from tokens when the source format has no cost field. */
  costUsd: number;
  costEstimated: boolean;
  model?: string;
  /** Id of the parent step (agent/chain span), when the format records it. */
  parentId?: string;
  /** Ids of steps this step explicitly depends on (join points in a DAG). */
  dependsOn?: string[];
  /** Which agent produced this step, when known (multi-agent traces). */
  agent?: string;
  /** Provenance for fork re-runs: recorded replay, model-simulated, or user-edited. */
  source?: "recorded" | "simulated" | "edited";
  /** Tool arguments / LLM input. Any JSON value. */
  input?: unknown;
  /** Tool result / LLM output. Any JSON value. */
  output?: unknown;
  error?: string;
}

export interface AgentTrace {
  id: string;
  name: string;
  sourceFormat: TraceFormat;
  outcome: TraceOutcome;
  startedAt?: number;
  steps: TraceStep[];
  /** One-line human description, used on sample cards. */
  description?: string;
  /** True for the seeded demo traces. */
  isSample?: boolean;
  /** Set on fork re-run results: which trace/step this branched from. */
  forkOf?: { traceName: string; stepIndex: number };
}

export interface TraceTotals {
  steps: number;
  toolCalls: number;
  llmCalls: number;
  errors: number;
  durationMs: number;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  costUsd: number;
  costEstimated: boolean;
}

export function traceTotals(trace: AgentTrace): TraceTotals {
  const t: TraceTotals = {
    steps: trace.steps.length,
    toolCalls: 0,
    llmCalls: 0,
    errors: 0,
    durationMs: 0,
    inputTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
    costUsd: 0,
    costEstimated: false,
  };
  for (const s of trace.steps) {
    if (s.kind === "tool") t.toolCalls += 1;
    if (s.kind === "llm") t.llmCalls += 1;
    if (s.error) t.errors += 1;
    t.durationMs += s.durationMs;
    t.inputTokens += s.inputTokens;
    t.outputTokens += s.outputTokens;
    t.costUsd += s.costUsd;
    if (s.costEstimated && s.costUsd > 0) t.costEstimated = true;
  }
  t.totalTokens = t.inputTokens + t.outputTokens;
  return t;
}

/**
 * Fallback pricing used only when a trace carries tokens but no cost.
 * Roughly a mid-tier hosted model; always labelled as an estimate in the UI.
 */
export const EST_INPUT_USD_PER_TOKEN = 3 / 1_000_000;
export const EST_OUTPUT_USD_PER_TOKEN = 15 / 1_000_000;

export function estimateCostUsd(inputTokens: number, outputTokens: number): number {
  return inputTokens * EST_INPUT_USD_PER_TOKEN + outputTokens * EST_OUTPUT_USD_PER_TOKEN;
}
