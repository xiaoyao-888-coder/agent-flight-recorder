import { AgentTrace, TraceStep, traceTotals } from "./types";

export interface ToolCallRef {
  stepIndex: number;
  name: string;
  error: boolean;
}

export function toolSequence(trace: AgentTrace): ToolCallRef[] {
  return trace.steps
    .filter((s) => s.kind === "tool")
    .map((s) => ({ stepIndex: s.index, name: s.name, error: Boolean(s.error) }));
}

export interface Divergence {
  /** Position in the tool-call sequence where the runs first differ. */
  position: number;
  a?: ToolCallRef;
  b?: ToolCallRef;
}

/** First position where the two tool-call sequences disagree. Null = identical. */
export function firstDivergence(a: AgentTrace, b: AgentTrace): Divergence | null {
  const seqA = toolSequence(a);
  const seqB = toolSequence(b);
  const len = Math.max(seqA.length, seqB.length);
  for (let i = 0; i < len; i += 1) {
    if (seqA[i]?.name !== seqB[i]?.name) {
      return { position: i, a: seqA[i], b: seqB[i] };
    }
  }
  return null;
}

/**
 * Longest-common-subsequence alignment of the two tool sequences.
 * Returns the set of step indices (per trace) that are part of the alignment.
 */
export function alignedToolSteps(
  a: AgentTrace,
  b: AgentTrace,
): { aAligned: Set<number>; bAligned: Set<number> } {
  const seqA = toolSequence(a);
  const seqB = toolSequence(b);
  const n = seqA.length;
  const m = seqB.length;
  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      dp[i][j] =
        seqA[i].name === seqB[j].name
          ? dp[i + 1][j + 1] + 1
          : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const aAligned = new Set<number>();
  const bAligned = new Set<number>();
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (seqA[i].name === seqB[j].name) {
      aAligned.add(seqA[i].stepIndex);
      bAligned.add(seqB[j].stepIndex);
      i += 1;
      j += 1;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      i += 1;
    } else {
      j += 1;
    }
  }
  return { aAligned, bAligned };
}

export interface DeltaRow {
  label: string;
  a: string;
  b: string;
  delta: string;
  /** True when B looks better than A for this row (null = neutral). */
  bBetter: boolean | null;
}

function deltaNumber(av: number, bv: number, fmt: (n: number) => string, lowerBetter = true) {
  const diff = bv - av;
  const sign = diff > 0 ? "+" : diff < 0 ? "−" : "";
  return {
    delta: diff === 0 ? "±0" : `${sign}${fmt(Math.abs(diff))}`,
    bBetter: diff === 0 ? null : lowerBetter ? diff < 0 : diff > 0,
  };
}

export function deltaRows(
  a: AgentTrace,
  b: AgentTrace,
  fmt: {
    duration: (ms: number) => string;
    tokens: (n: number) => string;
    cost: (usd: number) => string;
  },
): DeltaRow[] {
  const ta = traceTotals(a);
  const tb = traceTotals(b);
  const rows: DeltaRow[] = [];
  const push = (
    label: string,
    av: number,
    bv: number,
    format: (n: number) => string,
  ) => {
    const { delta, bBetter } = deltaNumber(av, bv, format);
    rows.push({ label, a: format(av), b: format(bv), delta, bBetter });
  };
  push("Steps", ta.steps, tb.steps, (n) => `${n}`);
  push("Tool calls", ta.toolCalls, tb.toolCalls, (n) => `${n}`);
  push("Errors", ta.errors, tb.errors, (n) => `${n}`);
  push("Duration", ta.durationMs, tb.durationMs, fmt.duration);
  push("Total tokens", ta.totalTokens, tb.totalTokens, fmt.tokens);
  push("Est. cost", ta.costUsd, tb.costUsd, fmt.cost);
  rows.push({
    label: "Outcome",
    a: a.outcome,
    b: b.outcome,
    delta: a.outcome === b.outcome ? "same" : `${a.outcome} → ${b.outcome}`,
    bBetter:
      a.outcome === b.outcome ? null : b.outcome === "success" ? true : a.outcome === "success" ? false : null,
  });
  return rows;
}

export function stepLabel(step: TraceStep): string {
  return `#${step.index + 1} ${step.name}`;
}
