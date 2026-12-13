import { describe, expect, it } from "vitest";
import { parseTraceData, parseTraceJson, TraceParseError, EXAMPLE_TRACE_JSON } from "@/lib/parsers";
import { traceTotals } from "@/lib/types";

describe("blackbox format", () => {
  it("parses the documented simple format", () => {
    const trace = parseTraceData({
      name: "my-agent",
      outcome: "success",
      steps: [
        { kind: "llm", name: "gpt-5-mini", durationMs: 900, inputTokens: 500, outputTokens: 60, output: "hi" },
        { kind: "tool", name: "search", durationMs: 300, input: { q: "x" }, output: { hits: 3 } },
      ],
    });
    expect(trace.sourceFormat).toBe("blackbox");
    expect(trace.name).toBe("my-agent");
    expect(trace.outcome).toBe("success");
    expect(trace.steps).toHaveLength(2);
    expect(trace.steps[1].kind).toBe("tool");
    // Cost estimated from tokens when absent.
    expect(trace.steps[0].costUsd).toBeGreaterThan(0);
    expect(trace.steps[0].costEstimated).toBe(true);
  });

  it("parses the built-in example JSON", () => {
    const trace = parseTraceJson(EXAMPLE_TRACE_JSON);
    expect(trace.steps).toHaveLength(4);
    expect(trace.outcome).toBe("failed");
  });

  it("accepts a bare steps array with type aliases", () => {
    const trace = parseTraceData([
      { type: "generation", name: "model-a", inputTokens: 10, outputTokens: 5 },
      { type: "function", tool: "lookup", input: {}, output: {} },
    ]);
    expect(trace.steps[0].kind).toBe("llm");
    expect(trace.steps[1].kind).toBe("tool");
    expect(trace.steps[1].name).toBe("lookup");
  });
});

describe("langsmith format", () => {
  const runs = [
    {
      id: "root-1", name: "AgentExecutor", run_type: "chain",
      start_time: "2026-12-01T10:00:00Z", end_time: "2026-12-01T10:00:09Z",
      inputs: { input: "refund please" }, outputs: { output: "done" },
      parent_run_id: null, status: "success",
    },
    {
      id: "llm-1", name: "ChatOpenAI", run_type: "llm",
      start_time: "2026-12-01T10:00:01Z", end_time: "2026-12-01T10:00:03Z",
      inputs: { messages: [] }, outputs: { generations: [] },
      prompt_tokens: 1200, completion_tokens: 90, total_tokens: 1290, total_cost: 0.008,
      parent_run_id: "root-1", status: "success",
      extra: { metadata: { ls_model_name: "gpt-5-mini" } },
    },
    {
      id: "tool-1", name: "issue_refund", run_type: "tool",
      start_time: "2026-12-01T10:00:04Z", end_time: "2026-12-01T10:00:05Z",
      inputs: { order_id: "1" }, outputs: {},
      parent_run_id: "root-1", status: "error", error: "validation failed",
    },
  ];

  it("normalizes runs with tokens, cost, errors, and depth", () => {
    const trace = parseTraceData(runs);
    expect(trace.sourceFormat).toBe("langsmith");
    expect(trace.name).toContain("AgentExecutor");
    expect(trace.steps).toHaveLength(3);
    const llm = trace.steps.find((s) => s.kind === "llm")!;
    expect(llm.inputTokens).toBe(1200);
    expect(llm.outputTokens).toBe(90);
    expect(llm.costUsd).toBeCloseTo(0.008);
    expect(llm.costEstimated).toBe(false);
    expect(llm.model).toBe("gpt-5-mini");
    expect(llm.depth).toBe(1);
    expect(llm.durationMs).toBe(2000);
    const tool = trace.steps.find((s) => s.kind === "tool")!;
    expect(tool.error).toBe("validation failed");
  });
});

describe("langfuse format", () => {
  const traceJson = {
    id: "trace-1",
    name: "support-agent",
    observations: [
      {
        id: "obs-1", type: "GENERATION", name: "gpt-5-mini", model: "gpt-5-mini",
        startTime: "2026-12-01T10:00:00Z", endTime: "2026-12-01T10:00:02Z",
        input: [{ role: "user", content: "hi" }], output: "hello",
        usage: { input: 800, output: 120, total: 920 },
        calculatedTotalCost: 0.006,
        parentObservationId: null,
      },
      {
        id: "obs-2", type: "SPAN", name: "lookup_order",
        startTime: "2026-12-01T10:00:03Z", endTime: "2026-12-01T10:00:03.500Z",
        input: { order_id: "9" }, output: null,
        level: "ERROR", statusMessage: "order not found",
        parentObservationId: "obs-1",
      },
    ],
  };

  it("normalizes observations", () => {
    const trace = parseTraceData(traceJson);
    expect(trace.sourceFormat).toBe("langfuse");
    expect(trace.steps).toHaveLength(2);
    expect(trace.steps[0].kind).toBe("llm");
    expect(trace.steps[0].inputTokens).toBe(800);
    expect(trace.steps[0].costUsd).toBeCloseTo(0.006);
    expect(trace.steps[1].error).toBe("order not found");
    expect(trace.steps[1].depth).toBe(1);
    expect(trace.steps[1].durationMs).toBe(500);
  });
});

describe("otlp format", () => {
  const otlp = {
    resourceSpans: [
      {
        resource: { attributes: [] },
        scopeSpans: [
          {
            scope: { name: "agent-lib" },
            spans: [
              {
                traceId: "t1", spanId: "root", parentSpanId: "",
                name: "invoke_agent support",
                startTimeUnixNano: "1764583200000000000",
                endTimeUnixNano: "1764583209000000000",
                attributes: [
                  { key: "gen_ai.operation.name", value: { stringValue: "invoke_agent" } },
                  { key: "gen_ai.agent.name", value: { stringValue: "support" } },
                  { key: "gen_ai.usage.input_tokens", value: { intValue: "3000" } },
                  { key: "gen_ai.usage.output_tokens", value: { intValue: "240" } },
                ],
                status: { code: 1 },
              },
              {
                traceId: "t1", spanId: "chat-1", parentSpanId: "root",
                name: "chat gpt-5-mini",
                startTimeUnixNano: "1764583201000000000",
                endTimeUnixNano: "1764583203000000000",
                attributes: [
                  { key: "gen_ai.operation.name", value: { stringValue: "chat" } },
                  { key: "gen_ai.request.model", value: { stringValue: "gpt-5-mini" } },
                  { key: "gen_ai.usage.input_tokens", value: { intValue: "1500" } },
                  { key: "gen_ai.usage.output_tokens", value: { intValue: "90" } },
                ],
                status: { code: 1 },
              },
              {
                traceId: "t1", spanId: "tool-1", parentSpanId: "root",
                name: "execute_tool issue_refund",
                startTimeUnixNano: "1764583204000000000",
                endTimeUnixNano: "1764583204700000000",
                attributes: [
                  { key: "gen_ai.operation.name", value: { stringValue: "execute_tool" } },
                  { key: "gen_ai.tool.name", value: { stringValue: "issue_refund" } },
                  { key: "gen_ai.tool.call.arguments", value: { stringValue: '{"order_id":"84117"}' } },
                  { key: "gen_ai.tool.call.result", value: { stringValue: '{"error":"photo required"}' } },
                ],
                status: { code: 2, message: "photo_evidence_url is required" },
              },
            ],
          },
        ],
      },
    ],
  };

  it("normalizes GenAI spans", () => {
    const trace = parseTraceData(otlp);
    expect(trace.sourceFormat).toBe("otlp");
    expect(trace.name).toContain("support");
    expect(trace.steps).toHaveLength(3);
    const kinds = trace.steps.map((s) => s.kind);
    expect(kinds).toEqual(["agent", "llm", "tool"]);
    const tool = trace.steps[2];
    expect(tool.name).toBe("issue_refund");
    expect(tool.input).toEqual({ order_id: "84117" });
    expect(tool.error).toBe("photo_evidence_url is required");
    expect(tool.durationMs).toBe(700);
    expect(tool.depth).toBe(1);
    const totals = traceTotals(trace);
    expect(totals.inputTokens).toBe(4500);
    expect(totals.errors).toBe(1);
  });
});

describe("error handling", () => {
  it("rejects invalid JSON with a friendly message", () => {
    expect(() => parseTraceJson("{not json")).toThrow(TraceParseError);
    expect(() => parseTraceJson("{not json")).toThrow(/not valid JSON/);
  });

  it("rejects unrecognized JSON shapes", () => {
    expect(() => parseTraceData({ hello: "world" })).toThrow(TraceParseError);
    expect(() => parseTraceData(42)).toThrow(TraceParseError);
    expect(() => parseTraceData({ steps: [] })).toThrow(TraceParseError);
  });
});
