import { describe, expect, it } from "vitest";
import { analyzeTrace } from "@/lib/findings";
import { parseTraceData } from "@/lib/parsers";
import { SAMPLE_TRACES } from "@/lib/samples";
import { firstDivergence, alignedToolSteps } from "@/lib/diff";
import { buildMarkdownReport } from "@/lib/report";

function kinds(traceId: string) {
  const trace = SAMPLE_TRACES.find((t) => t.id === traceId)!;
  return analyzeTrace(trace);
}

describe("sample traces", () => {
  it("refund loop sample flags the loop and the unrecovered error", () => {
    const findings = kinds("sample-refund-loop");
    const loop = findings.find((f) => f.kind === "loop");
    expect(loop).toBeDefined();
    expect(loop!.severity).toBe("high");
    expect(loop!.title).toContain("issue_refund");
    expect(loop!.stepIndices).toHaveLength(5);
    expect(findings.some((f) => f.kind === "unrecovered-error")).toBe(true);
  });

  it("research sample flags cost spike, context growth, and the slow fetch", () => {
    const findings = kinds("sample-research-blowup");
    expect(findings.some((f) => f.kind === "cost-spike" && f.severity === "high")).toBe(true);
    expect(findings.some((f) => f.kind === "context-growth")).toBe(true);
    expect(findings.some((f) => f.kind === "long-step")).toBe(true);
    expect(findings.some((f) => f.kind === "loop")).toBe(false);
  });

  it("healthy coding sample produces no findings", () => {
    expect(kinds("sample-coding-recovery")).toEqual([]);
  });
});

describe("detectors", () => {
  it("detects similar-argument loops at 4+ calls", () => {
    const trace = parseTraceData({
      name: "pager",
      steps: [1, 2, 3, 4].map((page) => ({
        kind: "tool", name: "search", durationMs: 400,
        input: { query: "batteries", page }, output: { hits: [] },
      })),
    });
    const findings = analyzeTrace(trace);
    expect(findings.some((f) => f.kind === "loop" && f.severity === "medium")).toBe(true);
  });

  it("does not flag an error that later recovers", () => {
    const trace = parseTraceData({
      name: "recovering",
      steps: [
        { kind: "tool", name: "fetch", durationMs: 500, input: { url: "a" }, error: "timeout" },
        { kind: "tool", name: "fetch", durationMs: 600, input: { url: "a" }, output: { ok: true } },
      ],
    });
    expect(analyzeTrace(trace).some((f) => f.kind === "unrecovered-error")).toBe(false);
  });

  it("flags a single step over 40% of total cost", () => {
    const trace = parseTraceData({
      name: "spiky",
      steps: [
        { kind: "llm", name: "m", durationMs: 1000, inputTokens: 1000, outputTokens: 100, costUsd: 0.05 },
        { kind: "llm", name: "m", durationMs: 1000, inputTokens: 1000, outputTokens: 100, costUsd: 0.05 },
        { kind: "llm", name: "m", durationMs: 9000, inputTokens: 90000, outputTokens: 4000, costUsd: 0.9 },
      ],
    });
    const spike = analyzeTrace(trace).find((f) => f.kind === "cost-spike");
    expect(spike).toBeDefined();
    expect(spike!.stepIndices).toEqual([2]);
  });

  it("flags monotonic context growth to large values", () => {
    const trace = parseTraceData({
      name: "balloon",
      steps: [2000, 20000, 60000, 130000].map((inputTokens) => ({
        kind: "llm", name: "m", durationMs: 2000, inputTokens, outputTokens: 500,
      })),
    });
    expect(analyzeTrace(trace).some((f) => f.kind === "context-growth")).toBe(true);
  });
});

describe("diff", () => {
  it("finds the first divergence in tool sequence", () => {
    const a = parseTraceData({
      name: "a",
      steps: [
        { kind: "tool", name: "search", input: {}, output: {} },
        { kind: "tool", name: "fetch", input: {}, output: {} },
        { kind: "tool", name: "summarize", input: {}, output: {} },
      ],
    });
    const b = parseTraceData({
      name: "b",
      steps: [
        { kind: "tool", name: "search", input: {}, output: {} },
        { kind: "tool", name: "fetch", input: {}, output: {} },
        { kind: "tool", name: "translate", input: {}, output: {} },
      ],
    });
    const div = firstDivergence(a, b);
    expect(div).not.toBeNull();
    expect(div!.position).toBe(2);
    expect(div!.a!.name).toBe("summarize");
    expect(div!.b!.name).toBe("translate");
    const { aAligned, bAligned } = alignedToolSteps(a, b);
    expect(aAligned.size).toBe(2);
    expect(bAligned.size).toBe(2);
  });

  it("returns null divergence for identical tool sequences", () => {
    const a = SAMPLE_TRACES[2];
    expect(firstDivergence(a, a)).toBeNull();
  });
});

describe("report", () => {
  it("builds a markdown report with findings and steps", () => {
    const trace = SAMPLE_TRACES[0];
    const md = buildMarkdownReport(trace, analyzeTrace(trace));
    expect(md).toContain("# Blackbox diagnosis — support-refund-agent");
    expect(md).toContain("Loop: issue_refund");
    expect(md).toContain("| # | Kind | Name |");
  });

  it("reports the no-findings state for a healthy run", () => {
    const trace = SAMPLE_TRACES[2];
    const md = buildMarkdownReport(trace, analyzeTrace(trace));
    expect(md).toContain("No findings");
  });
});
