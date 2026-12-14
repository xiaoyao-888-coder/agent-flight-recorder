"use client";

import { useMemo, useState } from "react";
import type { AgentTrace } from "@/lib/types";
import { NODE_H, NODE_W, agentColor, layoutDag } from "@/lib/dag";
import { fmtDuration } from "@/lib/format";

/**
 * Multi-agent DAG: steps as nodes (colored by agent), parent/depends/
 * sequence edges, critical path highlighted. Clicking a node selects the
 * step in the replay; the scrubber position is outlined.
 */
export default function DagView({
  trace,
  selectedIndex,
  findingSteps,
  onSelect,
}: {
  trace: AgentTrace;
  selectedIndex: number;
  findingSteps: Set<number>;
  onSelect: (index: number) => void;
}) {
  const layout = useMemo(() => layoutDag(trace), [trace]);
  const [fit, setFit] = useState(true);
  const nodeByIndex = new Map(layout.nodes.map((n) => [n.step.index, n]));
  const pad = 12;

  return (
    <div>
      <div className="dag-toolbar">
        <div className="seg" role="group" aria-label="Graph sizing">
          <button className={fit ? "seg-btn active" : "seg-btn"} onClick={() => setFit(true)}>
            Fit to width
          </button>
          <button className={!fit ? "seg-btn active" : "seg-btn"} onClick={() => setFit(false)}>
            Actual size
          </button>
        </div>
      </div>
      <div className={fit ? "dag-wrap fit" : "dag-wrap"}>
        <svg
          viewBox={`0 0 ${layout.width + pad * 2} ${layout.height + pad * 2}`}
          width={fit ? "100%" : layout.width + pad * 2}
          height={fit ? undefined : layout.height + pad * 2}
          role="img"
          aria-label={`Agent graph with ${layout.nodes.length} steps across ${layout.agents.length} agents`}
          style={{ display: "block", maxWidth: "100%", height: "auto" }}
        >
          <defs>
            <marker id="dag-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
              <path d="M 0 0 L 10 5 L 0 10 z" fill="rgba(148,163,255,0.55)" />
            </marker>
            <marker id="dag-arrow-cp" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
              <path d="M 0 0 L 10 5 L 0 10 z" fill="#e879f9" />
            </marker>
          </defs>
          {layout.edges.map((e, i) => {
            const a = nodeByIndex.get(e.from)!;
            const b = nodeByIndex.get(e.to)!;
            const x1 = pad + a.x + NODE_W;
            const y1 = pad + a.y + NODE_H / 2;
            const x2 = pad + b.x;
            const y2 = pad + b.y + NODE_H / 2;
            const mx = Math.max(24, (x2 - x1) / 2);
            return (
              <path
                key={i}
                d={`M ${x1} ${y1} C ${x1 + mx} ${y1}, ${x2 - mx} ${y2}, ${x2 - 4} ${y2}`}
                fill="none"
                stroke={e.onCriticalPath ? "#e879f9" : "rgba(148,163,255,0.35)"}
                strokeWidth={e.onCriticalPath ? 2.4 : 1.3}
                strokeDasharray={e.kind === "sequence" ? "3 4" : undefined}
                markerEnd={e.onCriticalPath ? "url(#dag-arrow-cp)" : "url(#dag-arrow)"}
              />
            );
          })}
          {layout.nodes.map((node) => {
            const s = node.step;
            const color = agentColor(node.agent, layout.agents);
            const selected = s.index === selectedIndex;
            const future = s.index > selectedIndex;
            return (
              <g
                key={s.id}
                transform={`translate(${pad + node.x},${pad + node.y})`}
                onClick={() => onSelect(s.index)}
                style={{ cursor: "pointer", opacity: future ? 0.55 : 1 }}
              >
                <title>
                  #{s.index + 1} {s.name} · {node.agent} · {fmtDuration(s.durationMs)}
                  {s.error ? ` · ${s.error}` : ""}
                </title>
                <rect
                  width={NODE_W}
                  height={NODE_H}
                  rx={9}
                  fill="rgba(20,20,42,0.92)"
                  stroke={selected ? "#22d3ee" : s.error ? "#fb7185" : color}
                  strokeWidth={selected ? 2.6 : node.onCriticalPath ? 2 : 1.3}
                />
                <rect width={5} height={NODE_H} rx={2.5} fill={color} />
                <text x={13} y={17} fill="#e8e9ff" fontSize={12} fontFamily="var(--mono)" fontWeight={600}>
                  {truncateLabel(`#${s.index + 1} ${s.name}`, 21)}
                </text>
                <text x={13} y={32} fill="#9aa0c7" fontSize={10.5} fontFamily="var(--mono)">
                  {truncateLabel(`${node.agent} · ${fmtDuration(s.durationMs)}${s.error ? " · ⚠" : ""}`, 26)}
                </text>
                {findingSteps.has(s.index) && (
                  <circle cx={NODE_W - 10} cy={10} r={4} fill="#fbbf24" />
                )}
              </g>
            );
          })}
        </svg>
      </div>
      <div className="dag-legend">
        {layout.agents.map((agent) => (
          <span key={agent}>
            <span className="swatch" style={{ background: agentColor(agent, layout.agents) }} />
            {agent}
          </span>
        ))}
        <span>
          <span className="swatch" style={{ background: "#e879f9" }} />
          critical path · {fmtDuration(layout.criticalPathMs)} of wall-clock chain
        </span>
        <span>● finding</span>
      </div>
    </div>
  );
}

function truncateLabel(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}
