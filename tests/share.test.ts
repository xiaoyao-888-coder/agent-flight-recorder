import { describe, expect, it } from "vitest";
import { generateShareToken, isValidShareToken, sharePath } from "@/lib/share";
import { rowToTrace, traceToRow, type RunRow } from "@/lib/backend";
import { SAMPLE_TRACES } from "@/lib/samples";

describe("share tokens", () => {
  it("generates 32-char base64url tokens that validate", () => {
    for (let i = 0; i < 50; i++) {
      const token = generateShareToken();
      expect(token).toHaveLength(32);
      expect(isValidShareToken(token)).toBe(true);
    }
  });

  it("generates unique tokens", () => {
    const seen = new Set(Array.from({ length: 200 }, () => generateShareToken()));
    expect(seen.size).toBe(200);
  });

  it("rejects malformed tokens before any lookup", () => {
    for (const bad of [
      "",
      "short",
      "a".repeat(31),
      "a".repeat(65),
      "has spaces in it padding padding!!",
      "slash/inside/token/padding/padding",
      "plus+inside+token+padding+padding+",
      "../../etc/passwd-padding-padding",
      null,
      undefined,
      42,
      {},
    ]) {
      expect(isValidShareToken(bad)).toBe(false);
    }
  });

  it("builds the public path", () => {
    expect(sharePath("a".repeat(32))).toBe(`/s/${"a".repeat(32)}`);
  });
});

describe("saved run mapping", () => {
  const sample = SAMPLE_TRACES[0];

  it("traceToRow carries title, format, trace, findings and summary", () => {
    const row = traceToRow(sample);
    expect(row.title).toBe(sample.name);
    expect(row.source_format).toBe(sample.sourceFormat);
    expect(row.trace.steps).toHaveLength(sample.steps.length);
    expect(row.findings.length).toBeGreaterThan(0);
    expect(row.summary.steps).toBe(sample.steps.length);
    expect(row.summary.outcome).toBe(sample.outcome);
  });

  it("rowToTrace restores the trace with its saved id", () => {
    const row: RunRow = {
      id: "11111111-2222-3333-4444-555555555555",
      title: sample.name,
      source_format: sample.sourceFormat,
      trace: sample,
      findings: [],
      summary: {},
      created_at: "2026-12-13T00:00:00Z",
    };
    const trace = rowToTrace(row);
    expect(trace.savedId).toBe(row.id);
    expect(trace.id).toBe(`saved-${row.id}`);
    expect(trace.steps).toHaveLength(sample.steps.length);
    expect(trace.isSample).toBe(false);
  });
});
