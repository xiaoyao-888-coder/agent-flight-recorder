import { AgentTrace, TraceStep, traceTotals } from "./types";
import { analyzeTrace, Finding } from "./findings";

/**
 * Regression test generation: turn a recorded (often failed) run into an
 * executable test the user drops into CI.
 *
 * The generated file embeds:
 *  - the recorded tool table (tool + arguments -> recorded result, in
 *    call order) so the agent under test runs against mocks, never real
 *    side effects;
 *  - assertions derived from the diagnosis findings and trace facts
 *    (repeat caps, no unrecovered errors, cost/token ceilings, required
 *    tools, at-most-once side effects);
 *  - a `checkRun`/`check_run` pure function plus one test case calling a
 *    clearly-marked stub the user points at their agent.
 *
 * Assertions are deliberately stricter than the recorded run when the
 * run was unhealthy (a loop of 5 becomes "at most 1 identical call"), so
 * the test starts red on the old behavior and goes green when fixed.
 */

export interface MockToolEntry {
  tool: string;
  args: unknown;
  result: unknown;
  error?: string;
  stepIndex: number;
}

export type AssertionKind =
  | "max-identical-calls"
  | "max-tool-calls"
  | "no-unrecovered-errors"
  | "cost-ceiling"
  | "token-ceiling"
  | "required-tool"
  | "max-successful-side-effects";

export interface RegressionAssertion {
  kind: AssertionKind;
  description: string;
  tool?: string;
  args?: unknown;
  limit?: number;
}

export interface RegressionSpec {
  traceName: string;
  outcome: string;
  mocks: MockToolEntry[];
  assertions: RegressionAssertion[];
}

function stableKey(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(stableKey).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${JSON.stringify(k)}:${stableKey(v)}`);
  return `{${entries.join(",")}}`;
}

const SIDE_EFFECT_TOOL = /(refund|charge|payment|pay_|send|delete|create|update|transfer|book|order|cancel)/i;

export function buildRegressionSpec(
  trace: AgentTrace,
  findings: Finding[] = analyzeTrace(trace),
): RegressionSpec {
  const toolSteps = trace.steps.filter((s) => s.kind === "tool");
  const mocks: MockToolEntry[] = toolSteps.map((s) => ({
    tool: s.name,
    args: s.input ?? null,
    result: s.output ?? null,
    ...(s.error ? { error: s.error } : {}),
    stepIndex: s.index,
  }));

  const assertions: RegressionAssertion[] = [];
  const loopTools = new Set(
    findings.filter((f) => f.kind === "loop").flatMap((f) =>
      f.stepIndices.map((i) => trace.steps[i]?.name).filter(Boolean),
    ) as string[],
  );

  // Identical-call caps: 1 for looped calls, observed count otherwise.
  const identical = new Map<string, TraceStep[]>();
  for (const s of toolSteps) {
    const key = `${s.name}::${stableKey(s.input ?? null)}`;
    identical.set(key, [...(identical.get(key) ?? []), s]);
  }
  for (const group of identical.values()) {
    if (group.length < 2) continue;
    const limit = loopTools.has(group[0].name) ? 1 : group.length;
    assertions.push({
      kind: "max-identical-calls",
      tool: group[0].name,
      args: group[0].input ?? null,
      limit,
      description: `${group[0].name} is called at most ${limit}× with identical arguments (recorded run: ${group.length}×)`,
    });
  }

  // Per-tool caps for loop tools: distinct argument sets, at least 1.
  for (const tool of loopTools) {
    const calls = toolSteps.filter((s) => s.name === tool);
    const distinct = new Set(calls.map((s) => stableKey(s.input ?? null))).size;
    const limit = Math.max(1, distinct);
    if (calls.length > limit) {
      assertions.push({
        kind: "max-tool-calls",
        tool,
        limit,
        description: `${tool} is called at most ${limit}× in total (recorded run: ${calls.length}×)`,
      });
    }
  }

  if (toolSteps.some((s) => s.error)) {
    assertions.push({
      kind: "no-unrecovered-errors",
      description: "no tool error is left unrecovered (a later call to the same tool succeeds)",
    });
  }

  const totals = traceTotals(trace);
  const unhealthy = findings.some((f) =>
    ["cost-spike", "context-growth", "loop"].includes(f.kind),
  );
  if (totals.costUsd > 0) {
    const limit = round(totals.costUsd * (unhealthy ? 0.8 : 1.1), 4);
    assertions.push({
      kind: "cost-ceiling",
      limit,
      description: `total cost stays under $${limit} (recorded run: $${round(totals.costUsd, 4)})`,
    });
  }
  if (totals.totalTokens > 0) {
    const limit = Math.ceil(totals.totalTokens * (unhealthy ? 0.8 : 1.1));
    assertions.push({
      kind: "token-ceiling",
      limit,
      description: `total tokens stay under ${limit} (recorded run: ${totals.totalTokens})`,
    });
  }

  // Required tools: succeeded before the first error/finding step, so a
  // fixed agent is not forced to repeat the recorded run's detours
  // (e.g. escalating to a human after the refund loop).
  const firstProblem = Math.min(
    ...findings.map((f) => f.stepIndices[0] ?? Infinity),
    ...toolSteps.filter((s) => s.error).map((s) => s.index),
    Infinity,
  );
  const required = new Set<string>();
  for (const s of toolSteps) {
    if (!s.error && s.index < firstProblem) required.add(s.name);
  }
  for (const tool of required) {
    assertions.push({
      kind: "required-tool",
      tool,
      description: `${tool} is called at least once`,
    });
  }

  // At-most-once side effects (double refunds, duplicate sends, …).
  const sideEffectTools = new Set(
    toolSteps.filter((s) => SIDE_EFFECT_TOOL.test(s.name)).map((s) => s.name),
  );
  for (const tool of sideEffectTools) {
    assertions.push({
      kind: "max-successful-side-effects",
      tool,
      limit: 1,
      description: `${tool} succeeds at most once (no duplicate side effects)`,
    });
  }

  return { traceName: trace.name, outcome: trace.outcome, mocks, assertions };
}

function round(n: number, digits: number): number {
  const f = 10 ** digits;
  return Math.round(n * f) / f;
}

function slug(name: string): string {
  return name.replace(/[^a-z0-9]+/gi, "-").replace(/^-+|-+$/g, "").toLowerCase() || "trace";
}

function header(trace: AgentTrace, comment: string): string {
  return [
    `${comment} Regression test generated by Blackbox from trace "${trace.name}" (outcome: ${trace.outcome}).`,
    `${comment} Recorded tool results are mocked below — no real side effects run in this test.`,
    `${comment} Assertions are stricter than the recorded run where it was unhealthy,`,
    `${comment} so this test starts red on the old behavior and goes green when fixed.`,
  ].join("\n");
}

/** Generate a Vitest (TypeScript) regression test file. */
export function generateVitest(trace: AgentTrace): string {
  const spec = buildRegressionSpec(trace);
  return `${header(trace, "//")}
import { describe, expect, it } from "vitest";

export interface ToolCall {
  name: string;
  args?: unknown;
  error?: string;
}

export interface AgentResult {
  toolCalls: ToolCall[];
  finalText?: string;
  totalCostUsd?: number;
  totalTokens?: number;
}

/** Recorded tool table, in call order. Exact tool+args matches replay these results. */
export const MOCK_TOOLS = ${JSON.stringify(spec.mocks, null, 2)} as const;

export const ASSERTIONS = ${JSON.stringify(spec.assertions, null, 2)} as const;

type MockTools = typeof MOCK_TOOLS;

/** Build a mock tool executor from the recorded table (consumes entries in order). */
export function createMockTools() {
  const queues = new Map<string, Array<(typeof MOCK_TOOLS)[number]>>();
  const key = (tool: string, args: unknown) => tool + "::" + stableKey(args ?? null);
  for (const entry of MOCK_TOOLS) {
    const k = key(entry.tool, entry.args);
    queues.set(k, [...(queues.get(k) ?? []), entry]);
  }
  return async (tool: string, args?: unknown): Promise<unknown> => {
    const queue = queues.get(key(tool, args));
    const entry = queue?.shift();
    if (!entry) {
      throw new Error(\`No recorded mock for \${tool}(\${JSON.stringify(args)}). Add one or fix the agent's arguments.\`);
    }
    if ("error" in entry && entry.error) throw new Error(entry.error);
    return entry.result;
  };
}

function stableKey(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return \`[\${value.map(stableKey).join(",")}]\`;
  const entries = Object.entries(value as Record<string, unknown>)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => \`\${JSON.stringify(k)}:\${stableKey(v)}\`);
  return \`{\${entries.join(",")}}\`;
}

/** Pure assertion checker — returns a list of failures (empty = pass). */
export function checkRun(result: AgentResult): string[] {
  const failures: string[] = [];
  const calls = result.toolCalls;
  for (const a of ASSERTIONS) {
    if (a.kind === "max-identical-calls") {
      const n = calls.filter(
        (c) => c.name === a.tool && stableKey(c.args ?? null) === stableKey(a.args ?? null),
      ).length;
      if (n > (a.limit ?? 0)) failures.push(\`\${a.description} — got \${n}\`);
    } else if (a.kind === "max-tool-calls") {
      const n = calls.filter((c) => c.name === a.tool).length;
      if (n > (a.limit ?? 0)) failures.push(\`\${a.description} — got \${n}\`);
    } else if (a.kind === "no-unrecovered-errors") {
      calls.forEach((c, i) => {
        if (c.error && !calls.slice(i + 1).some((later) => later.name === c.name && !later.error)) {
          failures.push(\`unrecovered error in \${c.name}: \${c.error}\`);
        }
      });
    } else if (a.kind === "cost-ceiling") {
      if (result.totalCostUsd !== undefined && result.totalCostUsd > (a.limit ?? Infinity)) {
        failures.push(\`\${a.description} — got $\${result.totalCostUsd}\`);
      }
    } else if (a.kind === "token-ceiling") {
      if (result.totalTokens !== undefined && result.totalTokens > (a.limit ?? Infinity)) {
        failures.push(\`\${a.description} — got \${result.totalTokens}\`);
      }
    } else if (a.kind === "required-tool") {
      if (!calls.some((c) => c.name === a.tool)) failures.push(\`\${a.description} — never called\`);
    } else if (a.kind === "max-successful-side-effects") {
      const n = calls.filter((c) => c.name === a.tool && !c.error).length;
      if (n > (a.limit ?? 1)) failures.push(\`\${a.description} — got \${n}\`);
    }
  }
  return failures;
}

/**
 * TODO: point this at your agent. It receives the mock tool executor and
 * must return the tool calls your agent made (plus totals if you track them).
 * Example:
 *   const calls: ToolCall[] = [];
 *   const tools = async (name: string, args?: unknown) => {
 *     try { const r = await mock(name, args); calls.push({ name, args }); return r; }
 *     catch (e) { calls.push({ name, args, error: String(e) }); throw e; }
 *   };
 *   const finalText = await runMyAgent({ tools, task: "..." });
 *   return { toolCalls: calls, finalText };
 */
export async function runAgentUnderTest(
  _mock: ReturnType<typeof createMockTools>,
): Promise<AgentResult> {
  throw new Error("TODO: wire runAgentUnderTest to your agent (see comment above).");
}

describe("${slug(trace.name)} regression", () => {
  it("does not repeat the recorded failure", async () => {
    const result = await runAgentUnderTest(createMockTools());
    expect(checkRun(result)).toEqual([]);
  });
});
`;
}

/** Generate a pytest (Python) regression test file. */
export function generatePytest(trace: AgentTrace): string {
  const spec = buildRegressionSpec(trace);
  const mocksJson = JSON.stringify(spec.mocks, null, 2);
  const assertionsJson = JSON.stringify(spec.assertions, null, 2);
  return `${header(trace, "#")}
import json

MOCK_TOOLS = json.loads(${JSON.stringify(mocksJson)})

ASSERTIONS = json.loads(${JSON.stringify(assertionsJson)})


def _stable_key(value):
    return json.dumps(value, sort_keys=True, separators=(",", ":"))


def create_mock_tools():
    """Mock tool executor from the recorded table (consumes entries in order)."""
    queues = {}
    for entry in MOCK_TOOLS:
        queues.setdefault((entry["tool"], _stable_key(entry.get("args"))), []).append(entry)

    def call_tool(tool, args=None):
        queue = queues.get((tool, _stable_key(args)))
        if not queue:
            raise AssertionError(
                f"No recorded mock for {tool}({args!r}). Add one or fix the agent's arguments."
            )
        entry = queue.pop(0)
        if entry.get("error"):
            raise RuntimeError(entry["error"])
        return entry.get("result")

    return call_tool


def check_run(result):
    """Pure assertion checker — returns a list of failures (empty = pass).

    result: {"tool_calls": [{"name": str, "args": ..., "error": str | None}],
             "final_text": str, "total_cost_usd": float, "total_tokens": int}
    """
    failures = []
    calls = result.get("tool_calls", [])
    for a in ASSERTIONS:
        kind = a["kind"]
        if kind == "max-identical-calls":
            n = sum(
                1 for c in calls
                if c["name"] == a["tool"] and _stable_key(c.get("args")) == _stable_key(a.get("args"))
            )
            if n > a["limit"]:
                failures.append(f"{a['description']} — got {n}")
        elif kind == "max-tool-calls":
            n = sum(1 for c in calls if c["name"] == a["tool"])
            if n > a["limit"]:
                failures.append(f"{a['description']} — got {n}")
        elif kind == "no-unrecovered-errors":
            for i, c in enumerate(calls):
                if c.get("error") and not any(
                    later["name"] == c["name"] and not later.get("error") for later in calls[i + 1:]
                ):
                    failures.append(f"unrecovered error in {c['name']}: {c['error']}")
        elif kind == "cost-ceiling":
            cost = result.get("total_cost_usd")
            if cost is not None and cost > a["limit"]:
                failures.append(f"{a['description']} — got \${cost}")
        elif kind == "token-ceiling":
            tokens = result.get("total_tokens")
            if tokens is not None and tokens > a["limit"]:
                failures.append(f"{a['description']} — got {tokens}")
        elif kind == "required-tool":
            if not any(c["name"] == a["tool"] for c in calls):
                failures.append(f"{a['description']} — never called")
        elif kind == "max-successful-side-effects":
            n = sum(1 for c in calls if c["name"] == a["tool"] and not c.get("error"))
            if n > a["limit"]:
                failures.append(f"{a['description']} — got {n}")
    return failures


def run_agent_under_test(mock):
    """TODO: point this at your agent. It receives the mock tool executor
    and must return the tool calls your agent made (plus totals if tracked)."""
    raise NotImplementedError("wire run_agent_under_test to your agent")


def test_does_not_repeat_recorded_failure():
    result = run_agent_under_test(create_mock_tools())
    assert check_run(result) == []
`;
}

export function regressionFilename(trace: AgentTrace, framework: "vitest" | "pytest"): string {
  return framework === "vitest"
    ? `${slug(trace.name)}.regression.test.ts`
    : `test_${slug(trace.name).replace(/-/g, "_")}_regression.py`;
}
