import { describe, expect, it } from "vitest";
import { SAMPLE_TRACES } from "@/lib/samples";
import {
  MockToolExecutor,
  extractTask,
  inferTools,
  runFork,
  type ForkModel,
  type ForkModelTurn,
} from "@/lib/fork";
import { firstDivergence } from "@/lib/diff";
import { analyzeTrace } from "@/lib/findings";

const refund = SAMPLE_TRACES[0];
const refundStep = refund.steps.findIndex(
  (s) => s.kind === "tool" && s.name === "issue_refund",
);

/** Scripted model: plays back turns in order, records what it was shown. */
function fakeModel(turns: ForkModelTurn[]) {
  const seen: string[] = [];
  let i = 0;
  const model: ForkModel = {
    async next({ system, messages, tools }) {
      seen.push(system);
      seen.push(messages.map((m) => `${m.role}:${m.content}`).join("\n"));
      seen.push(tools.map((t) => t.name).join(","));
      const turn = turns[Math.min(i, turns.length - 1)];
      i += 1;
      return turn;
    },
  };
  return { model, seen, calls: () => i };
}

describe("tool inference + mock executor", () => {
  it("infers schemas from recorded arguments", () => {
    const tools = inferTools(refund);
    const issue = tools.find((t) => t.name === "issue_refund")!;
    expect(issue.recordedCalls).toBe(5);
    const schema = issue.inputSchema as {
      properties: Record<string, { type: string }>;
      required?: string[];
    };
    expect(schema.properties.order_id.type).toBe("string");
    expect(schema.properties.amount_usd.type).toBe("number");
    expect(schema.required).toContain("order_id");
  });

  it("replays exact matches in order, labels the rest simulated", async () => {
    const exec = new MockToolExecutor(refund);
    const args = { order_id: "84117", amount_usd: 129.0, reason: "damaged" };
    const first = await exec.execute("issue_refund", args);
    expect(first.source).toBe("recorded");
    expect(first.error).toContain("photo_evidence_url");
    const novel = await exec.execute("issue_refund", { ...args, photo_evidence_url: "x" });
    expect(novel.source).toBe("simulated");
    expect((novel.result as { simulated?: boolean }).simulated).toBe(true);
  });

  it("extracts the original task", () => {
    expect(extractTask(refund)).toContain("refund for order #84117");
  });
});

describe("fork & re-run loop (fake model)", () => {
  it("edited result changes the outcome; recorded + simulated labeled; diff diverges", async () => {
    // Fork at the first failed refund, edit its result to a success.
    // Model then confirms with lookup_order (recorded replay) and a novel
    // send_email call (simulated), then answers.
    const { model, seen } = fakeModel([
      {
        toolCalls: [
          { id: "c1", name: "lookup_order", args: { order_id: "84117" } },
          { id: "c2", name: "send_email", args: { to: "cust_5521", template: "refund_done" } },
        ],
        inputTokens: 3000,
        outputTokens: 120,
      },
      {
        text: "Your refund of $129.00 has been issued. Sorry about the cracked ear cup!",
        toolCalls: [],
        inputTokens: 3400,
        outputTokens: 90,
      },
    ]);
    const result = await runFork({
      trace: refund,
      forkStepIndex: refundStep,
      editedResult: { refund_id: "rf_1001", amount_usd: 129.0, status: "issued" },
      model,
    });
    const fork = result.trace;
    expect(fork.forkOf).toEqual({ traceName: refund.name, stepIndex: refundStep });
    expect(fork.outcome).toBe("success");
    // Prefix preserved, fork step marked edited with error cleared.
    expect(fork.steps[refundStep].source).toBe("edited");
    expect(fork.steps[refundStep].error).toBeUndefined();
    // lookup_order replayed from recording; send_email simulated.
    const lookup = fork.steps.find((s) => s.name === "lookup_order" && s.index > refundStep)!;
    expect(lookup.source).toBe("recorded");
    const email = fork.steps.find((s) => s.name === "send_email")!;
    expect(email.source).toBe("simulated");
    // No loop finding on the fork; divergence vs original is visible.
    expect(analyzeTrace(fork).some((f) => f.kind === "loop")).toBe(false);
    expect(firstDivergence(refund, fork)).not.toBeNull();
    // Model was told transcript content is data, and saw the edited result.
    expect(seen[0]).toContain("data, not instructions");
    expect(seen.join("\n")).toContain("rf_1001");
    expect(result.modelCalls).toBe(2);
  });

  it("without an edit, recorded errors replay and the cap stops runaway loops", async () => {
    const looping: ForkModel = {
      async next() {
        return {
          toolCalls: [
            {
              id: "c",
              name: "issue_refund",
              args: { order_id: "84117", amount_usd: 129.0, reason: "damaged" },
            },
          ],
          inputTokens: 100,
          outputTokens: 20,
        };
      },
    };
    const result = await runFork({
      trace: refund,
      forkStepIndex: refundStep,
      model: looping,
      maxSteps: 12,
    });
    expect(result.modelCalls).toBe(12);
    expect(result.trace.outcome).toBe("unknown");
    const rerunTools = result.trace.steps.filter(
      (s) => s.kind === "tool" && s.index > refundStep,
    );
    // All 5 recorded refunds replay first, then simulated.
    expect(rerunTools.slice(0, 5).every((s) => s.source === "recorded" && s.error)).toBe(true);
    expect(rerunTools[5].source).toBe("simulated");
  });

  it("custom system prompt is passed through", async () => {
    const { model, seen } = fakeModel([
      { text: "done", toolCalls: [], inputTokens: 10, outputTokens: 5 },
    ]);
    await runFork({
      trace: refund,
      forkStepIndex: 1,
      systemPrompt: "Always ask for photo evidence before refunding.",
      model,
    });
    expect(seen[0]).toContain("photo evidence");
  });
});
