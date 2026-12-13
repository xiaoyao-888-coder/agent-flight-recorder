import {
  AgentTrace,
  StepKind,
  TraceFormat,
  TraceOutcome,
  TraceStep,
  estimateCostUsd,
} from "./types";

/**
 * Trace import: auto-detect and normalize four formats into one step model.
 *
 *  1. "blackbox"  — our own simple format (documented in README)
 *  2. "langsmith" — array of LangSmith runs (run_type llm/tool/chain/…)
 *  3. "langfuse"  — a Langfuse trace object with `observations`
 *  4. "otlp"      — OTLP/JSON with OpenTelemetry GenAI semantic conventions
 */

export class TraceParseError extends Error {}

let idCounter = 0;
function nextId(prefix: string): string {
  idCounter += 1;
  return `${prefix}-${Date.now().toString(36)}-${idCounter}`;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function num(v: unknown): number {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string") {
    const n = Number(v);
    if (Number.isFinite(n)) return n;
  }
  return 0;
}

function str(v: unknown): string | undefined {
  return typeof v === "string" && v.length > 0 ? v : undefined;
}

function parseTime(v: unknown): number | undefined {
  if (typeof v === "number" && Number.isFinite(v)) {
    // Heuristic: seconds vs milliseconds vs nanoseconds.
    if (v > 1e17) return Math.floor(v / 1e6);
    if (v > 1e11) return v;
    if (v > 1e9) return v * 1000;
    return undefined;
  }
  if (typeof v === "string") {
    if (/^\d+$/.test(v)) return parseTime(Number(v));
    const t = Date.parse(v);
    return Number.isNaN(t) ? undefined : t;
  }
  return undefined;
}

/** Try to parse a JSON string; return the original value when it is not JSON. */
function maybeJson(v: unknown): unknown {
  if (typeof v !== "string") return v;
  const trimmed = v.trim();
  if (
    (trimmed.startsWith("{") && trimmed.endsWith("}")) ||
    (trimmed.startsWith("[") && trimmed.endsWith("]"))
  ) {
    try {
      return JSON.parse(trimmed);
    } catch {
      return v;
    }
  }
  return v;
}

type RawStep = Omit<TraceStep, "index">;

function finalize(
  name: string,
  format: TraceFormat,
  raw: RawStep[],
  outcomeHint?: TraceOutcome,
): AgentTrace {
  if (raw.length === 0) {
    throw new TraceParseError("That JSON parsed, but it contains no steps we can replay.");
  }
  const sorted = [...raw].sort((a, b) => {
    const ta = a.startedAt ?? Number.MAX_SAFE_INTEGER;
    const tb = b.startedAt ?? Number.MAX_SAFE_INTEGER;
    return ta - tb;
  });
  // Depth from parent links (guarded against cycles).
  const byId = new Map(sorted.map((s) => [s.id, s]));
  const depthOf = (s: RawStep, seen: Set<string>): number => {
    if (!s.parentId || seen.has(s.id)) return 0;
    const parent = byId.get(s.parentId);
    if (!parent) return 0;
    seen.add(s.id);
    return Math.min(6, depthOf(parent, seen) + 1);
  };
  const steps: TraceStep[] = sorted.map((s, i) => ({
    ...s,
    index: i,
    depth: depthOf(s, new Set()),
  }));
  const hasError = steps.some((s) => s.error);
  const last = steps[steps.length - 1];
  const outcome: TraceOutcome =
    outcomeHint ?? (last?.error ? "failed" : hasError ? "unknown" : "success");
  return {
    id: nextId("trace"),
    name,
    sourceFormat: format,
    outcome,
    startedAt: steps.find((s) => s.startedAt)?.startedAt,
    steps,
  };
}

function baseStep(partial: Partial<RawStep> & { name: string; kind: StepKind }): RawStep {
  const inputTokens = partial.inputTokens ?? 0;
  const outputTokens = partial.outputTokens ?? 0;
  const hasCost = partial.costUsd !== undefined && partial.costUsd > 0;
  return {
    id: partial.id ?? nextId("step"),
    kind: partial.kind,
    name: partial.name,
    depth: 0,
    startedAt: partial.startedAt,
    durationMs: Math.max(0, partial.durationMs ?? 0),
    inputTokens,
    outputTokens,
    costUsd: hasCost ? (partial.costUsd as number) : estimateCostUsd(inputTokens, outputTokens),
    costEstimated: !hasCost && inputTokens + outputTokens > 0,
    model: partial.model,
    input: partial.input,
    output: partial.output,
    error: partial.error,
    parentId: partial.parentId,
    dependsOn: partial.dependsOn,
    agent: partial.agent,
    source: partial.source,
  };
}

/* ------------------------------------------------------------------ */
/* 1. Blackbox simple format                                           */
/* ------------------------------------------------------------------ */

const KIND_ALIASES: Record<string, StepKind> = {
  llm: "llm",
  model: "llm",
  generation: "llm",
  chat: "llm",
  tool: "tool",
  function: "tool",
  agent: "agent",
  chain: "chain",
  workflow: "chain",
  retriever: "retriever",
  retrieval: "retriever",
};

function parseBlackbox(data: unknown): AgentTrace | null {
  let name = "Imported trace";
  let outcome: TraceOutcome | undefined;
  let rawSteps: unknown[] | null = null;

  if (Array.isArray(data) && data.length > 0 && data.every((d) => isRecord(d) && ("kind" in d || "type" in d || "tool" in d))) {
    rawSteps = data;
  } else if (isRecord(data) && Array.isArray(data.steps)) {
    rawSteps = data.steps;
    name = str(data.name) ?? str(data.title) ?? name;
    const o = str(data.outcome);
    if (o === "success" || o === "failed") outcome = o;
  }
  if (!rawSteps || rawSteps.length === 0) return null;

  const steps: RawStep[] = [];
  for (const item of rawSteps) {
    if (!isRecord(item)) return null;
    const kindRaw = (str(item.kind) ?? str(item.type) ?? (item.tool ? "tool" : "other")).toLowerCase();
    const kind = KIND_ALIASES[kindRaw] ?? "other";
    const stepName =
      str(item.name) ?? str(item.tool) ?? str(item.model) ?? (kind === "llm" ? "LLM call" : "Step");
    const startedAt = parseTime(item.startedAt ?? item.startTime ?? item.timestamp);
    const endedAt = parseTime(item.endedAt ?? item.endTime);
    steps.push(
      baseStep({
        id: str(item.id),
        kind,
        name: stepName,
        model: str(item.model),
        startedAt,
        durationMs:
          num(item.durationMs) ||
          (startedAt && endedAt ? endedAt - startedAt : num(item.duration) * 1000),
        inputTokens: num(item.inputTokens ?? item.promptTokens),
        outputTokens: num(item.outputTokens ?? item.completionTokens),
        costUsd: item.costUsd !== undefined ? num(item.costUsd) : item.cost !== undefined ? num(item.cost) : undefined,
        input: item.input ?? item.arguments ?? item.args,
        output: item.output ?? item.result,
        error: str(item.error),
        parentId: str(item.parentId),
        dependsOn: Array.isArray(item.dependsOn)
          ? item.dependsOn.filter((d): d is string => typeof d === "string")
          : undefined,
        agent: str(item.agent),
      }),
    );
  }
  return finalize(name, "blackbox", steps, outcome);
}

/* ------------------------------------------------------------------ */
/* 2. LangSmith runs                                                   */
/* ------------------------------------------------------------------ */

function parseLangSmith(data: unknown): AgentTrace | null {
  let runs: unknown[] | null = null;
  if (Array.isArray(data) && data.some((d) => isRecord(d) && "run_type" in d)) runs = data;
  else if (isRecord(data) && Array.isArray(data.runs)) runs = data.runs;
  if (!runs || runs.length === 0) return null;

  const steps: RawStep[] = [];
  let rootName: string | undefined;
  for (const run of runs) {
    if (!isRecord(run) || !("run_type" in run)) continue;
    const runType = String(run.run_type);
    const kind: StepKind =
      runType === "llm"
        ? "llm"
        : runType === "tool"
          ? "tool"
          : runType === "retriever"
            ? "retriever"
            : runType === "chain"
              ? "chain"
              : "other";
    const startedAt = parseTime(run.start_time);
    const endedAt = parseTime(run.end_time);
    const extra = isRecord(run.extra) ? run.extra : undefined;
    const metadata = extra && isRecord(extra.metadata) ? extra.metadata : undefined;
    if (!run.parent_run_id && !rootName) rootName = str(run.name);
    steps.push(
      baseStep({
        id: str(run.id),
        kind,
        name: str(run.name) ?? runType,
        model: metadata ? str(metadata.ls_model_name) : undefined,
        startedAt,
        durationMs: startedAt && endedAt ? endedAt - startedAt : 0,
        inputTokens: num(run.prompt_tokens),
        outputTokens: num(run.completion_tokens),
        costUsd: run.total_cost !== undefined ? num(run.total_cost) : undefined,
        input: run.inputs,
        output: run.outputs,
        error: str(run.error) ?? (run.status === "error" ? "Run failed" : undefined),
        parentId: str(run.parent_run_id) ?? undefined,
        agent:
          (metadata ? str(metadata.agent_name) ?? str(metadata.agent) : undefined) ??
          (runType === "chain" ? str(run.name) : undefined),
      }),
    );
  }
  if (steps.length === 0) return null;
  return finalize(rootName ? `${rootName} (LangSmith)` : "LangSmith trace", "langsmith", steps);
}

/* ------------------------------------------------------------------ */
/* 3. Langfuse trace                                                   */
/* ------------------------------------------------------------------ */

function parseLangfuse(data: unknown): AgentTrace | null {
  if (!isRecord(data) || !Array.isArray(data.observations)) return null;
  const steps: RawStep[] = [];
  for (const obs of data.observations) {
    if (!isRecord(obs)) continue;
    const type = String(obs.type ?? "SPAN").toUpperCase();
    const kind: StepKind =
      type === "GENERATION" ? "llm" : type === "EVENT" ? "other" : "chain";
    const startedAt = parseTime(obs.startTime);
    const endedAt = parseTime(obs.endTime);
    const usage = isRecord(obs.usage) ? obs.usage : undefined;
    const usageDetails = isRecord(obs.usageDetails) ? obs.usageDetails : undefined;
    const costDetails = isRecord(obs.costDetails) ? obs.costDetails : undefined;
    const inputTokens = num(usage?.input ?? usageDetails?.input);
    const outputTokens = num(usage?.output ?? usageDetails?.output);
    const cost =
      obs.calculatedTotalCost !== undefined
        ? num(obs.calculatedTotalCost)
        : costDetails?.total !== undefined
          ? num(costDetails.total)
          : undefined;
    steps.push(
      baseStep({
        id: str(obs.id),
        kind,
        name: str(obs.name) ?? type.toLowerCase(),
        model: str(obs.model),
        startedAt,
        durationMs: startedAt && endedAt ? endedAt - startedAt : 0,
        inputTokens,
        outputTokens,
        costUsd: cost,
        input: maybeJson(obs.input),
        output: maybeJson(obs.output),
        error:
          obs.level === "ERROR"
            ? str(obs.statusMessage) ?? "Observation error"
            : undefined,
        parentId: str(obs.parentObservationId) ?? undefined,
        agent: isRecord(obs.metadata)
          ? str(obs.metadata.agent_name) ?? str(obs.metadata.agent)
          : undefined,
      }),
    );
  }
  if (steps.length === 0) return null;
  const name = str(data.name) ?? "Langfuse trace";
  return finalize(`${name} (Langfuse)`, "langfuse", steps);
}

/* ------------------------------------------------------------------ */
/* 4. OTLP/JSON + OpenTelemetry GenAI conventions                      */
/* ------------------------------------------------------------------ */

function otlpAttributes(span: Record<string, unknown>): Map<string, unknown> {
  const map = new Map<string, unknown>();
  const attrs = span.attributes;
  if (Array.isArray(attrs)) {
    for (const attr of attrs) {
      if (!isRecord(attr) || typeof attr.key !== "string") continue;
      const value = isRecord(attr.value) ? attr.value : {};
      const raw =
        value.stringValue ??
        value.intValue ??
        value.doubleValue ??
        value.boolValue ??
        (isRecord(value.arrayValue) && Array.isArray(value.arrayValue.values)
          ? value.arrayValue.values.map((v) =>
              isRecord(v) ? (v.stringValue ?? v.intValue ?? v.doubleValue) : v,
            )
          : undefined);
      map.set(attr.key, raw);
    }
  } else if (isRecord(attrs)) {
    for (const [k, v] of Object.entries(attrs)) map.set(k, v);
  }
  return map;
}

function parseOtlp(data: unknown): AgentTrace | null {
  if (!isRecord(data) || !Array.isArray(data.resourceSpans)) return null;
  const steps: RawStep[] = [];
  let agentName: string | undefined;

  for (const resource of data.resourceSpans) {
    if (!isRecord(resource) || !Array.isArray(resource.scopeSpans)) continue;
    for (const scope of resource.scopeSpans) {
      if (!isRecord(scope) || !Array.isArray(scope.spans)) continue;
      for (const span of scope.spans) {
        if (!isRecord(span)) continue;
        const attrs = otlpAttributes(span);
        const operation = str(attrs.get("gen_ai.operation.name"));
        const spanName = str(span.name) ?? "span";
        let kind: StepKind = "other";
        if (operation === "execute_tool" || spanName.startsWith("execute_tool")) kind = "tool";
        else if (operation === "invoke_agent" || operation === "invoke_workflow") kind = "agent";
        else if (
          operation === "chat" ||
          operation === "text_completion" ||
          operation === "generate_content" ||
          operation === "embeddings"
        )
          kind = "llm";
        else if (attrs.has("gen_ai.tool.name")) kind = "tool";
        else if (attrs.has("gen_ai.request.model") || attrs.has("gen_ai.response.model"))
          kind = "llm";

        const toolName = str(attrs.get("gen_ai.tool.name"));
        const model =
          str(attrs.get("gen_ai.response.model")) ?? str(attrs.get("gen_ai.request.model"));
        if (kind === "agent" && !agentName) {
          agentName = str(attrs.get("gen_ai.agent.name")) ?? spanName;
        }
        const startedAt = parseTime(span.startTimeUnixNano);
        const endedAt = parseTime(span.endTimeUnixNano);
        const status = isRecord(span.status) ? span.status : undefined;
        const statusCode = status?.code;
        const isError = statusCode === 2 || statusCode === "STATUS_CODE_ERROR";
        let error: string | undefined;
        if (isError) error = str(status?.message) ?? "Span status: ERROR";
        if (!error && Array.isArray(span.events)) {
          for (const ev of span.events) {
            if (isRecord(ev) && ev.name === "exception") {
              const evAttrs = otlpAttributes(ev);
              error =
                str(evAttrs.get("exception.message")) ??
                str(evAttrs.get("exception.type")) ??
                "Exception";
            }
          }
        }
        steps.push(
          baseStep({
            id: str(span.spanId),
            kind,
            name: kind === "tool" && toolName ? toolName : spanName,
            model,
            startedAt,
            durationMs: startedAt && endedAt ? endedAt - startedAt : 0,
            inputTokens: num(
              attrs.get("gen_ai.usage.input_tokens") ?? attrs.get("gen_ai.usage.prompt_tokens"),
            ),
            outputTokens: num(
              attrs.get("gen_ai.usage.output_tokens") ??
                attrs.get("gen_ai.usage.completion_tokens"),
            ),
            input: maybeJson(
              attrs.get("gen_ai.tool.call.arguments") ?? attrs.get("gen_ai.input.messages"),
            ),
            output: maybeJson(
              attrs.get("gen_ai.tool.call.result") ?? attrs.get("gen_ai.output.messages"),
            ),
            error,
            parentId: str(span.parentSpanId) || undefined,
            agent: str(attrs.get("gen_ai.agent.name")),
          }),
        );
      }
    }
  }
  if (steps.length === 0) return null;
  return finalize(agentName ? `${agentName} (OTLP)` : "OTLP trace", "otlp", steps);
}

/* ------------------------------------------------------------------ */
/* Entry point                                                         */
/* ------------------------------------------------------------------ */

export const SUPPORTED_FORMATS: { id: TraceFormat; label: string; hint: string }[] = [
  { id: "blackbox", label: "Blackbox format", hint: "{ name, steps: [{ kind, name, input, output, … }] }" },
  { id: "langsmith", label: "LangSmith", hint: "array of runs with run_type" },
  { id: "langfuse", label: "Langfuse", hint: "trace object with observations" },
  { id: "otlp", label: "OTLP / OpenTelemetry GenAI", hint: "resourceSpans with gen_ai.* attributes" },
];

/** Parse pasted/uploaded JSON text into a normalized trace. Throws TraceParseError. */
export function parseTraceJson(text: string): AgentTrace {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new TraceParseError(
      "That is not valid JSON. Paste a complete trace export — Blackbox format, a LangSmith runs array, a Langfuse trace, or OTLP/JSON.",
    );
  }
  return parseTraceData(data);
}

export function parseTraceData(data: unknown): AgentTrace {
  const trace =
    parseOtlp(data) ?? parseLangfuse(data) ?? parseLangSmith(data) ?? parseBlackbox(data);
  if (!trace) {
    throw new TraceParseError(
      "We could not recognize that trace format. Supported: Blackbox format ({ steps: [...] }), LangSmith runs array, Langfuse trace with observations, and OTLP/JSON with gen_ai.* span attributes.",
    );
  }
  return trace;
}

/** A small valid Blackbox-format example, used by the import helper. */
export const EXAMPLE_TRACE_JSON = JSON.stringify(
  {
    name: "weather-agent (example)",
    outcome: "failed",
    steps: [
      {
        kind: "llm",
        name: "gpt-5-mini",
        model: "gpt-5-mini",
        durationMs: 1400,
        inputTokens: 820,
        outputTokens: 96,
        input: [{ role: "user", content: "Will it rain in Berlin tomorrow?" }],
        output: { tool_call: "get_weather", arguments: { city: "Berlin", day: "tomorrow" } },
      },
      {
        kind: "tool",
        name: "get_weather",
        durationMs: 640,
        input: { city: "Berlin", day: "tomorrow" },
        output: { error: "unknown city code" },
        error: "unknown city code",
      },
      {
        kind: "tool",
        name: "get_weather",
        durationMs: 610,
        input: { city: "Berlin", day: "tomorrow" },
        output: { error: "unknown city code" },
        error: "unknown city code",
      },
      {
        kind: "tool",
        name: "get_weather",
        durationMs: 655,
        input: { city: "Berlin", day: "tomorrow" },
        output: { error: "unknown city code" },
        error: "unknown city code",
      },
    ],
  },
  null,
  2,
);
