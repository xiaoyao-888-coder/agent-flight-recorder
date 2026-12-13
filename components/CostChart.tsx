"use client";

import { AgentTrace } from "@/lib/types";
import { fmtCost } from "@/lib/format";

/** Cumulative cost curve as inline SVG, with a marker on the selected step. */
export default function CostChart({
  trace,
  selectedIndex,
  onSelect,
}: {
  trace: AgentTrace;
  selectedIndex: number;
  onSelect: (index: number) => void;
}) {
  const W = 640;
  const H = 170;
  const PAD = { top: 14, right: 14, bottom: 22, left: 52 };
  const innerW = W - PAD.left - PAD.right;
  const innerH = H - PAD.top - PAD.bottom;

  const cumulative: number[] = [];
  let running = 0;
  for (const s of trace.steps) {
    running += s.costUsd;
    cumulative.push(running);
  }
  const maxCost = Math.max(running, 0.0001);
  const n = trace.steps.length;
  const x = (i: number) => PAD.left + (n <= 1 ? innerW / 2 : (i / (n - 1)) * innerW);
  const y = (v: number) => PAD.top + innerH - (v / maxCost) * innerH;

  const line = cumulative.map((v, i) => `${i === 0 ? "M" : "L"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
  const area = `${line} L${x(n - 1).toFixed(1)},${(PAD.top + innerH).toFixed(1)} L${x(0).toFixed(1)},${(PAD.top + innerH).toFixed(1)} Z`;
  const gridValues = [0, 0.5, 1].map((f) => f * maxCost);

  return (
    <div className="chart-wrap">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Cumulative cost reaches ${fmtCost(maxCost)} over ${n} steps`}>
        <defs>
          <linearGradient id="costFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#8b5cf6" stopOpacity="0.45" />
            <stop offset="100%" stopColor="#22d3ee" stopOpacity="0.04" />
          </linearGradient>
          <linearGradient id="costLine" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor="#8b5cf6" />
            <stop offset="55%" stopColor="#e879f9" />
            <stop offset="100%" stopColor="#22d3ee" />
          </linearGradient>
        </defs>
        {gridValues.map((v) => (
          <g key={v}>
            <line x1={PAD.left} x2={W - PAD.right} y1={y(v)} y2={y(v)} stroke="rgba(255,255,255,0.09)" strokeDasharray="3 4" />
            <text x={PAD.left - 8} y={y(v) + 4} textAnchor="end" fontSize="11" fill="#76739a" fontFamily="ui-monospace, monospace">
              {fmtCost(v)}
            </text>
          </g>
        ))}
        <path d={area} fill="url(#costFill)" />
        <path d={line} fill="none" stroke="url(#costLine)" strokeWidth="2.4" strokeLinejoin="round" strokeLinecap="round" />
        {cumulative.map((v, i) => (
          <circle
            key={i}
            cx={x(i)}
            cy={y(v)}
            r={i === selectedIndex ? 5 : 8}
            fill={i === selectedIndex ? "#fff" : "transparent"}
            stroke={i === selectedIndex ? "#8b5cf6" : "none"}
            strokeWidth="2.5"
            style={{ cursor: "pointer" }}
            onClick={() => onSelect(i)}
          >
            <title>{`Step #${i + 1} ${trace.steps[i].name} — cumulative ${fmtCost(v)}`}</title>
          </circle>
        ))}
        <line
          x1={x(selectedIndex)}
          x2={x(selectedIndex)}
          y1={PAD.top}
          y2={PAD.top + innerH}
          stroke="rgba(255,255,255,0.28)"
          strokeDasharray="2 3"
        />
      </svg>
      <div className="chart-caption">
        <span>step 1</span>
        <span>cumulative cost · click a point to jump</span>
        <span>step {n}</span>
      </div>
    </div>
  );
}
