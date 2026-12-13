import { describe, expect, it } from "vitest";
import { SAMPLE_TRACES } from "@/lib/samples";
import { buildEdges, criticalPath, layoutDag } from "@/lib/dag";
import { parseTraceData } from "@/lib/parsers";
import type { AgentTrace, TraceStep } from "@/lib/types";

const multi = SAMPLE_TRACES.find((t) => t.id === "sample-multi-agent")!;

describe("multi-agent sample + DAG", () => {
  it("parses agent attribution, parents, and dependsOn", () => {
    expect(multi.steps).toHaveLength(16);
    const agents = new Set(multi.steps.map((s) => s.agent));
    expect(agents).toEqual(
      new Set(["planner", "researcher-a", "researcher-b", "researcher-c", "synthesizer"]),
    );
    const synth = multi.steps.find((s) => s.id === "synth")!;
    expect(synth.dependsOn).toEqual(["a-done", "b-done", "c-fetch-4"]);
    expect(synth.parentId).toBe("plan");
  });

  it("builds branch + join edges without sibling cross-links", () => {
    const edges = buildEdges(multi);
    const has = (fromId: string, toId: string) => {
      const from = multi.steps.find((s) => s.id === fromId)!.index;
      const to = multi.steps.find((s) => s.id === toId)!.index;
      return edges.some((e) => e.from === from && e.to === to);
    };
    expect(has("plan", "a-llm")).toBe(true);
    expect(has("a-done", "synth")).toBe(true);
    expect(has("b-done", "synth")).toBe(true);
    expect(has("c-fetch-4", "synth")).toBe(true);
    // No edge from one researcher's branch into another's.
    expect(has("a-done", "b-llm")).toBe(false);
    expect(has("plan", "synth")).toBe(false); // implied by dependsOn
  });

  it("critical path runs through the looping researcher", () => {
    const layout = layoutDag(multi);
    const ids = layout.criticalPath.map((i) => multi.steps[i].id);
    expect(ids[0]).toBe("plan");
    expect(ids[ids.length - 1]).toBe("synth");
    expect(ids).toContain("c-fetch-4");
    expect(ids).not.toContain("a-done");
    // Planner 4.2s + c chain (2.3+2.4+6.1+5.9+6.3+6.0) + synth 12.4 ≈ 45.6s
    expect(layout.criticalPathMs).toBeGreaterThan(40_000);
    expect(layout.agents).toHaveLength(5);
  });

  it("layout has no overlapping nodes and ranks increase along edges", () => {
    const layout = layoutDag(multi);
    const positions = new Set(layout.nodes.map((n) => `${n.x},${n.y}`));
    expect(positions.size).toBe(layout.nodes.length);
    const rankOf = new Map(layout.nodes.map((n) => [n.step.index, n.rank]));
    for (const e of layout.edges) {
      expect(rankOf.get(e.to)!).toBeGreaterThan(rankOf.get(e.from)!);
    }
  });
});

describe("layout robustness", () => {
  function syntheticTrace(branches: number, depth: number): AgentTrace {
    const steps: TraceStep[] = [];
    const push = (partial: Partial<TraceStep> & { id: string; name: string }) => {
      steps.push({
        index: steps.length,
        kind: "tool",
        depth: 0,
        durationMs: 100,
        inputTokens: 0,
        outputTokens: 0,
        costUsd: 0,
        costEstimated: false,
        ...partial,
      });
    };
    push({ id: "root", name: "planner", kind: "agent", agent: "planner", durationMs: 500 });
    const tails: string[] = [];
    for (let b = 0; b < branches; b += 1) {
      let parent = "root";
      for (let d = 0; d < depth; d += 1) {
        const id = `b${b}-${d}`;
        push({
          id,
          name: `tool_${d}`,
          agent: `worker-${b}`,
          parentId: parent,
          durationMs: b === 0 ? 1000 : 100, // branch 0 is the slow one
        });
        parent = id;
      }
      tails.push(parent);
    }
    push({
      id: "join",
      name: "synthesizer",
      kind: "llm",
      agent: "synthesizer",
      parentId: "root",
      dependsOn: tails,
      durationMs: 2000,
    });
    return { id: "synthetic", name: "synthetic", sourceFormat: "blackbox", outcome: "success", steps };
  }

  it("handles 120+ steps across 12 branches", () => {
    const trace = syntheticTrace(12, 10);
    expect(trace.steps.length).toBe(122);
    const layout = layoutDag(trace);
    const positions = new Set(layout.nodes.map((n) => `${n.x},${n.y}`));
    expect(positions.size).toBe(122);
    const ids = layout.criticalPath.map((i) => trace.steps[i].id);
    expect(ids[0]).toBe("root");
    expect(ids[ids.length - 1]).toBe("join");
    expect(ids).toContain("b0-9"); // slow branch dominates
    expect(layout.criticalPathMs).toBe(500 + 10 * 1000 + 2000);
  });

  it("linear traces without structure become a single chain", () => {
    const trace = parseTraceData({
      name: "linear",
      steps: [
        { kind: "llm", name: "m", durationMs: 10 },
        { kind: "tool", name: "t1", durationMs: 20 },
        { kind: "tool", name: "t2", durationMs: 30 },
      ],
    });
    const edges = buildEdges(trace);
    expect(edges).toHaveLength(2);
    expect(criticalPath(trace, edges).totalMs).toBe(60);
    expect(layoutDag(trace).agents).toEqual(["main"]);
  });

  it("survives cyclic parent links", () => {
    const trace = parseTraceData({
      name: "cyclic",
      steps: [
        { id: "a", kind: "tool", name: "t1", parentId: "b", durationMs: 10 },
        { id: "b", kind: "tool", name: "t2", parentId: "a", durationMs: 10 },
      ],
    });
    const layout = layoutDag(trace);
    expect(layout.nodes).toHaveLength(2);
  });
});
