"use client";

import { useMemo } from "react";
import { AgentTrace } from "@/lib/types";
import { alignedToolSteps, deltaRows, firstDivergence } from "@/lib/diff";
import { fmtCost, fmtDuration, fmtTokens, summarizeValue } from "@/lib/format";

function DiffColumn({
  trace,
  label,
  aligned,
  divergenceStep,
}: {
  trace: AgentTrace;
  label: string;
  aligned: Set<number>;
  divergenceStep?: number;
}) {
  return (
    <div className="panel diff-col">
      <span className="badge">{label}</span>
      <h3 style={{ marginTop: 10 }}>{trace.name}</h3>
      <div style={{ marginBottom: 12 }}>
        <span className={`badge ${trace.outcome}`}>{trace.outcome}</span>
      </div>
      <div>
        {trace.steps.map((s) => {
          const isTool = s.kind === "tool";
          const isAligned = !isTool || aligned.has(s.index);
          const isDivergence = s.index === divergenceStep;
          return (
            <div
              key={s.id}
              className={`diff-step${isAligned ? "" : " unaligned"}${isDivergence ? " divergence" : ""}`}
              style={{ marginLeft: Math.min(s.depth, 4) * 14 }}
              title={summarizeValue(s.output ?? s.input, 160)}
            >
              <span className="step-idx">#{s.index + 1}</span>
              <span className={`kind-dot ${s.kind}`} />
              <span className="step-main">
                <span className="step-name">
                  {s.name}
                  {s.error && <span className="step-error"> ⚠</span>}
                  {isDivergence && <span style={{ color: "var(--red)", fontWeight: 700 }}> ← diverges here</span>}
                </span>
              </span>
              <span className="step-meta">{fmtDuration(s.durationMs)}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export default function DiffView({
  a,
  b,
  onBack,
}: {
  a: AgentTrace;
  b: AgentTrace;
  onBack: () => void;
}) {
  const divergence = useMemo(() => firstDivergence(a, b), [a, b]);
  const { aAligned, bAligned } = useMemo(() => alignedToolSteps(a, b), [a, b]);
  const rows = useMemo(
    () => deltaRows(a, b, { duration: fmtDuration, tokens: fmtTokens, cost: fmtCost }),
    [a, b],
  );

  return (
    <div>
      <div className="replay-head">
        <button className="btn ghost small" onClick={onBack}>
          ← All traces
        </button>
        <h1 style={{ fontFamily: "var(--sans)" }}>Run diff</h1>
        <p className="desc">
          Two runs of an agent, aligned by tool-call sequence. Changed a prompt and want to know if
          it actually helped? This is where the runs part ways — and what it cost.
        </p>
      </div>

      <div style={{ margin: "22px 0" }}>
        {divergence ? (
          <div className="divergence-banner">
            <strong>First divergence at tool call #{divergence.position + 1}:</strong>{" "}
            Run A {divergence.a ? <>called <code>{divergence.a.name}</code> (step #{divergence.a.stepIndex + 1})</> : "had already finished"},
            while Run B {divergence.b ? <>called <code>{divergence.b.name}</code> (step #{divergence.b.stepIndex + 1})</> : "had already finished"}.
            Everything before this point followed the same tool sequence.
          </div>
        ) : (
          <div className="divergence-banner identical">
            ✓ Identical tool-call sequences — both runs took the same path. Compare cost and
            duration below to see which one did it more efficiently.
          </div>
        )}
      </div>

      <div className="panel" style={{ marginBottom: 16 }}>
        <h3 className="panel-title">Delta (B − A)</h3>
        <div style={{ overflowX: "auto" }}>
          <table className="delta">
            <thead>
              <tr>
                <th>Metric</th>
                <th className="num">Run A</th>
                <th className="num">Run B</th>
                <th className="num">Delta</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.label}>
                  <td>{r.label}</td>
                  <td className="num">{r.a}</td>
                  <td className="num">{r.b}</td>
                  <td
                    className={`num${r.bBetter === true ? " delta-good" : r.bBetter === false ? " delta-bad" : ""}`}
                  >
                    {r.delta}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="diff-grid">
        <DiffColumn trace={a} label="Run A" aligned={aAligned} divergenceStep={divergence?.a?.stepIndex} />
        <DiffColumn trace={b} label="Run B" aligned={bAligned} divergenceStep={divergence?.b?.stepIndex} />
      </div>
      <p style={{ color: "var(--faint)", fontSize: 13, marginTop: 14 }}>
        Dimmed tool calls are not part of the shared sequence (longest common subsequence). Hover a
        step to preview its output.
      </p>
    </div>
  );
}
