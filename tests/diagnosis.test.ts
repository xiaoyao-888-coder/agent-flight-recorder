import { describe, expect, it } from "vitest";
import {
  buildDiagnosisPrompt,
  diagnosisCostUsd,
  parseDiagnosisResponse,
} from "@/lib/diagnosis";
import { analyzeTrace } from "@/lib/findings";
import { SAMPLE_TRACES } from "@/lib/samples";
import type { AgentTrace } from "@/lib/types";

describe("buildDiagnosisPrompt", () => {
  it("renders 1-based steps, totals and findings for a sample", () => {
    const trace = SAMPLE_TRACES[0];
    const prompt = buildDiagnosisPrompt(trace, analyzeTrace(trace));
    expect(prompt).toContain(trace.name);
    expect(prompt).toContain("#1 [");
    expect(prompt).toContain(`#${trace.steps.length} [`);
    expect(prompt).toContain("Rule-based findings");
    expect(prompt).toContain("issue_refund");
  });

  it("caps prompt size and truncates long values", () => {
    const trace: AgentTrace = {
      id: "big",
      name: "big-agent",
      sourceFormat: "blackbox",
      outcome: "failed",
      steps: Array.from({ length: 300 }, (_, i) => ({
        id: `s${i}`,
        index: i,
        kind: "tool" as const,
        name: "fetch",
        depth: 0,
        durationMs: 10,
        inputTokens: 0,
        outputTokens: 0,
        costUsd: 0,
        costEstimated: false,
        input: { blob: "x".repeat(5000) },
        output: "y".repeat(5000),
      })),
    };
    const prompt = buildDiagnosisPrompt(trace, []);
    expect(prompt.length).toBeLessThanOrEqual(24_100);
    expect(prompt).toContain("more steps omitted");
    expect(prompt).not.toContain("x".repeat(300));
  });
});

describe("parseDiagnosisResponse", () => {
  const valid = JSON.stringify({
    root_cause: "The agent could not see the refund error.",
    evidence: [
      { step: 4, claim: "first refund attempt failed" },
      { step: 6, claim: "identical retry" },
    ],
    suggested_fix: "Return the error to the model and cap retries at 2.",
    confidence: 0.85,
  });

  it("parses a clean JSON reply", () => {
    const d = parseDiagnosisResponse(valid, 17);
    expect(d?.rootCause).toContain("could not see");
    expect(d?.evidence).toHaveLength(2);
    expect(d?.confidence).toBe(0.85);
  });

  it("tolerates markdown fences and surrounding prose", () => {
    const d = parseDiagnosisResponse("Here is my diagnosis:\n```json\n" + valid + "\n```", 17);
    expect(d?.evidence[0].step).toBe(4);
  });

  it("drops evidence for steps that do not exist and clamps confidence", () => {
    const d = parseDiagnosisResponse(
      JSON.stringify({
        root_cause: "x",
        evidence: [
          { step: 999, claim: "invented" },
          { step: 2, claim: "real" },
        ],
        suggested_fix: "y",
        confidence: 7,
      }),
      10,
    );
    expect(d?.evidence).toEqual([{ step: 2, claim: "real" }]);
    expect(d?.confidence).toBe(1);
  });

  it("returns null for garbage, missing fields, or no valid evidence", () => {
    expect(parseDiagnosisResponse("no json here", 10)).toBeNull();
    expect(parseDiagnosisResponse('{"root_cause":"x"}', 10)).toBeNull();
    expect(
      parseDiagnosisResponse(
        JSON.stringify({
          root_cause: "x",
          evidence: [{ step: 99, claim: "invented" }],
          suggested_fix: "y",
          confidence: 0.5,
        }),
        10,
      ),
    ).toBeNull();
  });
});

describe("diagnosisCostUsd", () => {
  it("uses Nova Lite list prices", () => {
    // 1M in + 1M out = $0.06 + $0.24
    expect(diagnosisCostUsd(1_000_000, 1_000_000)).toBeCloseTo(0.3);
    // Typical call: 2k in, 400 out ≈ $0.00022
    expect(diagnosisCostUsd(2000, 400)).toBeCloseTo(0.000216, 6);
  });
});
