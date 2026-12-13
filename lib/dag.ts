import { AgentTrace, TraceStep } from "./types";

/**
 * Multi-agent DAG construction + layered layout.
 *
 * Edges come from, in order of authority:
 *  1. explicit `dependsOn` (join points),
 *  2. `parentId` links recorded by the source format,
 *  3. sequence edges between consecutive steps of the same agent when a
 *     trace has no parent information at all (plain linear runs become a
 *     single chain instead of a scatter of roots).
 *
 * Layout is a Sugiyama-style layered layout: rank = longest path from a
 * root, order within a rank refined by barycenter sweeps to reduce edge
 * crossings. O(V·E) worst case, fine for the few-hundred-step traces a
 * browser replay can show.
 */

export interface DagNode {
  step: TraceStep;
  agent: string;
  rank: number;
  order: number;
  x: number;
  y: number;
  onCriticalPath: boolean;
}

export interface DagEdge {
  from: number; // step index
  to: number;
  kind: "parent" | "depends" | "sequence";
  onCriticalPath: boolean;
}

export interface DagLayout {
  nodes: DagNode[];
  edges: DagEdge[];
  agents: string[];
  width: number;
  height: number;
  criticalPath: number[]; // step indices, in order
  criticalPathMs: number;
}

export const NODE_W = 168;
export const NODE_H = 40;
const RANK_GAP = 56;
const ROW_GAP = 18;

export function agentOf(step: TraceStep, byId: Map<string, TraceStep>): string {
  if (step.agent) return step.agent;
  // Inherit from the nearest ancestor that names an agent (or is one).
  let cur: TraceStep | undefined = step;
  const seen = new Set<string>();
  while (cur?.parentId && !seen.has(cur.id)) {
    seen.add(cur.id);
    cur = byId.get(cur.parentId);
    if (cur?.agent) return cur.agent;
    if (cur?.kind === "agent") return cur.name;
  }
  return step.kind === "agent" ? step.name : "main";
}

export function buildEdges(trace: AgentTrace): DagEdge[] {
  const byId = new Map(trace.steps.map((s) => [s.id, s]));
  const edges: DagEdge[] = [];
  const seen = new Set<string>();
  const add = (from: number, to: number, kind: DagEdge["kind"]) => {
    if (from === to) return;
    const key = `${from}->${to}`;
    if (seen.has(key)) return;
    seen.add(key);
    edges.push({ from, to, kind, onCriticalPath: false });
  };

  let hasStructure = false;
  for (const s of trace.steps) {
    for (const dep of s.dependsOn ?? []) {
      const from = byId.get(dep);
      if (from) {
        add(from.index, s.index, "depends");
        hasStructure = true;
      }
    }
    if (s.parentId && byId.has(s.parentId)) {
      // A join point's parent edge is implied by its dependsOn edges;
      // drawing both would cross the whole graph.
      if (!s.dependsOn?.length) add(byId.get(s.parentId)!.index, s.index, "parent");
      hasStructure = true;
    }
  }

  if (hasStructure) {
    // Sequence edges inside each agent's own chain: consecutive steps of
    // the same agent (by index) that are not already linked, but only
    // when neither step is a branch root (its parent is another agent's
    // step) — branch roots hang off their parent, not off a sibling.
    const agentByIndex = trace.steps.map((s) => agentOf(s, byId));
    const lastOfAgent = new Map<string, TraceStep>();
    for (const s of trace.steps) {
      const agent = agentByIndex[s.index];
      const prev = lastOfAgent.get(agent);
      if (prev && !seen.has(`${prev.index}->${s.index}`)) {
        const parent = s.parentId ? byId.get(s.parentId) : undefined;
        const parentAgent = parent ? agentOf(parent, byId) : undefined;
        if (!parent || parentAgent === agent) add(prev.index, s.index, "sequence");
      }
      lastOfAgent.set(agent, s);
    }
  } else {
    for (let i = 1; i < trace.steps.length; i += 1) add(i - 1, i, "sequence");
  }
  return edges;
}

/** Longest-duration path through the DAG (the wall-clock bottleneck chain). */
export function criticalPath(
  trace: AgentTrace,
  edges: DagEdge[],
): { path: number[]; totalMs: number } {
  const n = trace.steps.length;
  const preds: number[][] = Array.from({ length: n }, () => []);
  const succs: number[][] = Array.from({ length: n }, () => []);
  for (const e of edges) {
    preds[e.to].push(e.from);
    succs[e.from].push(e.to);
  }
  // Topological order (Kahn); cycles (bad input) fall back to index order.
  const indeg = preds.map((p) => p.length);
  const queue = trace.steps.filter((s) => indeg[s.index] === 0).map((s) => s.index);
  const topo: number[] = [];
  while (queue.length) {
    const v = queue.shift()!;
    topo.push(v);
    for (const w of succs[v]) {
      indeg[w] -= 1;
      if (indeg[w] === 0) queue.push(w);
    }
  }
  const order = topo.length === n ? topo : trace.steps.map((s) => s.index);

  const best = new Array<number>(n).fill(0);
  const prev = new Array<number>(n).fill(-1);
  for (const v of order) {
    let bestPred = 0;
    let bestFrom = -1;
    for (const p of preds[v]) {
      if (best[p] > bestPred) {
        bestPred = best[p];
        bestFrom = p;
      }
    }
    best[v] = bestPred + trace.steps[v].durationMs;
    prev[v] = bestFrom;
  }
  let end = 0;
  for (let i = 1; i < n; i += 1) if (best[i] > best[end]) end = i;
  const path: number[] = [];
  for (let cur = end; cur !== -1; cur = prev[cur]) path.unshift(cur);
  return { path, totalMs: best[end] ?? 0 };
}

export function layoutDag(trace: AgentTrace): DagLayout {
  const byId = new Map(trace.steps.map((s) => [s.id, s]));
  const edges = buildEdges(trace);
  const n = trace.steps.length;
  const preds: number[][] = Array.from({ length: n }, () => []);
  const succs: number[][] = Array.from({ length: n }, () => []);
  for (const e of edges) {
    preds[e.to].push(e.from);
    succs[e.from].push(e.to);
  }

  // Rank = longest path (in edges) from any root. Iterate to a fixed
  // point so cyclic/bad input still terminates.
  const rank = new Array<number>(n).fill(0);
  for (let iter = 0; iter < n; iter += 1) {
    let changed = false;
    for (const e of edges) {
      if (rank[e.to] < rank[e.from] + 1) {
        rank[e.to] = rank[e.from] + 1;
        changed = true;
      }
    }
    if (!changed) break;
  }
  const maxRank = Math.max(0, ...rank);

  // Initial order within rank: start time, then index.
  const ranks: number[][] = Array.from({ length: maxRank + 1 }, () => []);
  for (const s of trace.steps) ranks[rank[s.index]].push(s.index);
  for (const row of ranks) {
    row.sort((a, b) => {
      const ta = trace.steps[a].startedAt ?? a;
      const tb = trace.steps[b].startedAt ?? b;
      return ta - tb || a - b;
    });
  }
  const orderOf = new Array<number>(n).fill(0);
  const syncOrder = () => ranks.forEach((row) => row.forEach((v, i) => (orderOf[v] = i)));
  syncOrder();

  // Barycenter sweeps (down then up) to reduce crossings.
  const barycenter = (v: number, neighbors: number[]) =>
    neighbors.length
      ? neighbors.reduce((sum, u) => sum + orderOf[u], 0) / neighbors.length
      : orderOf[v];
  for (let sweep = 0; sweep < 4; sweep += 1) {
    for (let r = 1; r <= maxRank; r += 1) {
      ranks[r].sort((a, b) => barycenter(a, preds[a]) - barycenter(b, preds[b]) || a - b);
      syncOrder();
    }
    for (let r = maxRank - 1; r >= 0; r -= 1) {
      ranks[r].sort((a, b) => barycenter(a, succs[a]) - barycenter(b, succs[b]) || a - b);
      syncOrder();
    }
  }

  const cp = criticalPath(trace, edges);
  const cpSet = new Set(cp.path);
  const cpEdges = new Set<string>();
  for (let i = 1; i < cp.path.length; i += 1) cpEdges.add(`${cp.path[i - 1]}->${cp.path[i]}`);
  for (const e of edges) e.onCriticalPath = cpEdges.has(`${e.from}->${e.to}`);

  const maxRows = Math.max(1, ...ranks.map((r) => r.length));
  const nodes: DagNode[] = trace.steps.map((step) => ({
    step,
    agent: agentOf(step, byId),
    rank: rank[step.index],
    order: orderOf[step.index],
    x: rank[step.index] * (NODE_W + RANK_GAP),
    y: orderOf[step.index] * (NODE_H + ROW_GAP),
    onCriticalPath: cpSet.has(step.index),
  }));
  const agents = [...new Set(nodes.map((nd) => nd.agent))];
  return {
    nodes,
    edges,
    agents,
    width: (maxRank + 1) * NODE_W + maxRank * RANK_GAP,
    height: maxRows * NODE_H + (maxRows - 1) * ROW_GAP,
    criticalPath: cp.path,
    criticalPathMs: cp.totalMs,
  };
}

export const AGENT_COLORS = [
  "#a78bfa", // violet
  "#22d3ee", // cyan
  "#e879f9", // magenta
  "#34d399", // green
  "#fbbf24", // amber
  "#fb7185", // rose
  "#60a5fa", // blue
  "#f472b6", // pink
];

export function agentColor(agent: string, agents: string[]): string {
  const i = agents.indexOf(agent);
  return AGENT_COLORS[(i < 0 ? 0 : i) % AGENT_COLORS.length];
}
