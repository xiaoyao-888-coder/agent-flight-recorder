"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { AgentTrace, traceTotals } from "@/lib/types";
import { analyzeTrace } from "@/lib/findings";
import { buildMarkdownReport } from "@/lib/report";
import { fmtCost, fmtDuration, fmtInt, fmtTokens, stringifyValue, summarizeValue } from "@/lib/format";
import CostChart from "./CostChart";
import DiagnosisPanel from "./DiagnosisPanel";
import RegressionPanel from "./RegressionPanel";
import DagView from "./DagView";
import ForkPanel from "./ForkPanel";

export default function ReplayView({
  trace,
  onBack,
  backLabel = "← All traces",
  actions,
  onForkResult,
}: {
  trace: AgentTrace;
  onBack?: () => void;
  backLabel?: string;
  /** Extra header actions (save / share) injected by the page. */
  actions?: React.ReactNode;
  /** When set, enables Fork & re-run; called with the forked trace. */
  onForkResult?: (fork: AgentTrace) => void;
}) {
  const [selected, setSelected] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [copied, setCopied] = useState(false);
  const [view, setView] = useState<"timeline" | "dag">("timeline");
  const rowRefs = useRef<Map<number, HTMLButtonElement>>(new Map());

  const totals = useMemo(() => traceTotals(trace), [trace]);
  const findings = useMemo(() => analyzeTrace(trace), [trace]);
  const findingSteps = useMemo(
    () => new Set(findings.flatMap((f) => f.stepIndices)),
    [findings],
  );
  const step = trace.steps[Math.min(selected, trace.steps.length - 1)];

  useEffect(() => {
    setSelected(0);
    setPlaying(false);
  }, [trace.id]);

  useEffect(() => {
    if (!playing) return;
    const timer = setInterval(() => {
      setSelected((cur) => {
        if (cur >= trace.steps.length - 1) {
          setPlaying(false);
          return cur;
        }
        return cur + 1;
      });
    }, 950);
    return () => clearInterval(timer);
  }, [playing, trace.steps.length]);

  useEffect(() => {
    rowRefs.current
      .get(selected)
      ?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [selected]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (target.tagName === "TEXTAREA" || target.tagName === "INPUT" || target.tagName === "SELECT") return;
      if (e.key === "ArrowRight") setSelected((c) => Math.min(trace.steps.length - 1, c + 1));
      if (e.key === "ArrowLeft") setSelected((c) => Math.max(0, c - 1));
      if (e.key === " ") {
        e.preventDefault();
        togglePlay();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trace.steps.length, selected, playing]);

  const togglePlay = () => {
    if (!playing && selected >= trace.steps.length - 1) setSelected(0);
    setPlaying((p) => !p);
  };

  const jumpTo = (index: number) => {
    setPlaying(false);
    setSelected(index);
  };

  const downloadReport = () => {
    const md = buildMarkdownReport(trace, findings);
    const blob = new Blob([md], { type: "text/markdown" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `blackbox-${trace.name.replace(/[^a-z0-9-_]+/gi, "-")}.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const copyReport = async () => {
    try {
      await navigator.clipboard.writeText(buildMarkdownReport(trace, findings));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      downloadReport();
    }
  };

  return (
    <div>
      <div className="replay-head">
        {onBack && (
          <button className="btn ghost small" onClick={onBack}>
            {backLabel}
          </button>
        )}
        <div className="head-row">
          <div>
            <h1>{trace.name}</h1>
            {trace.description && <p className="desc">{trace.description}</p>}
          </div>
          <div className="head-actions">
            <span className={`badge ${trace.outcome}`}>{trace.outcome}</span>
            <span className="badge">{trace.sourceFormat} format</span>
            {trace.forkOf && (
              <span className="badge ai-badge">
                fork of {trace.forkOf.traceName} @ #{trace.forkOf.stepIndex + 1}
              </span>
            )}
            <button className="btn small" onClick={copyReport}>
              {copied ? "Copied ✓" : "Copy report"}
            </button>
            <button className="btn small primary" onClick={downloadReport}>
              Download diagnosis (.md)
            </button>
            {actions}
          </div>
        </div>
      </div>

      <div className="stat-grid">
        <div className="stat">
          <div className="label">Steps</div>
          <div className="value">{totals.steps}</div>
          <div className="sub">{totals.toolCalls} tool · {totals.llmCalls} LLM</div>
        </div>
        <div className="stat">
          <div className="label">Duration</div>
          <div className="value">{fmtDuration(totals.durationMs)}</div>
          <div className="sub">sum of step time</div>
        </div>
        <div className="stat">
          <div className="label">Tokens</div>
          <div className="value">{fmtTokens(totals.totalTokens)}</div>
          <div className="sub">{fmtTokens(totals.inputTokens)} in · {fmtTokens(totals.outputTokens)} out</div>
        </div>
        <div className="stat">
          <div className="label">Cost</div>
          <div className="value">
            {totals.costEstimated ? "~" : ""}
            {fmtCost(totals.costUsd)}
          </div>
          <div className="sub">{totals.costEstimated ? "estimated from tokens" : "as recorded in trace"}</div>
        </div>
        <div className="stat">
          <div className="label">Errors</div>
          <div className="value">{totals.errors}</div>
          <div className="sub">{totals.errors === 0 ? "clean run" : "steps with errors"}</div>
        </div>
        <div className="stat">
          <div className="label">Findings</div>
          <div className="value">{findings.length}</div>
          <div className="sub">
            {findings.length === 0
              ? "nothing suspicious"
              : `${findings.filter((f) => f.severity === "high").length} high severity`}
          </div>
        </div>
      </div>

      <div className="replay-grid">
        <div className="replay-left">
        <div className="panel">
          <div className="ai-head" style={{ marginBottom: 14 }}>
            <h3 className="panel-title" style={{ margin: 0 }}>Replay</h3>
            <span style={{ flex: 1 }} />
            <div className="seg" role="tablist" aria-label="Replay view">
              <button className={view === "timeline" ? "seg-btn active" : "seg-btn"} onClick={() => setView("timeline")}>
                Timeline
              </button>
              <button className={view === "dag" ? "seg-btn active" : "seg-btn"} onClick={() => setView("dag")}>
                Agent graph
              </button>
            </div>
          </div>
          <div className="controls">
            <button className="btn small primary" onClick={togglePlay} aria-label={playing ? "Pause" : "Play"}>
              {playing ? "❚❚ Pause" : "▶ Play"}
            </button>
            <button
              className="btn small"
              onClick={() => jumpTo(Math.max(0, selected - 1))}
              disabled={selected === 0}
              aria-label="Previous step"
            >
              ← Prev
            </button>
            <button
              className="btn small"
              onClick={() => jumpTo(Math.min(trace.steps.length - 1, selected + 1))}
              disabled={selected >= trace.steps.length - 1}
              aria-label="Next step"
            >
              Next →
            </button>
            <input
              type="range"
              min={0}
              max={trace.steps.length - 1}
              value={selected}
              onChange={(e) => jumpTo(Number(e.target.value))}
              aria-label="Scrub through steps"
            />
            <span className="step-counter">
              step {selected + 1} / {trace.steps.length}
            </span>
          </div>

          {view === "dag" ? (
            <DagView trace={trace} selectedIndex={selected} findingSteps={findingSteps} onSelect={jumpTo} />
          ) : (
          <div className="timeline">
            {trace.steps.map((s) => (
              <button
                key={s.id}
                ref={(el) => {
                  if (el) rowRefs.current.set(s.index, el);
                  else rowRefs.current.delete(s.index);
                }}
                className={`step-row${s.index === selected ? " selected" : ""}${s.index > selected ? " future" : ""}`}
                style={{ marginLeft: Math.min(s.depth, 4) * 16 }}
                onClick={() => jumpTo(s.index)}
              >
                <span className="step-idx">#{s.index + 1}</span>
                <span className={`kind-dot ${s.kind}`} />
                <span className="step-main">
                  <span className="step-name">
                    {s.name}
                    {s.error && <span className="step-error"> ⚠</span>}
                  </span>
                  <span className="step-summary" style={{ display: "block" }}>
                    {s.error ?? summarizeValue(s.output ?? s.input)}
                  </span>
                </span>
                {findingSteps.has(s.index) && <span className="finding-dot" title="Part of a finding" />}
                <span className="step-meta">
                  {fmtDuration(s.durationMs)}
                  <br />
                  {s.costUsd > 0 ? fmtCost(s.costUsd) : ""}
                </span>
              </button>
            ))}
          </div>

          )}
          <CostChart trace={trace} selectedIndex={selected} onSelect={jumpTo} />
        </div>
        <RegressionPanel trace={trace} />
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          <div className="panel">
            <h3 className="panel-title">Step detail</h3>
            <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
              <span className={`kind-chip ${step.kind}`}>{step.kind}</span>
              <strong style={{ fontFamily: "var(--mono)", fontSize: 16, wordBreak: "break-all" }}>
                {step.name}
              </strong>
              {step.model && step.model !== step.name && (
                <span style={{ color: "var(--muted)", fontSize: 13 }}>{step.model}</span>
              )}
              {step.agent && <span className="badge">{step.agent}</span>}
              {step.source && <span className={`source-tag ${step.source}`}>{step.source}</span>}
            </div>
            <div className="detail-meta" style={{ marginTop: 14 }}>
              <div className="stat">
                <div className="label">Duration</div>
                <div className="value">{fmtDuration(step.durationMs)}</div>
              </div>
              <div className="stat">
                <div className="label">Tokens in</div>
                <div className="value">{fmtInt(step.inputTokens)}</div>
              </div>
              <div className="stat">
                <div className="label">Tokens out</div>
                <div className="value">{fmtInt(step.outputTokens)}</div>
              </div>
              <div className="stat">
                <div className="label">Cost</div>
                <div className="value">
                  {step.costEstimated && step.costUsd > 0 ? "~" : ""}
                  {fmtCost(step.costUsd)}
                </div>
              </div>
            </div>
            {step.error && (
              <>
                <div className="io-label">Error</div>
                <pre className="io error-box">{step.error}</pre>
              </>
            )}
            <div className="io-label">{step.kind === "tool" ? "Arguments" : "Input"}</div>
            <pre className="io">{stringifyValue(step.input)}</pre>
            <div className="io-label">{step.kind === "tool" ? "Result" : "Output"}</div>
            <pre className="io">{stringifyValue(step.output)}</pre>
          </div>

          <div className="panel">
            <h3 className="panel-title">Diagnosis</h3>
            {findings.length === 0 ? (
              <div className="no-findings">
                ✓ No findings. No loops, unrecovered errors, cost spikes, slow steps, or context
                blowup detected in this run.
              </div>
            ) : (
              <div className="findings">
                {findings.map((f) => (
                  <article key={f.id} className={`finding ${f.severity}`}>
                    <div className="finding-head">
                      <span className={`severity ${f.severity}`}>{f.severity}</span>
                      <h4>{f.title}</h4>
                      <button className="btn small ghost" onClick={() => jumpTo(f.stepIndices[0])}>
                        Jump to step #{f.stepIndices[0] + 1}
                      </button>
                    </div>
                    <p>{f.explanation}</p>
                    <div className="evidence">{f.evidence}</div>
                  </article>
                ))}
              </div>
            )}
          </div>

          <DiagnosisPanel trace={trace} onJumpToStep={jumpTo} />
          {onForkResult && (
            <ForkPanel trace={trace} step={step} onForkResult={onForkResult} />
          )}
        </div>
      </div>
    </div>
  );
}
