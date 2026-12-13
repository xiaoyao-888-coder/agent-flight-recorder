import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { SAMPLE_TRACES } from "@/lib/samples";
import {
  buildRegressionSpec,
  generatePytest,
  generateVitest,
  regressionFilename,
} from "@/lib/regression";

const refund = SAMPLE_TRACES[0];
const research = SAMPLE_TRACES[1];
const coding = SAMPLE_TRACES[2];

describe("regression spec derivation", () => {
  it("turns the refund loop into strict assertions", () => {
    const spec = buildRegressionSpec(refund);
    const identical = spec.assertions.find((a) => a.kind === "max-identical-calls");
    expect(identical?.tool).toBe("issue_refund");
    expect(identical?.limit).toBe(1);
    expect(spec.assertions.some((a) => a.kind === "max-tool-calls" && a.tool === "issue_refund")).toBe(true);
    expect(spec.assertions.some((a) => a.kind === "no-unrecovered-errors")).toBe(true);
    // Required: tools that succeeded before the failure; not the escalation detour.
    const required = spec.assertions.filter((a) => a.kind === "required-tool").map((a) => a.tool);
    expect(required).toContain("lookup_order");
    expect(required).toContain("check_refund_policy");
    expect(required).not.toContain("escalate_to_human");
    // Side effect at most once.
    expect(
      spec.assertions.some(
        (a) => a.kind === "max-successful-side-effects" && a.tool === "issue_refund" && a.limit === 1,
      ),
    ).toBe(true);
    // Mock table preserves call order and errors.
    expect(spec.mocks.filter((m) => m.tool === "issue_refund")).toHaveLength(5);
    expect(spec.mocks.find((m) => m.tool === "issue_refund")?.error).toContain("photo_evidence_url");
  });

  it("sets ceilings below the recorded cost for the blowup trace", () => {
    const spec = buildRegressionSpec(research);
    const cost = spec.assertions.find((a) => a.kind === "cost-ceiling");
    expect(cost?.limit).toBeLessThan(3.87);
    expect(spec.assertions.some((a) => a.kind === "token-ceiling")).toBe(true);
  });

  it("keeps healthy traces permissive", () => {
    const spec = buildRegressionSpec(coding);
    expect(spec.assertions.some((a) => a.kind === "max-tool-calls")).toBe(false);
    expect(regressionFilename(coding, "vitest")).toBe("coding-agent.regression.test.ts");
    expect(regressionFilename(coding, "pytest")).toBe("test_coding_agent_regression.py");
  });
});

describe("generated test files actually run", () => {
  it("generated Vitest file passes against a fixed stub agent and fails on the loop", () => {
    const dir = join(process.cwd(), "tests", ".generated-tmp");
    mkdirSync(dir, { recursive: true });
    try {
      const code = generateVitest(refund).replace(
        'throw new Error("TODO: wire runAgentUnderTest to your agent (see comment above).");',
        `const calls: ToolCall[] = [];
         const record = async (name: string, args?: unknown) => {
           try { const r = await _mock(name, args); calls.push({ name, args }); return r; }
           catch (e) { calls.push({ name, args, error: e instanceof Error ? e.message : String(e) }); throw e; }
         };
         await record("lookup_order", { order_id: "84117" });
         await record("check_refund_policy", { order_id: "84117", reason: "damaged" });
         // Fixed agent: asks for the photo instead of retrying the refund.
         return { toolCalls: calls, finalText: "Please upload a photo of the damage.", totalCostUsd: 0.01, totalTokens: 5000 };`,
      );
      const file = join(dir, "refund.regression.test.ts");
      writeFileSync(file, code);
      const out = execFileSync(
        join(process.cwd(), "node_modules", ".bin", "vitest"),
        ["run", file, "--root", process.cwd()],
        { encoding: "utf8", timeout: 90_000 },
      );
      expect(out).toMatch(/1 passed/);

      // The recorded (looping) behavior must fail the same checker.
      const loopCode = generateVitest(refund).replace(
        'throw new Error("TODO: wire runAgentUnderTest to your agent (see comment above).");',
        `const calls: ToolCall[] = Array.from({ length: 5 }, () => ({
           name: "issue_refund",
           args: { order_id: "84117", amount_usd: 129.0, reason: "damaged" },
           error: "VALIDATION_FAILED",
         }));
         return { toolCalls: calls };`,
      );
      writeFileSync(file, loopCode);
      expect(() =>
        execFileSync(
          join(process.cwd(), "node_modules", ".bin", "vitest"),
          ["run", file, "--root", process.cwd()],
          { encoding: "utf8", timeout: 90_000, stdio: "pipe" },
        ),
      ).toThrow();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 180_000);

  it("generated pytest file compiles and its checker works", () => {
    const dir = join(process.cwd(), "tests", ".generated-tmp");
    mkdirSync(dir, { recursive: true });
    try {
      const file = join(dir, "test_refund_regression.py");
      writeFileSync(file, generatePytest(refund));
      execFileSync("python3", ["-m", "py_compile", file], { encoding: "utf8", timeout: 30_000 });
      const probe = `
import importlib.util, json
spec = importlib.util.spec_from_file_location("gen", ${JSON.stringify(file)})
mod = importlib.util.module_from_spec(spec); spec.loader.exec_module(mod)
fixed = {"tool_calls": [
  {"name": "lookup_order", "args": {"order_id": "84117"}},
  {"name": "check_refund_policy", "args": {"order_id": "84117", "reason": "damaged"}},
], "total_cost_usd": 0.01, "total_tokens": 5000}
looping = {"tool_calls": [
  {"name": "issue_refund", "args": {"order_id": "84117", "amount_usd": 129.0, "reason": "damaged"}, "error": "VALIDATION_FAILED"}
] * 5}
mock = mod.create_mock_tools()
assert mock("lookup_order", {"order_id": "84117"})["status"] == "delivered"
print(json.dumps({"fixed": mod.check_run(fixed), "looping": len(mod.check_run(looping))}))
`;
      const out = execFileSync("python3", ["-c", probe], { encoding: "utf8", timeout: 30_000 });
      const parsed = JSON.parse(out.trim().split("\n").pop() ?? "{}");
      expect(parsed.fixed).toEqual([]);
      expect(parsed.looping).toBeGreaterThan(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);
});
