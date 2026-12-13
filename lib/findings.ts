import { AgentTrace, TraceStep, traceTotals } from "./types";
import { fmtCost, fmtDuration, fmtTokens, truncate } from "./format";

export type FindingKind =
  | "loop"
  | "unrecovered-error"
  | "cost-spike"
  | "long-step"
  | "context-growth";

export type Severity = "high" | "medium" | "low";

export interface Finding {
  id: string;
  kind: FindingKind;
  severity: Severity;
  title: string;
  /** Plain-English explanation of what happened and why it matters. */
  explanation: string;
  /** Concrete evidence: numbers, step references. */
  evidence: string;
  /** Step indices involved; the first one is the jump target. */
  stepIndices: number[];
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

/** Stable stringify with sorted keys, for argument comparison. */
function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "undefined";
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`);
  return `{${entries.join(",")}}`;
}

/**
 * Shape signature: same argument keys, with digits/ids scrubbed from string
 * values, so {page: 1}, {page: 2}, {page: 3} count as "similar".
 */
function shapeStringify(value: unknown): string {
  if (typeof value === "string") return JSON.stringify(value.replace(/\d+/g, "#"));
  if (typeof value === "number") return "#";
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "undefined";
  if (Array.isArray(value)) return `[${value.map(shapeStringify).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${JSON.stringify(k)}:${shapeStringify(v)}`);
  return `{${entries.join(",")}}`;
}

function detectLoops(trace: AgentTrace): Finding[] {
  const findings: Finding[] = [];
  const toolSteps = trace.steps.filter((s) => s.kind === "tool");
  const reported = new Set<string>();

  const groupBy = (keyFn: (s: TraceStep) => string) => {
    const groups = new Map<string, TraceStep[]>();
    for (const s of toolSteps) {
      const key = keyFn(s);
      const arr = groups.get(key) ?? [];
      arr.push(s);
      groups.set(key, arr);
    }
    return groups;
  };

  // Exact repeats: same tool, identical arguments, 3+ times.
  for (const [key, group] of groupBy((s) => `${s.name}::${stableStringify(s.input)}`)) {
    if (group.length < 3) continue;
    reported.add(group[0].name);
    const wasted = group.slice(1);
    const wastedCost = wasted.reduce((sum, s) => sum + s.costUsd, 0);
    const wastedMs = wasted.reduce((sum, s) => sum + s.durationMs, 0);
    findings.push({
      id: `loop-exact-${key.slice(0, 40)}`,
      kind: "loop",
      severity: "high",
      title: `Loop: ${group[0].name} called ${group.length}× with identical arguments`,
      explanation:
        "The agent repeated the exact same tool call instead of changing strategy. " +
        "Identical inputs almost never produce a different result — this is the classic sign of a missing retry limit, " +
        "an error the model cannot see, or a stop condition that never fires.",
      evidence:
        `Steps ${group.map((s) => `#${s.index + 1}`).join(", ")} · ` +
        `arguments ${truncate(stableStringify(group[0].input), 120)} · ` +
        `${wasted.length} redundant call(s) wasted ${fmtDuration(wastedMs)}` +
        (wastedCost > 0 ? ` and ${fmtCost(wastedCost)}` : ""),
      stepIndices: group.map((s) => s.index),
    });
  }

  // Similar repeats: same tool, same argument shape, 4+ times (and not already reported).
  for (const [, group] of groupBy((s) => `${s.name}::${shapeStringify(s.input)}`)) {
    if (group.length < 4 || reported.has(group[0].name)) continue;
    findings.push({
      id: `loop-similar-${group[0].name}-${group[0].index}`,
      kind: "loop",
      severity: "medium",
      title: `Possible loop: ${group[0].name} called ${group.length}× with near-identical arguments`,
      explanation:
        "The agent kept calling the same tool with only trivial changes to the arguments. " +
        "That can be legitimate pagination — or the agent inching through a search space it should have narrowed down. " +
        "Check whether each call actually brought new information.",
      evidence: `Steps ${group.map((s) => `#${s.index + 1}`).join(", ")}`,
      stepIndices: group.map((s) => s.index),
    });
  }
  return findings;
}

function detectUnrecoveredErrors(trace: AgentTrace): Finding[] {
  const findings: Finding[] = [];
  for (const step of trace.steps) {
    if (!step.error) continue;
    const recovered = trace.steps.some(
      (s) => s.index > step.index && s.name === step.name && !s.error,
    );
    if (recovered) continue;
    // Only report the first unrecovered error per tool to avoid noise from loops.
    if (findings.some((f) => f.stepIndices.some((i) => trace.steps[i].name === step.name))) {
      continue;
    }
    findings.push({
      id: `unrecovered-${step.index}`,
      kind: "unrecovered-error",
      severity: "high",
      title: `Unrecovered error in ${step.name}`,
      explanation:
        "This step failed and the agent never succeeded at the same operation afterwards. " +
        "Either the run ended here, or the agent carried on with missing information — both usually mean a wrong or incomplete final answer.",
      evidence: `Step #${step.index + 1} · ${truncate(step.error, 160)}`,
      stepIndices: [step.index],
    });
  }
  return findings;
}

function detectCostSpikes(trace: AgentTrace): Finding[] {
  const totals = traceTotals(trace);
  if (totals.costUsd <= 0) return [];
  // Median over LLM steps when there are enough of them: tool calls are
  // near-free and would drag the median to ~0, flagging every model call.
  const llmCosts = trace.steps
    .filter((s) => s.kind === "llm" && s.costUsd > 0)
    .map((s) => s.costUsd);
  const positiveCosts =
    llmCosts.length >= 3
      ? llmCosts
      : trace.steps.filter((s) => s.costUsd > 0).map((s) => s.costUsd);
  const med = median(positiveCosts);
  const findings: Finding[] = [];
  for (const step of trace.steps) {
    if (step.costUsd <= 0) continue;
    const share = step.costUsd / totals.costUsd;
    const overShare = share > 0.4;
    const overMedian = med > 0 && step.costUsd > 5 * med && step.costUsd >= 0.05;
    if (!overShare && !overMedian) continue;
    findings.push({
      id: `cost-spike-${step.index}`,
      kind: "cost-spike",
      severity: overShare ? "high" : "medium",
      title: `Cost spike at step #${step.index + 1} (${step.name})`,
      explanation:
        "One step dominates the bill for the whole run. Usual causes: a huge context stuffed into a single call, " +
        "an expensive model used where a small one would do, or a tool returning far more data than the agent needed.",
      evidence:
        `${fmtCost(step.costUsd)} of ${fmtCost(totals.costUsd)} total (${Math.round(share * 100)}%) · ` +
        `${fmtTokens(step.inputTokens)} input + ${fmtTokens(step.outputTokens)} output tokens` +
        (med > 0 ? ` · median step costs ${fmtCost(med)}` : ""),
      stepIndices: [step.index],
    });
  }
  return findings;
}

function detectLongSteps(trace: AgentTrace): Finding[] {
  const durations = trace.steps.map((s) => s.durationMs).filter((d) => d > 0);
  const med = median(durations);
  const findings: Finding[] = [];
  for (const step of trace.steps) {
    const veryLong = step.durationMs >= 60_000;
    const outlier = med > 0 && step.durationMs > 5 * med && step.durationMs >= 30_000;
    if (!veryLong && !outlier) continue;
    findings.push({
      id: `long-step-${step.index}`,
      kind: "long-step",
      severity: veryLong ? "medium" : "low",
      title: `Slow step: ${step.name} took ${fmtDuration(step.durationMs)}`,
      explanation:
        "This step took far longer than the rest of the run. Long tool calls often mean a hanging request, " +
        "an oversized payload, or a missing timeout — and users experience it as the agent freezing.",
      evidence:
        `Step #${step.index + 1} · ${fmtDuration(step.durationMs)}` +
        (med > 0 ? ` vs ${fmtDuration(med)} median step` : ""),
      stepIndices: [step.index],
    });
  }
  return findings;
}

function detectContextGrowth(trace: AgentTrace): Finding[] {
  const llmSteps = trace.steps.filter((s) => s.kind === "llm" && s.inputTokens > 0);
  if (llmSteps.length < 4) return [];
  const first = llmSteps[0].inputTokens;
  const last = llmSteps[llmSteps.length - 1].inputTokens;
  let increases = 0;
  for (let i = 1; i < llmSteps.length; i += 1) {
    if (llmSteps[i].inputTokens > llmSteps[i - 1].inputTokens) increases += 1;
  }
  const mostlyMonotonic = increases / (llmSteps.length - 1) >= 0.8;
  if (!mostlyMonotonic || last < 50_000 || last < 3 * first) return [];
  return [
    {
      id: "context-growth",
      kind: "context-growth",
      severity: "medium",
      title: `Context ballooned from ${fmtTokens(first)} to ${fmtTokens(last)} input tokens`,
      explanation:
        "Every model call re-reads a growing history, so cost and latency compound each step. " +
        "This is what happens when tool results are appended verbatim and never summarized, truncated, or dropped. " +
        "Left alone, the run gets slower and pricier until it hits the context limit.",
      evidence:
        `${llmSteps.length} LLM calls · input tokens ${llmSteps
          .map((s) => fmtTokens(s.inputTokens))
          .join(" → ")}`,
      stepIndices: llmSteps.map((s) => s.index),
    },
  ];
}

const SEVERITY_ORDER: Record<Severity, number> = { high: 0, medium: 1, low: 2 };

/** Run every detector. Findings are sorted by severity, then by first step. */
export function analyzeTrace(trace: AgentTrace): Finding[] {
  const findings = [
    ...detectLoops(trace),
    ...detectUnrecoveredErrors(trace),
    ...detectCostSpikes(trace),
    ...detectLongSteps(trace),
    ...detectContextGrowth(trace),
  ];
  return findings.sort(
    (a, b) =>
      SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] ||
      a.stepIndices[0] - b.stepIndices[0],
  );
}
